// Source packages live on the server; the converted GLB enters the same
// character pipeline as an ordinary imported GLB.
export function setupBlenderImport(loadGLB) {
 const $=id=>document.getElementById(id);
 const dialog=$('blender-dialog'), packages=$('blender-packages'), files=$('blender-models');
 const status=$('blender-status'), result=$('blender-warnings');
 const controls=['blender-directory-button','blender-file-button','blender-packages','blender-models','blender-convert'];
 let entries=[], available=false, busy=false;
 function sync(){
  for(const id of controls)$(id).disabled=busy;
  packages.disabled=busy||!entries.length;
  files.disabled=busy||!files.options.length;
  $('blender-convert').disabled=busy||!available||!packages.value||!files.value;
  $('blender-close').disabled=busy;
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
  entries=data.packages;available=data.available;
  packages.replaceChildren(new Option('Choose a saved source…',''),...entries.map(e=>new Option(e.id,e.id)));
  if(id)packages.value=id;
  selectPackage();
  status.textContent=available?'Choose a source package or upload a new one.':'Blender is not installed on the server. Install it with sudo apt install blender.';
 }
 async function run(fn){
  if(busy)return;
  busy=true;result.textContent='';sync();
  try{await fn();}catch(e){status.textContent=e.message;console.error(e);}
  finally{busy=false;sync();}
 }
 $('import-blender').onclick=()=>{
  dialog.showModal();
  run(()=>refresh(packages.value));
 };
 $('blender-close').onclick=()=>dialog.close();
 dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
 packages.onchange=selectPackage;
 files.onchange=sync;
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
   if(available)status.textContent=info.files.length>1?'Source saved. Select the Blender file to convert.':'Source saved. Click Convert and import.';
  });
 };
 $('blender-convert').onclick=()=>run(async()=>{
  status.textContent='Converting with Blender… Large models may take several minutes.';
  const response=await checked('/api/blender/convert',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:packages.value,file:files.value})});
  const data=await response.arrayBuffer();
  if(data.byteLength<4)throw Error('Invalid conversion response.');
  const n=new DataView(data).getUint32(0);
  if(n>data.byteLength-4)throw Error('Invalid conversion report.');
  const metadata=JSON.parse(new TextDecoder().decode(new Uint8Array(data,4,n)));
  result.textContent=metadata.warnings.join('\n');
  status.textContent='Loading converted GLB…';
  await loadGLB(data.slice(4+n));
  status.textContent='Imported Blender figure.';
  if(!metadata.warnings.length)dialog.close();
 });
}
