class ImportCancelled extends Error {}

// Read the length-framed metadata first, then stream the GLB directly into
// one ArrayBuffer. Do not allocate a second model-sized buffer by slicing
// the complete HTTP response. The caller may decline heavy conversions.
export async function readConversion(response, approve, progress=()=>{}) {
 const reader=response.body.getReader();
 let chunk=new Uint8Array(0), cursor=0;
 async function fill(out, report=false){
  let offset=0;
  while(offset<out.length){
   if(cursor===chunk.length){
    const next=await reader.read();
    if(next.done)throw Error('Incomplete Blender conversion response.');
    chunk=next.value;cursor=0;
   }
   const n=Math.min(out.length-offset,chunk.length-cursor);
   out.set(chunk.subarray(cursor,cursor+n),offset);
   cursor+=n;offset+=n;
   if(report)progress(offset,out.length);
  }
 }
 try{
  const prefix=new Uint8Array(4);await fill(prefix);
  const n=new DataView(prefix.buffer).getUint32(0);
  if(n===0||n>8*1024*1024)throw Error('Invalid conversion report.');
  const header=new Uint8Array(n);await fill(header);
  const metadata=JSON.parse(new TextDecoder().decode(header));
  const length=metadata.glbBytes??(Number(response.headers.get('Content-Length'))-4-n);
  if(!Number.isSafeInteger(length)||length<12||length>0xffffffff)throw Error('Invalid converted GLB length.');
  if(!await approve(metadata,length))throw new ImportCancelled('Import cancelled. Adjust the triangle budget, texture size or morph options and retry.');
  const data=new Uint8Array(length);
  await fill(data,true);
  if(new DataView(data.buffer).getUint32(0,true)!==0x46546c67)throw Error('Invalid converted GLB.');
  return {data:data.buffer,metadata};
 }finally{
  await reader.cancel().catch(()=>{});
  reader.releaseLock();
 }
}
const mib=bytes=>(bytes/1024**2).toFixed(1)+' MiB';
const fmt=n=>Number(n).toLocaleString();

// Keep the diagnostic report independent of the changing status line so
// a rejected import still exposes the conversion results.
export function conversionDiagnostics(meta,length,settings,elapsed) {
 const lines=[
  'Last conversion: '+settings.file,
  'Requested: '+(settings.targetTriangles?fmt(settings.targetTriangles)+' triangles':'original detail')+
    ' · '+(settings.maxTextureSize?fmt(settings.maxTextureSize)+' px textures':'original textures')+
    ' · '+(settings.bakeMorphs?'bake shape keys':'preserve shape keys')+
    (settings.discardMorphNormals?' · discard morph normals':' · preserve morph normals'),
  'GLB size: '+mib(length),
 ];
 if(Number.isFinite(meta.imageBytes))lines.push('Embedded images: '+mib(meta.imageBytes)+' · other GLB data: '+mib(Math.max(0,length-meta.imageBytes)));
 if(meta.beforeTriangles!=null)lines.push('Mesh triangles: '+fmt(meta.beforeTriangles)+' before → '+fmt(meta.afterTriangles)+' after optimization');
 if(meta.triangles!=null)lines.push('Exported triangles: '+fmt(meta.triangles)+
  (settings.targetTriangles&&meta.triangles>settings.targetTriangles?' (above requested budget)':''));
 if(meta.beforeTriangles!=null&&meta.protectedMorphTriangles!=null)
  lines.push('Excluded from simplification: '+fmt(meta.protectedMorphTriangles)+' shape-key · '+
    fmt(meta.protectedLinkedTriangles||0)+' linked · '+fmt(meta.protectedOtherTriangles||0)+' other triangles');
 if(meta.vertices!=null)lines.push('Exported vertices: '+fmt(meta.vertices)+' · meshes: '+fmt(meta.meshCount));
 if(meta.morphTargetCount!=null)lines.push('Morph targets (per primitive): '+fmt(meta.morphTargetCount));
 if(meta.morphData)lines.push('Morph data (dense accessor sizes): '+['position','normal','tangent'].map(k=>k+' '+mib(meta.morphData[k]?.bytes||0)).join(' · '));
 lines.push('Textures: '+(meta.imageCount!=null?fmt(meta.imageCount)+' embedded · ':'')+fmt(meta.resizedTextures||0)+' resized');
 lines.push('Conversion time: '+(elapsed/1000).toFixed(1)+' s');
 function skinLine(label,skin){
  lines.push(label+': '+fmt(skin.meshCount)+' visible meshes · '+fmt(skin.armatureCount)+' armatures · '+
   fmt(skin.boundMeshes)+' armature-bound ('+fmt(skin.enabledMeshes)+' enabled) · '+
   fmt(skin.weightedMeshes)+' weighted meshes · '+fmt(skin.weightedVertices)+' positive-weight vertices');
  if(skin.parentOnlyMeshes||skin.hiddenArmatureMeshes||skin.envelopeMeshes)
   lines.push('  Armature-parent only: '+fmt(skin.parentOnlyMeshes)+' · hidden rigs: '+fmt(skin.hiddenArmatureMeshes)+' · envelopes: '+fmt(skin.envelopeMeshes));
 }
 if(meta.skinBefore&&meta.skinAfter&&meta.skinExport){
  lines.push('','Skinning diagnostics');
  skinLine('Source Blender',meta.skinBefore);
  skinLine('After optimization',meta.skinAfter);
  for(const rig of meta.skinBefore.armatures||[])lines.push('  Source rig '+rig.name+': '+fmt(rig.bones)+' bones · '+fmt(rig.deformBones)+' deform-enabled · '+fmt(rig.weightedBones)+' with positive mesh weights');
  const e=meta.skinExport;
  lines.push('Exported GLB: '+fmt(e.skins)+' skins · '+fmt(e.skinnedNodes)+' skinned nodes · '+fmt(e.skinnedMeshes)+' skinned meshes · '+fmt(e.joints)+' joints');
  lines.push('  '+fmt(e.weightedPrimitives)+' primitives with JOINTS/WEIGHTS · '+fmt(e.attributeVertices)+' vertices with skin attributes');
  if(e.details?.length)lines.push('  Skinned GLB nodes: '+e.details.map(n=>n.name+' ('+fmt(n.joints)+' joints)').join(', '));
  const after=new Map((meta.skinAfter.details||[]).map(m=>[m.name,m]));
  for(const m of meta.skinBefore.details||[]){
   const a=after.get(m.name);
   lines.push('  '+m.name+': '+fmt(m.weightedVertices)+'/'+fmt(m.vertices)+' weighted → '+
    (a?fmt(a.weightedVertices)+'/'+fmt(a.vertices):'not found')+
    (m.parentOnly?' (armature parent only)':!m.enabled?' (modifier disabled)':'')+
    (m.hiddenArmature?' (hidden armature)':''));
  }
 }
 const reasons=[];
 if(length>256*1024**2)reasons.push('GLB exceeds 256 MiB');
 if(meta.triangles>1500000)reasons.push('exported triangle count exceeds 1,500,000');
 if(reasons.length)lines.push('Large model warning: '+reasons.join('; '));
 return {report:lines.join('\n'),reasons};
}

// Source packages live on the server; the converted GLB enters the same
// character pipeline as an ordinary imported GLB.
export function setupBlenderImport(loadGLB) {
 const $=id=>document.getElementById(id);
 const dialog=$('blender-dialog'), packages=$('blender-packages'), files=$('blender-models');
 const status=$('blender-status'), result=$('blender-warnings'), report=$('blender-report');
 const decision=$('blender-decision');
 const controls=['blender-directory-button','blender-file-button','blender-packages','blender-models','blender-triangles','blender-textures','blender-bake-morphs','blender-discard-morph-normals','blender-analyze','blender-convert'];
 let entries=[], available=false, dazAvailable=false, busy=false;
 const isDaz=()=>/\.duf$/i.test(files.value);
 function sourceStatus(){
  if(!available)status.textContent='Blender is not installed on the server. Install it with sudo apt install blender.';
  else if(isDaz())status.textContent=dazAvailable?'DAZ source selected. Dependencies must be in ~/.poser/daz or the uploaded package.':'DAZ requires Diffeomorphic on the server. Run ./install-daz.';
  else status.textContent='Choose a source package or upload a new one.';
 }
 function sync(){
  for(const id of controls)$(id).disabled=busy;
  packages.disabled=busy||!entries.length;
  files.disabled=busy||!files.options.length;
  $('blender-convert').disabled=$('blender-analyze').disabled=busy||!available||!packages.value||!files.value;
  $('blender-close').disabled=busy;
  $('blender-bake-morphs').disabled=busy;
 }
 function selectPackage(){
  const entry=entries.find(e=>e.id===packages.value);
  files.replaceChildren(...(entry?.files||[]).map(f=>new Option(f,f)));
  if(entry?.files.length>1)files.selectedIndex=-1;
  sync();
 }
 async function checked(url, options){
  const response=await fetch(url,options);
  if(!response.ok)throw Error(await response.text()||response.statusText);
  return response;
 }
 async function refresh(id){
  const data=await (await checked('/api/blender')).json();
  entries=data.packages;available=data.available;dazAvailable=data.dazAvailable;
  packages.replaceChildren(new Option('Choose a saved source…',''),...entries.map(e=>new Option(e.id,e.id)));
  if(id)packages.value=id;
  selectPackage();
  sourceStatus();
 }
 async function run(fn){
  if(busy)return;
  busy=true;sync();
  try{await fn();}catch(e){status.textContent=e.message;if(!(e instanceof ImportCancelled))console.error(e);}
  finally{busy=false;decision.hidden=true;sync();}
 }
 $('import-blender').onclick=()=>{
  dialog.showModal();
  run(()=>refresh(packages.value));
 };
 $('blender-close').onclick=()=>dialog.close();
 dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
 packages.onchange=()=>{selectPackage();sourceStatus();};
 files.onchange=()=>{sync();sourceStatus();};
 $('blender-triangles').onchange=sync;
 $('blender-directory-button').onclick=()=>$('blender-directory').click();
 $('blender-file-button').onclick=()=>$('blender-file').click();
 for(const id of ['blender-directory','blender-file'])$(id).onchange=e=>{
  const chosen=Array.from(e.target.files);e.target.value='';
  if(!chosen.length)return;
  run(async()=>{
   status.textContent='Uploading source package…';
   const manifest=new TextEncoder().encode(JSON.stringify(chosen.map(f=>({path:f.webkitRelativePath||f.name,size:f.size}))));
   const prefix=new ArrayBuffer(4);new DataView(prefix).setUint32(0,manifest.byteLength);
   const body=new Blob([prefix,manifest,...chosen],{type:'application/octet-stream'});
   const info=await (await checked('/api/blender/upload',{method:'POST',body})).json();
   await refresh(info.id);
   if(available&&!isDaz())status.textContent=info.files.length>1?'Source saved. Select the model file to convert.':'Source saved. Click Convert and import.';
  });
 };
 function confirmLarge(reasons){
  $('blender-decision-message').textContent=reasons.join('; ')+'. Loading may be slow or exhaust browser memory. Load anyway, or cancel and try a smaller texture size, triangle budget or morph optimization. Choose within two minutes.';
  decision.hidden=false;
  return new Promise((resolve,reject)=>{
   function finish(accepted){
    clearTimeout(timer);
    $('blender-continue').onclick=$('blender-decline').onclick=null;
    decision.hidden=true;
    if(accepted===null)reject(Error('Confirmation timed out. Conversion report retained; retry to convert again.'));
    else resolve(accepted);
   }
   const timer=setTimeout(()=>finish(null),120000);
   $('blender-continue').onclick=()=>finish(true);
   $('blender-decline').onclick=()=>finish(false);
   $('blender-decline').focus();
  });
 }
 function convert(reportOnly){return run(async()=>{
  report.textContent=result.textContent='';
  status.textContent='Converting with Blender… Optimizing geometry and textures may take several minutes.';
  const settings={
   id:packages.value,file:files.value,targetTriangles:Number($('blender-triangles').value),
   maxTextureSize:Number($('blender-textures').value),bakeMorphs:$('blender-bake-morphs').checked,
   discardMorphNormals:$('blender-discard-morph-normals').checked
  };
  const started=Date.now();
  const response=await checked('/api/blender/convert',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...settings,reportOnly})});
  if(reportOnly){
   const meta=await response.json();
   report.textContent=conversionDiagnostics(meta,meta.glbBytes,settings,Date.now()-started).report;
   result.textContent=(meta.warnings||[]).join('\n');
   status.textContent='Analysis complete. GLB was not downloaded or loaded.';
   return;
  }
  let summary='', last=0;
  const {data}=await readConversion(response,(meta,length)=>{
   summary=[meta.triangles==null?'':fmt(meta.triangles)+' triangles',mib(length)].filter(Boolean).join(' · ');
   const diagnostics=conversionDiagnostics(meta,length,settings,Date.now()-started);
   report.textContent=diagnostics.report;
   result.textContent=(meta.warnings||[]).join('\n');
   status.textContent='Converted: '+summary;
   // Do not rely on native confirm(), which browsers may silently suppress.
   if(diagnostics.reasons.length){
    status.textContent='Converted — awaiting your decision.';
    return confirmLarge(diagnostics.reasons);
   }
   return true;
  },(received,total)=>{
   const now=Date.now();
   if(now-last>250||received===total){
    last=now;
    status.textContent='Downloading converted GLB… '+mib(received)+' / '+mib(total);
   }
  });
  status.textContent='Decoding converted GLB… '+summary;
  // Paint the stage change before synchronous work in the GLTF loader.
  await new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
  await loadGLB(data);
  status.textContent='Imported '+(isDaz()?'DAZ':'Blender')+' figure. '+summary;
  // Keep the conversion result and any warnings visible until closed.

 });}
 $('blender-convert').onclick=()=>convert(false);
 $('blender-analyze').onclick=()=>convert(true);
}
