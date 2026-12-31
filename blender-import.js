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

const materialValue=v=>Array.isArray(v)?'['+v.map(materialValue).join(', ')+']':typeof v==='number'?String(Number(v.toFixed(5))):v??'unavailable';
export function materialDiagnosticLines(data){
 const lines=['','Material diagnostics (Blender '+data.blenderVersion+' → GLB)',
  fmt(data.sourceCount)+' source materials on visible meshes · '+fmt(data.exportCount)+' exported materials',
  'Matched by exact material name only; missing/duplicate names are not assumed to be the same material.',
  'Blender 4.x Specular IOR Level 0.5 corresponds to glTF specular factor 1. Higher values can be encoded in linear specular colour.',
  'Linked socket defaults are not evaluated shader values. GLB factors are defaults when omitted; textures multiply or otherwise modify them.'];
 if(data.truncated)lines.push('Material diagnostics truncated to keep report size bounded.');
 const graphs=data.shaderGraphs,trees=new Map((graphs?.trees||[]).map(tree=>[tree.id,tree]));
 if(graphs){
  lines.push('Captured '+fmt(trees.size)+' shader trees (including shared nested group definitions). Full node connections and instance inputs are in Download conversion report JSON.');
  if(graphs.truncated)lines.push('Shader graph capture truncated; omitted tree references or partial node/link lists may exist.');
 }
 const source=data.source||[],exported=data.exported||[];
 const names=new Set([...source,...exported].map(m=>m.name));
 for(const name of names){
  const originals=source.filter(m=>m.name===name),converted=exported.filter(m=>m.name===name);
  lines.push('',name||'(Unnamed material)');
  if(!originals.length||!converted.length)lines.push('  No exact-name counterpart in '+(!originals.length?'source':'GLB')+' report.');
  if(originals.length>1||converted.length>1)lines.push('  Multiple exact-name records; correspondence is not unique.');
  for(const m of originals){
   lines.push('  Source Blender: '+(m.meshes.join(', ')||'no mesh names')+(m.meshCount>m.meshes.length?' (+'+(m.meshCount-m.meshes.length)+' more)':''));
   if(m.surface?.length)lines.push('    Surface: '+m.surface.map(n=>n.node+' ('+n.type+')').join(', '));
   if(m.renderSettings)lines.push('    Source rendering: '+Object.entries(m.renderSettings).map(([k,v])=>k+' '+materialValue(v)).join(' · '));
   if(m.shaderTree){
    const tree=trees.get(m.shaderTree);
    lines.push('    Source shader graph '+m.shaderTree+(tree?' ('+fmt(tree.nodeCount)+' nodes, '+fmt(tree.linkCount)+' links)':' (omitted)'));
    if(tree?.error)lines.push('      Graph inspection error: '+tree.error);
    for(const surface of m.surface||[]){
     const node=tree?.nodes.find(n=>n.name===surface.node);
     if(node?.type!=='GROUP')continue;
     lines.push('      '+node.groupName+' → '+(node.groupTree||'omitted definition'));
     for(const input of node.inputs||[]){
      if(!input.enabled)continue;
      lines.push('        '+input.name+': '+(input.linked?'linked (see graph)':materialValue(input.default)));
     }
    }
   }
   if(m.properties)lines.push('    Material properties: '+Object.entries(m.properties).map(([k,v])=>k+' '+materialValue(v)).join(' · '));
   for(const shader of m.principled){
    lines.push('    '+shader.node+(shader.directSurface?' (direct surface)':' (not confirmed active)'));
    for(const input of Object.values(shader.inputs)){
     let detail=input.linked?'linked from '+input.from.node+' ('+input.from.type+' / '+input.from.socket+')':'value '+materialValue(input.default);
     if(input.linked&&input.constant!=null)detail+=' · constant '+materialValue(input.constant);
     else if(input.linked&&input.default!=null)detail+=' · socket default '+materialValue(input.default)+' (not evaluated)';
     if(input.images?.length)detail+=' · images: '+input.images.join(', ');
     if(input.incompleteTrace)detail+=' · incomplete graph trace';
     lines.push('      '+input.socket+': '+detail);
    }
   }
   for(const note of m.notes||[])lines.push('    Note: '+note);
  }
  for(const m of converted){
   lines.push('  Exported GLB material #'+m.index+(m.unlit?' (unlit; specular not applicable)':''));
   lines.push('    Specular factor: '+materialValue(m.specularFactor)+(m.specularFactorExplicit?'':' (implicit default)')+
    ' · linear specular colour: '+materialValue(m.specularColorFactor)+(m.specularColorFactorExplicit?'':' (implicit default)')+
    ' · KHR_materials_specular '+(m.specularExtension?'present':'absent'));
   lines.push('    Roughness: '+materialValue(m.roughness)+' · metallic: '+materialValue(m.metallic)+' · IOR: '+materialValue(m.ior)+
    ' · alpha: '+m.alphaMode+' · base colour: '+materialValue(m.baseColor));
   if(m.transmission!=null)lines.push('    Transmission: '+materialValue(m.transmission)+' · clearcoat: '+materialValue(m.clearcoat)+
    ' · coat roughness: '+materialValue(m.clearcoatRoughness)+' · anisotropy: '+materialValue(m.anisotropyStrength)+
    ' · double sided: '+String(m.doubleSided));
   for(const [key,ref] of Object.entries(m.textures||{}))lines.push('    '+key+' #'+ref.index+' (UV '+ref.texCoord+'): '+
    (ref.images.map(i=>(i.name||'image #'+i.index)+(i.embedded?' (embedded)':'')).join(', ')||'no image reference'));
   if(!Object.keys(m.textures||{}).length)lines.push('    No reported PBR texture references.');
   if(m.extensions?.length)lines.push('    Extensions: '+m.extensions.join(', '));
  }
 }
 return lines;
}

// Keep the diagnostic report independent of the changing status line so
// a rejected import still exposes the conversion results.
export function conversionDiagnostics(meta,length,settings,elapsed) {
 const lines=[
  'Last conversion: '+settings.file,
  'Requested: '+(settings.targetTriangles?fmt(settings.targetTriangles)+' triangles':'original detail')+
    ' · '+(settings.maxTextureSize?fmt(settings.maxTextureSize)+' px textures':'original textures')+
    ' · '+(settings.bakeMorphs?'bake shape keys':'preserve shape keys')+
    (settings.discardMorphNormals?' · discard morph normals':' · preserve morph normals'),
  ...(settings.translateDazMaterials!==false&&settings.eyeTintRetention!=null?['DAZ eye tint retention: '+settings.eyeTintRetention+'%']:[]),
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
 if(meta.materialTranslationEnabled!=null){
  const rows=meta.materialTranslations||[];
  lines.push('',meta.materialTranslationEnabled?'DAZ shader conversion: '+rows.filter(r=>r.layers.length).length+' adapted · '+rows.filter(r=>!r.layers.length).length+' unchanged':'DAZ shader conversion disabled');
  for(const r of rows){
   lines.push('  '+r.name+': '+(r.layers.join(', ')||'unchanged'));
   for(const [key,value] of Object.entries(r.fields||{}))lines.push('    '+key+': '+(value.image?value.image+' (range '+value.range.map(materialValue).join('–')+')':materialValue(value)));
   for(const note of r.notes||[])lines.push('    '+note);
  }
 }
 if(meta.materialDiagnostics)for(const line of materialDiagnosticLines(meta.materialDiagnostics))lines.push(line);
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
 const decision=$('blender-decision'), downloadReport=$('blender-download-report');
 let lastReport=null;
 function retainReport(meta,settings){
  lastReport={settings,metadata:meta};downloadReport.hidden=false;
 }
 downloadReport.onclick=()=>{
  if(!lastReport)return;
  const url=URL.createObjectURL(new Blob([JSON.stringify(lastReport,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='poser-conversion-report.json';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
 };
 const controls=['blender-directory-button','blender-file-button','blender-packages','blender-models','blender-triangles','blender-textures','blender-bake-morphs','blender-discard-morph-normals','blender-translate-daz','blender-eye-tint','blender-analyze','blender-convert'];
 let entries=[], available=false, dazAvailable=false, busy=false, imported=false;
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
  $('blender-analyze').disabled=busy||!available||!packages.value||!files.value;
  $('blender-convert').disabled=$('blender-analyze').disabled||imported;
  $('blender-convert').textContent=imported?'Imported':'Convert and import';
  $('blender-close').disabled=busy;
  $('blender-bake-morphs').disabled=busy;
  $('blender-eye-tint').disabled=busy||$('blender-translate-daz').checked===false;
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
  imported=false;dialog.showModal();
  run(()=>refresh(packages.value));
 };
 $('blender-close').onclick=()=>dialog.close();
 dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
 packages.onchange=()=>{imported=false;selectPackage();sourceStatus();};
 files.onchange=()=>{imported=false;sync();sourceStatus();};
 for(const id of ['blender-triangles','blender-textures','blender-bake-morphs','blender-discard-morph-normals','blender-translate-daz','blender-eye-tint'])$(id).onchange=()=>{
  if(imported){imported=false;sourceStatus();}
  sync();
 };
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
   imported=false;await refresh(info.id);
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
  report.textContent=result.textContent='';lastReport=null;downloadReport.hidden=true;
  status.textContent='Converting with Blender… Optimizing geometry and textures may take several minutes.';
  const settings={
   id:packages.value,file:files.value,targetTriangles:Number($('blender-triangles').value),
   maxTextureSize:Number($('blender-textures').value),bakeMorphs:$('blender-bake-morphs').checked,
   discardMorphNormals:$('blender-discard-morph-normals').checked,
   translateDazMaterials:$('blender-translate-daz').checked !== false,
   eyeTintRetention:Number($('blender-eye-tint').value||50)
  };
  const started=Date.now();
  const response=await checked('/api/blender/convert',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...settings,reportOnly})});
  if(reportOnly){
   const meta=await response.json();
   retainReport(meta,settings);
   report.textContent=conversionDiagnostics(meta,meta.glbBytes,settings,Date.now()-started).report;
   result.textContent=(meta.warnings||[]).join('\n');
   status.textContent='Analysis complete. GLB was not downloaded or loaded.';
   return;
  }
  let summary='', last=0;
  const {data}=await readConversion(response,(meta,length)=>{
   summary=[meta.triangles==null?'':fmt(meta.triangles)+' triangles',mib(length)].filter(Boolean).join(' · ');
   const diagnostics=conversionDiagnostics(meta,length,settings,Date.now()-started);
   retainReport(meta,settings);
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
  imported=true;
  status.textContent='Imported '+(isDaz()?'DAZ':'Blender')+' figure. '+summary;
  // Keep the conversion result and any warnings visible until closed.

 });}
 $('blender-convert').onclick=()=>{if(!imported) return convert(false);};
 $('blender-analyze').onclick=()=>convert(true);
}
