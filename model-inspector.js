// Inspect the loaded scene, not the original file format: names, geometry,
// original materials and the exact Three.js runtime skeleton/weight bindings.
import * as T from 'three';
import {buildMeshTree,filterMeshTree,renderMeshTree} from './mesh-tree.js';

const fmt=n=>Number(n).toLocaleString();
const name=o=>String(o?.userData?.name||o?.name||o?.type||'Unnamed');
const type=o=>o.isBone?'Bone':o.isSkinnedMesh?'Skinned mesh':o.isMesh?'Mesh':o.type;
const component=(a,i,j)=>j===0?a.getX(i):j===1?a.getY(i):j===2?a.getZ(i):a.getW(i);
function triangleRange(g){
 const n=g.index?.count??g.attributes.position?.count??0;
 const start=Math.min(n,Math.max(0,g.drawRange.start));
 return [start,Math.min(n,start+g.drawRange.count)];
}
export function skinWeights(mesh){
 const n=mesh.geometry.attributes.position?.count||0;
 const a=mesh.geometry.attributes.skinIndex,w=mesh.geometry.attributes.skinWeight,bones=mesh.skeleton?.bones||[];
 const direct=new Map();
 let weighted=0,invalid=0,nonUnit=0;
 if(!mesh.isSkinnedMesh||!a||!w||!bones.length||a.itemSize<4||w.itemSize<4)
  return {direct,weighted,unweighted:n,invalid,nonUnit,hasAttributes:false};
 for(let i=0;i<n;i++){
  // Count each contributing joint once per vertex, even if duplicated in the four slots.
  let total=0,bad=false,used=[];
  if(i>=a.count||i>=w.count){invalid++;continue;}
  for(let j=0;j<4;j++){
   const weight=component(w,i,j),index=component(a,i,j);
   if(!Number.isFinite(weight)||weight<0){bad=true;continue;}
   if(weight===0)continue;
   if(!Number.isInteger(index)||!bones[index]){bad=true;continue;}
   total+=weight;
   if(!used.includes(bones[index]))used.push(bones[index]);
  }
  if(bad)invalid++;
  if(used.length){
   weighted++;
   if(Math.abs(total-1)>.001)nonUnit++;
   for(const bone of used)direct.set(bone,(direct.get(bone)||0)+1);
  }
 }
 return {direct,weighted,unweighted:n-weighted,invalid,nonUnit,hasAttributes:true};
}

export function inspectModel(root){
 const nodes=[],meshes=[],bones=[],byObject=new Map(),influence=new Map(),skeletons=new Set();
 function boneInfo(bone){
  if(!influence.has(bone))influence.set(bone,{direct:new Map(),descendant:new Set(),rigid:new Set()});
  return influence.get(bone);
 }
 root.traverse(o=>{
  const record={object:o,name:name(o),type:type(o)};
  nodes.push(record);byObject.set(o,record);
  if(o.isBone){bones.push(record);boneInfo(o);}
  if(!o.isMesh||!o.geometry?.attributes.position)return;
  const g=o.geometry,[start,end]=triangleRange(g);
  Object.assign(record,{vertices:g.attributes.position.count,triangles:Math.floor((end-start)/3),
   morphs:g.morphAttributes.position?.length||0,weights:skinWeights(o)});
  meshes.push(record);
  if(o.isSkinnedMesh&&o.skeleton)skeletons.add(o.skeleton);
  for(const [bone,count] of record.weights.direct){
   boneInfo(bone).direct.set(record,count);
   for(let parent=bone.parent;parent;parent=parent.parent)
    if(parent.isBone)boneInfo(parent).descendant.add(record);
  }
  if(!o.isSkinnedMesh)for(let parent=o.parent;parent;parent=parent.parent)
   if(parent.isBone)boneInfo(parent).rigid.add(record);
 });
 return {root,nodes,meshes,bones,byObject,influence,skeletons};
}

// A bone with no direct weights can still move weighted descendants or
// rigidly parented meshes. Keep those ancestor controls as well.
export function influencingBones(info){
 return new Set(info.bones.map(r=>r.object).filter(bone=>{
  const b=info.influence.get(bone);
  return b&&(b.direct.size||b.descendant.size||b.rigid.size);
 }));
}

export function descendantMeshes(record,info){
 const matches=[];
 record.object.traverse(o=>{const r=info.byObject.get(o);if(r?.vertices!=null)matches.push(r);});
 return matches;
}

export function textureDescription(texture){
 const source=texture.source?.data||texture.image;
 const width=source?.width||source?.videoWidth,height=source?.height||source?.videoHeight;
 return [texture.name||'',width&&height?width+' × '+height:''].filter(Boolean).join(' · ')||'Embedded texture';
}

// Count edge/vertex-connected islands in bind geometry, welding exactly
// coincident positions so UV/material splits do not count as separate shells.
// Touching shells can merge; this is a diagnostic, not automatic segmentation.
export function connectedIslands(geometry){
 const a=geometry.attributes.position,n=a?.count||0;
 if(n>500000)throw Error('Island scan limited to 500,000 vertices per mesh.');
 const parent=new Int32Array(n),rank=new Uint8Array(n),positions=new Map();
 for(let i=0;i<n;i++)parent[i]=i;
 const find=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;};
 function join(a,b){a=find(a);b=find(b);if(a===b)return;if(rank[a]<rank[b])[a,b]=[b,a];parent[b]=a;if(rank[a]===rank[b])rank[a]++;}
 for(let i=0;i<n;i++){
  const key=a.getX(i)+','+a.getY(i)+','+a.getZ(i);
  if(positions.has(key))join(i,positions.get(key));else positions.set(key,i);
 }
 const [start,end]=triangleRange(geometry),idx=geometry.index;
 const read=i=>idx?idx.getX(i):i;
 for(let i=start;i+2<end;i+=3){join(read(i),read(i+1));join(read(i),read(i+2));}
 const counts=new Map();
 for(let i=start;i+2<end;i+=3){const key=find(read(i));counts.set(key,(counts.get(key)||0)+1);}
 return [...counts.values()].sort((a,b)=>b-a);
}

// View-only controls: hide individual render-layer membership rather than
// object visibility, so child bones/meshes and project/export data stay intact.
export function createInspectorVisibility(records){
 const original=new Map(records.map(r=>[r,r.object.layers.mask])),hidden=new Set();
 let beforeIsolation=null;
 function apply(record,hide){
  if(!original.has(record))return;
  if(hide){hidden.add(record);record.object.layers.disable(0);}
  else{hidden.delete(record);record.object.layers.mask=original.get(record);}
 }
 function unisolate(){
  if(!beforeIsolation)return;
  for(const r of original.keys())apply(r,beforeIsolation.has(r));
  beforeIsolation=null;
 }
 return {hidden,get isolated(){return beforeIsolation!==null;},unisolate,
  set(record,hide){unisolate();apply(record,hide);},
  showAll(){beforeIsolation=null;for(const r of original.keys())apply(r,false);},
  isolate(visible){
   if(!beforeIsolation)beforeIsolation=new Set(hidden);
   const chosen=new Set(visible);for(const r of original.keys())apply(r,!chosen.has(r));
  }};
}

// Report the renderer's sorted main-pass queues, not a guessed mesh order.
// Depth/alpha tests still decide visibility per fragment, and transmission
// may involve extra passes. The render list itself is camera-dependent.
const materialList=m=>Array.isArray(m)?m:[m];
const enumName=(value,keys)=>keys.find(key=>T[key]===value)||value;
export function renderingParameters(m){
 if(!m)return null;
 const result={name:m.name,type:m.type,materialId:m.id};
 for(const key of ['visible','opacity','transparent','transmission','alphaTest','alphaHash','alphaToCoverage',
  'depthWrite','depthTest','colorWrite','polygonOffset','polygonOffsetFactor','polygonOffsetUnits',
  'roughness','metalness','specularIntensity','ior','thickness','forceSinglePass','premultipliedAlpha','vertexColors'])
  if(m[key]!==undefined)result[key]=m[key];
 for(const [key,values] of [
  ['side',['FrontSide','BackSide','DoubleSide']],
  ['depthFunc',['NeverDepth','AlwaysDepth','LessDepth','LessEqualDepth','EqualDepth','GreaterEqualDepth','GreaterDepth','NotEqualDepth']],
  ['blending',['NoBlending','NormalBlending','AdditiveBlending','SubtractiveBlending','MultiplyBlending','CustomBlending']]
 ])if(m[key]!==undefined)result[key]=enumName(m[key],values);
 if(m.color?.isColor)result.color='#'+m.color.getHexString();
 if(m.specularColor?.isColor){
  result.specularColor='#'+m.specularColor.getHexString();
  result.specularColorLinear=m.specularColor.toArray(); // Preserve HDR values lost by hex formatting.
 }
 result.textures=Object.fromEntries(Object.entries(m).filter(([,value])=>value?.isTexture).map(([key,value])=>[key,textureDescription(value)]));
 return result;
}
function scenePath(o,root){
 const parts=[];for(let n=o;n;n=n.parent){parts.unshift(name(n));if(n===root)break;}
 return parts.join(' / ');
}
function meshRendering(r,info,materialFor,viewportMaterials){
 const o=r.object,active=materialList(viewportMaterials?.get(o)||o.material),project=materialList(materialFor(o));
 let visible=true;for(let n=o;n;n=n.parent)visible=visible&&n.visible;
 return {meshId:info.meshes.indexOf(r)+1,name:r.name,path:scenePath(o,info.root),objectId:o.id,
  renderOrder:o.renderOrder,objectVisible:o.visible,ancestorsVisible:visible,layersMask:o.layers.mask,
  groups:o.geometry.groups.map(g=>({start:g.start,count:g.count,materialIndex:g.materialIndex})),
  projectMaterials:project.map(renderingParameters),viewportMaterials:active.map(renderingParameters)};
}
export function renderingReport(info,materialFor,frame,subset=new Set()){
 const meshes=info.meshes.map(r=>({...meshRendering(r,info,materialFor,frame.viewportMaterials),exportChecked:subset.has(r)}));
 const ids=new Map(info.meshes.map((r,i)=>[r.object,i+1]));
 const queue=[];
 let position=0;
 for(const pass of ['opaque','transmissive','transparent']){
  for(const item of frame.list?.[pass]||[]){
   position++;
   const source=ids.has(item.object)?item.object:item.object.userData?.sourceMesh;
   if(!ids.has(source))continue;
   queue.push({position,pass,meshId:ids.get(source),name:name(source),preview:item.object!==source,
    groupOrder:item.groupOrder,renderOrder:item.renderOrder,z:item.z,
    materialIndex:item.group?.materialIndex??null,material:renderingParameters(item.material)});
  }
 }
 return {version:1,threeRevision:T.REVISION,camera:frame.camera,sortObjects:frame.sortObjects,
  note:'Main-pass render queue in draw order (positions include omitted stage objects); depth and alpha tests determine actual pixel visibility. Z is the projected object sorting key, not per-pixel depth. Transmission prepasses and double-sided extra draws are not listed.',
  queue,meshes};
}

function element(tag,text='',className=''){
 const e=document.createElement(tag);if(text)e.textContent=text;if(className)e.className=className;return e;
}
export function createModelInspector({panel,scene,materialFor,onViewChange,onSelectBone,onDownload,materialEditor,onMaterialChange=()=>{},captureFrame,onDownloadReport}){
 const $=id=>document.getElementById(id);
 const tree=$('inspector-tree'),summary=$('inspector-summary'),detail=$('inspector-details'),pose=$('inspector-pose-bone');
 const search=$('inspector-search'),mode=$('inspector-view');
 let model=null,info=null,visibility=null,selected=null,poseBone=null,rows=new Map(),downloading=false,subset=new Set();
 let meshTree=[],expanded=new Set(),groupRecords=new Map();
 const subsetDownload=$('inspector-download-subset'),subsetClear=$('inspector-clear-subset'),renderOutput=$('inspector-render-output');
 const box=new T.Box3(),helper=new T.Box3Helper(box,0xffbc55);
 helper.visible=false;helper.renderOrder=100;helper.material.depthTest=false;scene.add(helper);
 function ensure(){
  if(info||!model)return;
  info=inspectModel(model);visibility=createInspectorVisibility(info.meshes);meshTree=buildMeshTree(model,info.meshes);
 }
 function updateSummary(){
  if(!info)return;
  const skinned=info.meshes.filter(r=>r.object.isSkinnedMesh),weighted=skinned.filter(r=>r.weights.weighted>0);
  const total=info.meshes.reduce((n,r)=>n+r.triangles,0);
  const missing=skinned.reduce((n,r)=>n+r.weights.unweighted,0);
  const invalid=skinned.reduce((n,r)=>n+r.weights.invalid,0);
  summary.textContent=fmt(info.meshes.length)+' meshes · '+fmt(total)+' triangles · '+fmt(info.bones.length)+' bones · '+fmt(info.skeletons.size)+' skeletons. '+
   fmt(weighted.length)+' weighted meshes / '+fmt(skinned.length)+' skinned meshes'+
   (missing?' · '+fmt(missing)+' skinned vertices without valid weights':'')+
   (invalid?' · '+fmt(invalid)+' vertices with invalid weights/indices':'')+
   (visibility.hidden.size?' · '+fmt(visibility.hidden.size)+' hidden in viewport':'')+
   (!weighted.length&&info.bones.length?' · No weighted meshes found; bone handles alone do not establish skinning.':'');
 }
 function updateHighlight(){
  helper.visible=false;
  if(!panel.open||!selected||!info||selected.object?.isBone)return;
  const meshes=selectedMeshes().filter(r=>!visibility.hidden.has(r)&&r.object.layers.isEnabled(0));
  if(!meshes.length)return;
  box.makeEmpty();model.updateMatrixWorld(true);
  // Only selected geometry, not children such as unrelated attached meshes.
  const p=new T.Vector3();
  try{
   for(const r of meshes){
    const o=r.object;o.updateWorldMatrix(true,false);
    for(let i=0;i<r.vertices;i++)box.expandByPoint(o.getVertexPosition(i,p).applyMatrix4(o.matrixWorld));
   }
  }catch(e){console.warn('Cannot highlight selected geometry:',e);return;}
  helper.visible=!box.isEmpty()&&Number.isFinite(box.min.x)&&Number.isFinite(box.max.x);
 }
 function targets(r){return r.meshRecords??(r.object?.isBone?[]:r.vertices!=null?[r]:descendantMeshes(r,info));}
 function selectedMeshes(){return selected?targets(selected):[];}
 function updateRows(){
  for(const [r,{button,check,exportCheck}] of rows){
   button.classList.toggle('active',r===selected);
   const meshes=targets(r);
   if(check){const count=meshes.filter(m=>!visibility.hidden.has(m)).length;check.checked=count===meshes.length;check.indeterminate=count>0&&count<meshes.length;}
   if(exportCheck){const count=meshes.filter(m=>subset.has(m)).length;exportCheck.checked=count===meshes.length;exportCheck.indeterminate=count>0&&count<meshes.length;}
  }
  updateExportControls();
 }
 function updateExportControls(){
  subsetDownload.textContent='Download subset GLB ('+subset.size+')';
  subsetDownload.disabled=!subset.size||downloading;subsetClear.disabled=!subset.size;
 }
 async function downloadMeshes(meshes,label){
  if(downloading||!meshes.length)return;
  downloading=true;updateExportControls();
  try{await onDownload(meshes.map(m=>m.object),label);}finally{downloading=false;updateExportControls();if(info)updateDetail();}
 }
 function captureRendering(){
  if(!info||!captureFrame)return null;
  try{
   const report=renderingReport(info,materialFor,captureFrame(),subset);
   renderOutput.textContent=report.note+'\n\n'+(report.queue.map(q=>q.position+'. '+q.pass+' · #'+q.meshId+' '+q.name+(q.preview?' (detail preview)':'')+' · '+(q.material?.name||q.material?.type||'Material')+' · groupOrder='+q.groupOrder+' renderOrder='+q.renderOrder+' z='+Number(q.z).toFixed(5)).join('\n')||'No imported meshes in the current render queue.')+'\n\nNot queued: '+(report.meshes.filter(m=>!report.queue.some(q=>q.meshId===m.meshId)).map(m=>'#'+m.meshId+' '+m.name).join(', ')||'none');
   return report;
  }catch(e){renderOutput.textContent='Cannot capture rendering: '+e.message;return null;}
 }
 function changeView(fn){
  onViewChange();fn();updateRows();updateSummary();updateDetail();updateHighlight();
 }
 function choose(record){
  onViewChange();selected=record;
  if(record.object?.isBone)onSelectBone(record.object);
  if(visibility.isolated){
   const meshes=selectedMeshes();
   if(meshes.length)visibility.isolate(meshes);else visibility.unisolate();
   updateSummary();
  }
  updateRows();updateDetail();updateHighlight();
 }
 function createRow(record){
  const row=element('div','','inspector-row'),button=element('button',record.name,'inspector-node');
  button.type='button';button.title=record.type+' · '+(record.path||path(record.object));
  button.onclick=()=>choose(record);button.setAttribute('aria-label',record.name+' ('+record.type+')');
  row.append(button);
  const kind=element('small',record.object?.isBone?'Bone':record.object?.isSkinnedMesh?'Skin':record.object?.isMesh?'Mesh':record.type);
  row.append(kind);
  let check,exportCheck;
  const meshes=targets(record);
  if(meshes.length){
   check=element('input');check.type='checkbox';check.checked=!visibility.hidden.has(record);
   check.title='Show in viewport';check.setAttribute('aria-label','Show '+record.name);
   check.onchange=()=>changeView(()=>meshes.forEach(m=>visibility.set(m,!check.checked)));
   row.append(check);
   exportCheck=element('input');exportCheck.type='checkbox';exportCheck.checked=subset.has(record);
   exportCheck.title='Include in export subset';exportCheck.setAttribute('aria-label','Export '+record.name);
   exportCheck.onchange=()=>{for(const m of meshes){if(exportCheck.checked)subset.add(m);else subset.delete(m);}updateRows();};
   row.append(exportCheck);
  }
  rows.set(record,{button,check,exportCheck});return row;
 }
 function path(o){
  const parts=[];for(let n=o;n;n=n.parent){parts.unshift(name(n));if(n===model)break;}
  return parts.join(' / ');
 }
 function branch(record,open=false){
  const kids=record.object.children.map(o=>info.byObject.get(o)).filter(Boolean);
  if(!kids.length)return createRow(record);
  const node=element('details','','inspector-branch'),label=element('summary'),children=element('div','','inspector-children');
  // Keep the interactive row outside <summary> so checkbox/button clicks
  // cannot accidentally toggle the disclosure in different browsers.
  label.textContent=record.name+' · '+record.type;
  label.title=path(record.object);
  node.append(label,children);
  let built=false;
  function populate(){if(built||!node.open)return;built=true;children.append(createRow(record));for(const child of kids)children.append(branch(child));updateRows();}
  node.addEventListener('toggle',populate);node.open=open;populate();return node;
 }
 function renderTree(){
  if(!info)return;
  rows=new Map();tree.replaceChildren();
  const term=search.value.trim().toLowerCase();
  if(mode.value==='meshes'){
   const matches=filterMeshTree(meshTree,term);
   if(!matches.length)tree.append(element('p','No matching objects.','muted'));
   renderMeshTree(tree,matches,{expanded,searching:!!term,rowFor(n){
    if(n.record)return createRow(n.record);
    if(!groupRecords.has(n.key))groupRecords.set(n.key,{name:n.name,type:n.type,path:n.path,object:n.object,meshRecords:n.records});
    return createRow(groupRecords.get(n.key));
   }});
  }else if(mode.value==='hierarchy'&&!term){
   tree.append(branch(info.byObject.get(model),true));
  }else{
   const list=mode.value==='meshes'?info.meshes:mode.value==='bones'?info.bones:info.nodes;
   const matches=list.filter(r=>!term||r.name.toLowerCase().includes(term));
   if(!matches.length)tree.append(element('p','No matching objects.','muted'));
   for(const r of matches)tree.append(createRow(r));
  }
  updateRows();
 }
 function boneLines(bone){
  const b=info.influence.get(bone);
  if(!b)return ['Not referenced by an imported skin.'];
  const direct=[...b.direct].sort((a,b)=>b[1]-a[1]);
  const descendants=[...b.descendant].filter(r=>!b.direct.has(r));
  const lines=[direct.length?'Direct weights on '+fmt(direct.length)+' mesh(es):':'No direct skin weights.'];
  for(const [r,count] of direct)lines.push('  '+r.name+' — '+fmt(count)+' vertices'+(b.descendant.has(r)?' (+ descendant weights)':''));
  if(descendants.length)lines.push('Descendant weights: '+descendants.map(r=>r.name).join(', '));
  if(b.rigid.size)lines.push('Rigidly parented geometry: '+[...b.rigid].map(r=>r.name).join(', '));
  if(!direct.length&&!descendants.length&&!b.rigid.size)lines.push('No mesh influence found for this bone or its descendants.');
  return lines;
 }
 function updatePose(){
  pose.textContent=info&&poseBone?'Current pose bone: '+name(poseBone)+'\n'+boneLines(poseBone).join('\n'):'';
 }
 function materialLines(r){
  const materials=materialFor(r.object),list=Array.isArray(materials)?materials:[materials];
  const lines=[];
  for(const [index,m] of list.entries()){
   if(!m)continue;
   const groups=r.object.geometry.groups.filter(g=>g.materialIndex===index);
   const triangles=groups.reduce((n,g)=>n+Math.floor(g.count/3),0);
   lines.push((m.name||'Material '+(index+1))+(groups.length?' — '+fmt(triangles)+' triangles':''));
   for(const [key,texture] of Object.entries(m))if(texture?.isTexture)lines.push('  '+key+': '+textureDescription(texture));
  }
  return lines;
 }
 function materialControls(meshes){
  const editor=materialEditor?.();if(!editor)return;
  const records=new Set();
  for(const r of meshes){
   const materials=materialFor(r.object);
   for(const m of Array.isArray(materials)?materials:[materials]){
    const record=editor.recordFor(m);if(record)records.add(record);
   }
  }
  if(!records.size)return;
  const section=element('details','','material-editor');
  section.open=true;section.append(element('summary','Material appearance'));
  section.append(element('p','Edits affect every mesh sharing this material in textured view, and are saved with the project and GLB exports.','muted'));
  for(const record of records){
   const panel=element('details','','material-controls');
   panel.open=records.size===1;
   panel.append(element('summary',(record.material.name||'Material')+' · #'+(record.id+1)));
   for(const [key,label] of [['roughness','Roughness'],['metalness','Metallic'],['specularIntensity','Specular intensity']]){
    if(!Object.hasOwn(record.original,key))continue;
    const row=element('div','','joint-row'),out=element('output',record.material[key].toFixed(2));
    row.append(element('span',label),out);panel.append(row);
    const input=element('input');input.type='range';input.min='0';input.max='1';input.step='0.01';input.value=record.material[key];
    input.setAttribute('aria-label',label+' — '+(record.material.name||'Material')+' #'+(record.id+1));
    input.title='Imported value: '+record.original[key].toFixed(2);
    input.oninput=()=>{editor.set(record,key,Number(input.value));out.textContent=record.material[key].toFixed(2);onMaterialChange();};
    panel.append(input);
   }
   if(record.roughnessMap){
    const label=element('label','','toggle'),input=element('input');input.type='checkbox';input.checked=!!record.material.roughnessMap;
    input.onchange=()=>{editor.set(record,'useRoughnessMap',input.checked);onMaterialChange();};
    label.append(input,element('span','Use imported roughness map'));panel.append(label);
    panel.append(element('p','If increasing roughness is not enough, turn off the map for uniform roughness.','muted'));
   }
   const reset=element('button','Reset material','wide');
   reset.onclick=()=>{editor.reset(record);onMaterialChange();updateDetail();};
   panel.append(reset);section.append(panel);
  }
  detail.append(section);
 }
 function updateDetail(){
  detail.replaceChildren();
  if(!selected||!info){detail.append(element('p','Select a mesh or bone to inspect it.','muted'));return;}
  detail.append(element('strong',selected.name+' · '+selected.type));
  detail.append(element('div',(selected.path||path(selected.object)),'muted inspector-path'));
  const r=selected,o=r.object,meshes=selectedMeshes(),lines=[];
  if(o?.isBone)lines.push(...boneLines(o));
  else if(r.vertices!=null){
   const w=r.weights;
   lines.push(fmt(r.vertices)+' vertices · '+fmt(r.triangles)+' triangles · '+fmt(r.morphs)+' morph target(s)');
   if(o.isSkinnedMesh){
    lines.push('Skeleton: '+fmt(o.skeleton?.bones.length||0)+' bones; '+fmt(w.direct.size)+' with nonzero weights.');
    lines.push(fmt(w.weighted)+' / '+fmt(r.vertices)+' vertices have valid positive weights.');
    if(!w.hasAttributes)lines.push('Missing skin indices, weights or skeleton.');
    if(w.unweighted)lines.push(fmt(w.unweighted)+' vertices without valid weights.');
    if(w.invalid)lines.push(fmt(w.invalid)+' vertices with invalid weight/index data.');
    if(w.nonUnit)lines.push(fmt(w.nonUnit)+' weighted vertices with sum different from 1.');
    if(w.direct.size===1)lines.push('All weighted vertices use one bone; this mesh will move rigidly with it.');
    const influences=[...w.direct].sort((a,b)=>b[1]-a[1]);
    if(influences.length)lines.push('Weighted bones:',...influences.map(([bone,count])=>'  '+name(bone)+' — '+fmt(count)+' vertices'));
   }else{
    let parent=o.parent;while(parent&&!parent.isBone)parent=parent.parent;
    lines.push(parent?'Rigid mesh parented to '+name(parent)+'.':'Unskinned mesh; no bone weights.');
   }
   lines.push('Materials:',...materialLines(r));
  }else lines.push(fmt(meshes.length)+' descendant meshes · '+fmt(meshes.reduce((n,m)=>n+m.triangles,0))+' triangles');
  detail.append(element('pre',lines.join('\n'),'inspector-info'));
  if(!meshes.length)return;
  const diagnostics=element('details','','material-editor');
  diagnostics.append(element('summary','Rendering parameters'));
  const parameters=element('pre','','inspector-info');
  const refresh=()=>{parameters.textContent=JSON.stringify(meshes.map(r=>meshRendering(r,info,materialFor)),null,2);};
  diagnostics.addEventListener('toggle',()=>{if(diagnostics.open)refresh();});
  const reload=element('button','Refresh parameters','wide');reload.onclick=refresh;
  diagnostics.append(reload,parameters);detail.append(diagnostics);
  materialControls(meshes);
  const actions=element('div','','library-actions');
  const hidden=meshes.every(m=>visibility.hidden.has(m));
  const toggle=element('button',hidden?'Show':'Hide'),isolate=element('button',visibility.isolated?'Unisolate':'Isolate');
  isolate.setAttribute('aria-pressed',String(visibility.isolated));
  toggle.onclick=()=>changeView(()=>meshes.forEach(m=>visibility.set(m,!hidden)));
  isolate.onclick=()=>changeView(()=>visibility.isolated?visibility.unisolate():visibility.isolate(meshes));
  actions.append(toggle,isolate);detail.append(actions);
  const download=element('button','Download selected GLB','wide');
  download.disabled=downloading;
  download.onclick=async()=>{if(downloading)return;download.disabled=true;await downloadMeshes(meshes,r.name);};
  detail.append(download);
  if(r.vertices!=null){
   const scan=element('button','Scan connected islands','wide'),report=element('p','','muted');
   scan.onclick=()=>{
    try{const counts=connectedIslands(o.geometry);report.textContent=fmt(counts.length)+' connected island(s). Largest triangle counts: '+counts.slice(0,8).map(fmt).join(', ')+'. Coincident vertices welded; touching parts may merge.';}
    catch(e){report.textContent=e.message;}
   };
   detail.append(scan,report);
  }
 }
 panel.addEventListener('toggle',()=>{
  if(!model)return;
  if(panel.open){ensure();updateSummary();renderTree();updatePose();updateDetail();updateHighlight();}
  else{visibility?.showAll();helper.visible=false;onViewChange();}
 });
 mode.onchange=search.oninput=()=>renderTree();
 $('inspector-show-all').onclick=()=>{if(info)changeView(()=>visibility.showAll());};
 subsetDownload.onclick=()=>downloadMeshes(info?info.meshes.filter(r=>subset.has(r)):[],'poser-mesh-subset');
 subsetClear.onclick=()=>{subset.clear();updateRows();};
 $('inspector-capture-render').onclick=captureRendering;
 $('inspector-download-report').onclick=()=>{const report=captureRendering();if(report)onDownloadReport?.(report);};
 return {
  setModel(next){
   visibility?.showAll();helper.visible=false;model=next;info=null;visibility=null;meshTree=[];expanded=new Set();groupRecords=new Map();selected=null;poseBone=null;rows=new Map();subset=new Set();renderOutput.textContent='';updateExportControls();
   panel.hidden=!model;panel.open=false;search.value='';mode.value='meshes';tree.replaceChildren();detail.replaceChildren();summary.textContent=pose.textContent='';
  },
  influencingBones(){ensure();return info?influencingBones(info):new Set();},
  setPoseBone(bone){poseBone=bone;if(panel.open&&model){ensure();updatePose();}},
  updateHighlight,
  previewSubset(meshes){ensure();if(!info)return;const chosen=new Set(meshes);changeView(()=>visibility.isolate(info.meshes.filter(r=>chosen.has(r.object))));},
  clearSubsetPreview(){if(info&&visibility.isolated)changeView(()=>visibility.unisolate());},
  resetView(){visibility?.showAll();selected=null;helper.visible=false;if(info){updateRows();updateSummary();updateDetail();}},
 };
}
