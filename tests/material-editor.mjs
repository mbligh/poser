import assert from 'node:assert/strict';
import * as T from 'three';
import {createImportedMaterialEditor} from '../material-editor.js';
import {snapshotGLB,disposeGLBSnapshot,encodeGLB} from '../glb-export.js';
const texture=new T.Texture();
function setup(){
 const editor=createImportedMaterialEditor();
 const skin=new T.MeshPhysicalMaterial({name:'Surface',roughness:.15,metalness:.1,specularIntensity:.8,roughnessMap:texture});
 const jacket=new T.MeshStandardMaterial({name:'Surface',roughness:.5,metalness:0});
 const detailA=skin.clone(),detailB=skin.clone(),detailJ=jacket.clone();
 const record=editor.add(skin,detailA);
 assert.equal(editor.add(skin,detailB),record);
 const other=editor.add(jacket,detailJ);
 assert.notEqual(record.id,other.id);
 return {editor,skin,jacket,detailA,detailB,record,other};
}
const {editor,skin,jacket,detailA,detailB,record,other}=setup();
editor.set(record,'roughness',.65);
editor.set(record,'metalness',0);
editor.set(record,'specularIntensity',.25);
editor.set(record,'useRoughnessMap',false);
for(const m of [skin,detailA,detailB]){
 assert.equal(m.roughness,.65);assert.equal(m.metalness,0);
 assert.equal(m.specularIntensity,.25);assert.equal(m.roughnessMap,null);
}
assert.equal(jacket.roughness,.5);assert.deepEqual(editor.originalTextures(),[texture]);
const data=JSON.parse(JSON.stringify(editor.snapshot()));
const next=setup();next.editor.restore(data);
assert.equal(next.skin.roughness,.65);assert.equal(next.detailB.roughnessMap,null);assert.equal(next.jacket.roughness,.5);
assert.deepEqual(next.editor.snapshot(),data);
// The export snapshot references the edited material rather than neutral clay.
const root=new T.Group();
root.add(new T.Mesh(new T.BoxGeometry(),skin),new T.Mesh(new T.BoxGeometry(),jacket));
const snapshot=snapshotGLB(root,null);
// Three.js GLTFExporter uses FileReader; provide the minimal Node equivalent.
globalThis.FileReader=class{
 readAsArrayBuffer(blob){blob.arrayBuffer().then(result=>{this.result=result;this.onloadend?.();});}
};
const bin=await encodeGLB(snapshot),view=new DataView(bin),len=view.getUint32(12,true);
const json=JSON.parse(new TextDecoder().decode(new Uint8Array(bin,20,len)).trim());
assert.deepEqual(json.materials.map(m=>m.pbrMetallicRoughness.roughnessFactor),[.65,.5]);
assert.equal(json.materials[0].extensions.KHR_materials_specular.specularFactor,.25);
assert.equal(json.materials[0].pbrMetallicRoughness.metallicRoughnessTexture,undefined);
disposeGLBSnapshot(snapshot);
editor.reset(record);assert.equal(skin.roughness,.15);assert.equal(detailA.roughnessMap,texture);
assert.deepEqual(editor.snapshot(),[]);
editor.set(other,'roughness',5);assert.equal(jacket.roughness,1);
editor.set(other,'roughness','0');assert.equal(jacket.roughness,1);
editor.restore([{id:1,roughness:-2,metalness:NaN,specularIntensity:.1,useRoughnessMap:false},{id:99,roughness:.2}]);
assert.equal(jacket.roughness,0);assert.equal(jacket.metalness,0);assert.equal(jacket.specularIntensity,undefined);
editor.restore(undefined);assert.equal(jacket.roughness,.5);
console.log('Material editor: duplicate names, shared materials, isolated settings, JSON restore, validation, map reset and actual GLB export passed.');
