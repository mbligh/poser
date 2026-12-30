import assert from 'node:assert/strict';
import * as T from 'three';
import {createImportedMaterialEditor} from '../material-editor.js';
import {inspectModel,influencingBones,skinWeights,descendantMeshes,connectedIslands,createInspectorVisibility,textureDescription,createModelInspector,renderingParameters,renderingReport} from '../model-inspector.js';
import {snapshotGLB,disposeGLBSnapshot,encodeGLB} from '../glb-export.js';

const scene=new T.Scene(),root=new T.Group();root.name='Character';scene.add(root);
const rig=new T.Group();rig.name='Armature';root.add(rig);
const parent=new T.Bone(),child=new T.Bone(),unused=new T.Bone();
parent.name='Hips';child.name='Arm';unused.name='Control only';rig.add(parent,unused);parent.add(child);child.position.y=1;
const skeleton=new T.Skeleton([parent,child,unused]);
const geometry=new T.BufferGeometry();
geometry.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,1,0,0,1,0,1,0,0],3));
geometry.setIndex([0,1,2,0,3,1]);geometry.computeVertexNormals();
geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute([0,0,0,0,1,1,0,0,1,0,0,0,0,0,0,0],4));
geometry.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0,.5,.3,.2,0,1,0,0,0,1,0,0,0],4));
const mesh=new T.SkinnedMesh(geometry,new T.MeshStandardMaterial());mesh.name='Body';root.add(mesh);
root.updateMatrixWorld(true);mesh.bind(skeleton);
const jacketGroup=new T.Group();jacketGroup.name='Jacket';root.add(jacketGroup);
const jacket=new T.Mesh(new T.BoxGeometry(.5,.5,.5),new T.MeshStandardMaterial({name:'Leather'}));
jacket.name='Jacket fabric';jacketGroup.add(jacket);
const buttons=new T.Mesh(new T.BoxGeometry(.1,.1,.1),new T.MeshStandardMaterial({name:'Metal'}));
buttons.name='Buttons';jacketGroup.add(buttons);
const weapon=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial());weapon.name='Rigid prop';child.add(weapon);
root.updateMatrixWorld(true);
const info=inspectModel(root),body=info.byObject.get(mesh),coat=info.byObject.get(jacket);
assert.equal(info.meshes.length,4);
assert.equal(info.bones.length,3);
assert.equal(info.skeletons.size,1);
assert.equal(body.triangles,2);
assert.equal(body.weights.weighted,4);
assert.equal(body.weights.direct.get(parent),3);
assert.equal(body.weights.direct.get(child),2); // duplicate child slot counted once
assert.equal(body.weights.unweighted,0);
assert.equal(coat.weights.weighted,0);
assert.equal(info.influence.get(parent).direct.get(body),3);
assert.ok(info.influence.get(parent).descendant.has(body));
assert.ok(info.influence.get(parent).rigid.has(info.byObject.get(weapon)));
assert.equal(info.influence.get(unused).direct.size,0);
assert.equal(info.influence.get(unused).descendant.size,0);
assert.equal(info.influence.get(unused).rigid.size,0);
assert.deepEqual(influencingBones(info),new Set([parent,child]));
assert.deepEqual(descendantMeshes(info.byObject.get(jacketGroup),info).map(r=>r.name),['Jacket fabric','Buttons']);
// Confirm one sample really deforms when its weighted joint rotates.
const before=mesh.getVertexPosition(1,new T.Vector3());
child.rotation.z=.6;root.updateMatrixWorld(true);
const after=mesh.getVertexPosition(1,new T.Vector3());
assert.ok(after.distanceTo(before)>.05);
const bad=geometry.clone();
bad.attributes.skinIndex.setX(0,9);
bad.attributes.skinWeight.setXYZW(1,0,0,0,0);
const broken=new T.SkinnedMesh(bad,mesh.material);broken.bind(skeleton);
const diagnostic=skinWeights(broken);
assert.equal(diagnostic.invalid,1);
assert.equal(diagnostic.unweighted,2);
// UI visibility changes layer 0 only; child transforms and export stay intact.
jacket.layers.enable(3); // reset controller to capture pre-existing layer
const masks=createInspectorVisibility(info.meshes);
masks.isolate([coat]);
assert.equal(jacket.layers.isEnabled(0),true);
assert.equal(mesh.layers.isEnabled(0),false);
assert.equal(weapon.visible,true);
assert.equal(child.visible,true);
assert.equal(buttons.layers.isEnabled(0),false);
let snapshot=snapshotGLB(root,null);
assert.equal(snapshot.children.length,4,'inspection hiding must not affect full GLB export');
disposeGLBSnapshot(snapshot);
const selected=new Set(descendantMeshes(info.byObject.get(jacketGroup),info).map(r=>r.object));
snapshot=snapshotGLB(root,null,{include:o=>selected.has(o)});
assert.deepEqual(snapshot.children.map(o=>o.name),['Jacket fabric','Buttons']);
assert.equal(snapshot.children[0].material.name,'Leather');
// Encode a real binary GLB of the subset, not just a mock download.
globalThis.FileReader=class {
 async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend?.();}
};
const subsetGLB=Buffer.from(await encodeGLB(snapshot));
assert.equal(subsetGLB.toString('ascii',0,4),'glTF');
const json=JSON.parse(subsetGLB.toString('utf8',20,20+subsetGLB.readUInt32LE(12)));
assert.deepEqual(json.nodes.filter(n=>n.mesh!==undefined).map(n=>n.name),['Jacket fabric','Buttons']);
disposeGLBSnapshot(snapshot);
masks.showAll();
assert.ok(jacket.layers.isEnabled(0)&&jacket.layers.isEnabled(3)&&mesh.layers.isEnabled(0));
masks.set(body,true);
masks.isolate([coat]);
assert.equal(masks.isolated,true);
masks.isolate([body]);
assert.equal(mesh.layers.isEnabled(0),true);
assert.equal(jacket.layers.isEnabled(0),false);
masks.unisolate();
assert.equal(masks.isolated,false);
assert.equal(mesh.layers.isEnabled(0),false,'restore pre-isolation manually hidden mesh');
assert.ok(jacket.layers.isEnabled(0)&&jacket.layers.isEnabled(3));
masks.showAll();
// Two boxes, including split UV/normal seam vertices, are two islands.
const a=new T.BoxGeometry().toNonIndexed(),b=new T.BoxGeometry().toNonIndexed();b.translate(4,0,0);
const joined=new T.BufferGeometry();
joined.setAttribute('position',new T.Float32BufferAttribute([...a.attributes.position.array,...b.attributes.position.array],3));
assert.deepEqual(connectedIslands(joined),[12,12]);
assert.deepEqual(connectedIslands(a),[12]);
const texture=new T.DataTexture(new Uint8Array(4*8*16),8,16);texture.name='Leather normal';
assert.match(textureDescription(texture),/Leather normal · 8 × 16/);
console.log('Model Inspector: hierarchy, weighted bones, descendant/rigid influences, invalid weights, independent visibility, selection export and islands passed.');


// Exercise the panel's real event handlers against a minimal DOM. No browser
// WebGL context is needed to test the inspector's controls and lifecycle.
class Element {
 constructor(tag){this.tag=tag;this.children=[];this._text='';this.value='';this.open=false;this.listeners={};
  this.classList={toggle(){}};}
 set textContent(text){this._text=text;this.children=[];}
 get textContent(){return this._text+this.children.map(c=>c.textContent||'').join('');}
 append(...children){this.children.push(...children);}
 replaceChildren(...children){this.children=children;this._text='';}
 setAttribute(){}
 addEventListener(event,fn){this.listeners[event]=fn;}
 emit(event){this.listeners[event]?.({target:this});}
}
const els=new Map();
const lookup=id=>{if(!els.has(id))els.set(id,new Element('div'));return els.get(id);};
globalThis.document={createElement:tag=>new Element(tag),getElementById:lookup};
let selectedBone,exported,reportDownloaded,changes=0,materialChanges=0;
const editor=createImportedMaterialEditor();
jacket.material.roughness=.18;jacket.material.roughnessMap=texture;
editor.add(jacket.material,jacket.material.clone());
editor.add(buttons.material,buttons.material.clone());
// Capture diagnostic values and exact queue order with a synthetic main pass.
const viewportMaterial=new T.MeshPhysicalMaterial({name:'Cornea',metalness:0,roughness:.1,transmission:.8,transparent:true,opacity:.5,depthWrite:false});
const preview=new T.Mesh(jacket.geometry,viewportMaterial);preview.userData.sourceMesh=jacket;
const draw=(object,material,z,groupOrder=0,renderOrder=0,group=null)=>({object,material,z,groupOrder,renderOrder,group});
const frame={camera:{position:[0,0,5]},sortObjects:true,list:{
 opaque:[draw(new T.Mesh(),mesh.material,0),draw(mesh,mesh.material,.1),draw(buttons,buttons.material,.2)],
 transmissive:[draw(preview,viewportMaterial,.3,2,5,{materialIndex:0})],transparent:[]
}};
assert.equal(renderingParameters(viewportMaterial).depthWrite,false);
assert.equal(renderingParameters(viewportMaterial).depthFunc,'LessEqualDepth');
assert.equal(renderingParameters(viewportMaterial).transmission,.8);
viewportMaterial.specularColor.setRGB(1.5,1.2,.9);
assert.deepEqual(renderingParameters(viewportMaterial).specularColorLinear,[1.5,1.2,.9]);
const report=renderingReport(info,o=>o.material,frame,new Set([coat]));
assert.deepEqual(report.queue.map(q=>[q.position,q.name,q.pass]),[[2,'Body','opaque'],[3,'Buttons','opaque'],[4,'Jacket fabric','transmissive']]);
assert.equal(report.queue[2].preview,true);
assert.equal(report.queue[2].material.opacity,.5);
assert.equal(report.queue[2].groupOrder,2);
assert.equal(report.queue[2].renderOrder,5);
assert.equal(report.meshes.find(m=>m.name==='Jacket fabric').exportChecked,true);
assert.equal(report.meshes.find(m=>m.name==='Jacket fabric').projectMaterials[0].name,'Leather');
assert.equal(report.meshes.find(m=>m.name==='Jacket fabric').viewportMaterials[0].name,'Leather');
assert.equal(JSON.parse(JSON.stringify(report)).queue.length,3);
const inspector=createModelInspector({
 panel:lookup('model-inspector'),scene,materialFor:o=>o.material,
 onViewChange:()=>changes++,onSelectBone:b=>{selectedBone=b;inspector.setPoseBone(b);},
 materialEditor:()=>editor,onMaterialChange:()=>materialChanges++,
 captureFrame:()=>frame,onDownloadReport:r=>{reportDownloaded=r;},
 onDownload:async meshes=>{exported=meshes;}
});
function find(node,predicate){if(predicate(node))return node;for(const child of node.children){const found=find(child,predicate);if(found)return found;}}
function button(id,text){const result=find(lookup(id),e=>e.tag==='button'&&e.textContent===text);assert.ok(result,text);return result;}
inspector.setModel(root);
const panel=lookup('model-inspector');assert.equal(panel.hidden,false);
panel.open=true;panel.emit('toggle');
assert.match(lookup('inspector-summary').textContent,/4 meshes/);
assert.match(lookup('inspector-summary').textContent,/1 weighted meshes/);
button('inspector-tree','Jacket fabric').onclick();
assert.match(lookup('inspector-details').textContent,/Leather/);
assert.match(lookup('inspector-details').textContent,/Unskinned mesh/);
button('inspector-details','Refresh parameters').onclick();
assert.match(lookup('inspector-details').textContent,/"depthWrite": true/);
assert.match(lookup('inspector-details').textContent,/"opacity": 1/);
lookup('inspector-capture-render').onclick();
assert.match(lookup('inspector-render-output').textContent,/4\. transmissive/);
assert.match(lookup('inspector-render-output').textContent,/Not queued: #.*Rigid prop/);
lookup('inspector-download-report').onclick();
assert.equal(reportDownloaded.queue[2].material.transmission,.8);
// Export two meshes across a search filter; independent of visibility.
function exportCheck(name){
 const row=find(lookup('inspector-tree'),e=>e.tag==='div'&&e.children.some(c=>c.tag==='button'&&c.textContent===name));
 return find(row,e=>e.title==='Include in export subset');
}
// Group controls work while collapsed, and leaf overrides show a mixed state.
let groupCheck=exportCheck('Jacket');groupCheck.checked=true;groupCheck.onchange();
assert.equal(exportCheck('Buttons').checked,true);
assert.equal(exportCheck('Jacket fabric').checked,true);
let leafCheck=exportCheck('Buttons');leafCheck.checked=false;leafCheck.onchange();
assert.equal(groupCheck.indeterminate,true);
lookup('inspector-clear-subset').onclick();
const groupRow=find(lookup('inspector-tree'),e=>e.tag==='div'&&e.children.some(c=>c.tag==='button'&&c.textContent==='Jacket'));
const groupVisible=find(groupRow,e=>e.title==='Show in viewport');
groupVisible.checked=false;groupVisible.onchange();
assert.ok(!jacket.layers.isEnabled(0)&&!buttons.layers.isEnabled(0)&&mesh.layers.isEnabled(0));
lookup('inspector-show-all').onclick();
assert.equal(groupVisible.checked,true);
let check=exportCheck('Jacket fabric');check.checked=true;check.onchange();
lookup('inspector-search').value='Buttons';lookup('inspector-search').oninput();
check=exportCheck('Buttons');check.checked=true;check.onchange();
assert.equal(lookup('inspector-download-subset').textContent,'Download subset GLB (2)');
lookup('inspector-search').value='';lookup('inspector-search').oninput();
assert.equal(exportCheck('Jacket fabric').checked,true);
const buttonRow=find(lookup('inspector-tree'),e=>e.tag==='div'&&e.children.some(c=>c.tag==='button'&&c.textContent==='Buttons'));
const visible=find(buttonRow,e=>e.title==='Show in viewport');visible.checked=false;visible.onchange();
await lookup('inspector-download-subset').onclick();
assert.deepEqual(exported,[jacket,buttons]);
assert.equal(buttons.layers.isEnabled(0),false);
lookup('inspector-show-all').onclick();
lookup('inspector-clear-subset').onclick();
assert.equal(lookup('inspector-download-subset').disabled,true);
assert.equal(exportCheck('Buttons').checked,false);
const roughness=find(lookup('inspector-details'),e=>e.type==='range');
assert.ok(roughness);roughness.value='.65';roughness.oninput();
assert.equal(jacket.material.roughness,.65);assert.equal(buttons.material.roughness,1);
const useMap=find(lookup('inspector-details'),e=>e.type==='checkbox');
assert.ok(useMap);useMap.checked=false;useMap.onchange();
assert.equal(jacket.material.roughnessMap,null);
assert.deepEqual(editor.snapshot(),[{id:0,roughness:.65,useRoughnessMap:false}]);
button('inspector-details','Reset material').onclick();
assert.equal(jacket.material.roughness,.18);assert.equal(jacket.material.roughnessMap,texture);
assert.equal(materialChanges,3);assert.deepEqual(editor.snapshot(),[]);
button('inspector-details','Isolate').onclick();
assert.equal(mesh.layers.isEnabled(0),false);
assert.equal(jacket.layers.isEnabled(0),true);
button('inspector-details','Unisolate').onclick();
assert.equal(mesh.layers.isEnabled(0),true);
button('inspector-tree','Buttons').onclick();
button('inspector-details','Hide').onclick();
button('inspector-tree','Jacket fabric').onclick();
button('inspector-details','Isolate').onclick();
button('inspector-tree','Body').onclick();
assert.ok(mesh.layers.isEnabled(0)&&!jacket.layers.isEnabled(0));
button('inspector-details','Unisolate').onclick();
assert.ok(mesh.layers.isEnabled(0)&&jacket.layers.isEnabled(0)&&!buttons.layers.isEnabled(0));
button('inspector-details','Isolate').onclick();
button('inspector-tree','Jacket fabric').onclick();
assert.ok(!mesh.layers.isEnabled(0)&&jacket.layers.isEnabled(0));
button('inspector-details','Unisolate');
await button('inspector-details','Download selected GLB').onclick();
assert.deepEqual(exported,[jacket]);
button('inspector-details','Scan connected islands').onclick();
assert.match(lookup('inspector-details').textContent,/1 connected island/);
lookup('inspector-show-all').onclick();assert.equal(mesh.layers.isEnabled(0),true);
assert.equal(buttons.layers.isEnabled(0),true);
button('inspector-details','Isolate');
lookup('inspector-view').value='bones';lookup('inspector-view').onchange();
button('inspector-tree','Control only').onclick();
assert.equal(selectedBone,unused);
assert.match(lookup('inspector-pose-bone').textContent,/No mesh influence/);
lookup('inspector-search').value='arm';lookup('inspector-search').oninput();
assert.ok(button('inspector-tree','Arm'));
lookup('inspector-search').value='';lookup('inspector-view').value='hierarchy';lookup('inspector-view').onchange();
const branch=find(lookup('inspector-tree'),e=>e.tag==='details'&&e.children[0]?.textContent==='Jacket · Group');
assert.ok(branch);branch.open=true;branch.emit('toggle');button('inspector-tree','Jacket').onclick();
await button('inspector-details','Download selected GLB').onclick();
assert.deepEqual(exported,[jacket,buttons]);
button('inspector-details','Isolate').onclick();assert.equal(mesh.layers.isEnabled(0),false);
panel.open=false;panel.emit('toggle');assert.equal(mesh.layers.isEnabled(0),true);
check=exportCheck('Buttons');check.checked=true;check.onchange();
inspector.setModel(null);assert.equal(panel.hidden,true);assert.equal(lookup('inspector-download-subset').disabled,true);assert.equal(lookup('inspector-render-output').textContent,'');
assert.ok(changes>0);
console.log('Model Inspector panel: selection, search, hierarchy, isolation, restore, bone diagnostics and selected download verified.');
