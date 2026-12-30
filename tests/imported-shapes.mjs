import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {STLExporter} from 'three/addons/exporters/STLExporter.js';
import {createImportedShapes,morphSection} from '../imported-shapes.js';
import {snapshotGLB,encodeGLB,disposeGLBSnapshot} from '../glb-export.js';
globalThis.FileReader=class{
 async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend?.();}
};
function geometry(names){
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute([-.2,0,0,.2,0,0,0,1,0],3));
 g.setAttribute('skinIndex',new T.Uint16BufferAttribute(new Array(12).fill(0),4));
 g.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0],4));
 g.setIndex([0,1,2]);g.computeVertexNormals();g.morphTargetsRelative=true;
 g.morphAttributes.position=names.map((name,i)=>{
  const a=new T.Float32BufferAttribute([-.2,0,0,.2,0,0,0,.1*(i+1),0],3);a.name=name;return a;
 });return g;
}
const source=new T.Group(),bone=new T.Bone();bone.name='TestJoint';source.add(bone);
function add(name,names,weights){
 const mesh=new T.SkinnedMesh(geometry(names),new T.MeshStandardMaterial());mesh.name=name;
 mesh.morphTargetInfluences=weights.slice();source.add(mesh);source.updateMatrixWorld(true);
 mesh.bind(new T.Skeleton([bone]));return mesh;
}
add('Body',['FBMMuscularity','Key 1','JawWidth'],[.25,0,0]);
add('Shirt',['FBMMuscularity','Key 1'],[.25,0]);
add('Boots',['FBMMuscularity'],[.5]);
const raw=await new GLTFExporter().parseAsync(source,{binary:true});
if(process.argv[2])fs.writeFileSync(process.argv[2],Buffer.from(raw));
const load=async()=> (await new GLTFLoader().parseAsync(raw.slice(0),'')).scene;
const model=await load(),controller=createImportedShapes(model);
const body=model.getObjectByName('Body'),shirt=model.getObjectByName('Shirt'),boots=model.getObjectByName('Boots');
assert.equal(controller.fields.length,5);
const linked=controller.fields.find(f=>f.name==='FBMMuscularity'&&f.targets.length===2);
assert(linked);assert.equal(linked.section,'General');assert.equal(linked.value,.25);
assert.equal(morphSection('pJCMArmBend'),'Pose correctives');
assert.equal(morphSection('JawWidth'),'Head and face');
assert.equal(controller.fields.filter(f=>f.name==='Key 1').length,2);
const other=controller.fields.find(f=>f.name==='FBMMuscularity'&&f.targets.length===1);
assert.equal(other.baseline,.5);
const initial=body.geometry.attributes.position.array.slice(),initialQ=body.skeleton.bones[0].quaternion.clone();
body.computeBoundingBox();body.computeBoundingSphere();
assert(controller.set(linked.id,.8));
assert.equal(body.boundingBox,null);assert.equal(body.boundingSphere,null);
assert.equal(body.morphTargetInfluences[0],.8);assert.equal(shirt.morphTargetInfluences[0],.8);assert.equal(boots.morphTargetInfluences[0],.5);
assert.deepEqual(body.geometry.attributes.position.array,initial);
assert(body.skeleton.bones[0].quaternion.equals(initialQ));
body.skeleton.bones[0].rotation.z=.35;model.updateMatrixWorld(true);
const point=body.getVertexPosition(2,new T.Vector3()).applyMatrix4(body.matrixWorld);
const snapshot=snapshotGLB(model,null);
const baked=snapshot.children.find(m=>m.name==='Body');
assert(point.distanceTo(new T.Vector3().fromBufferAttribute(baked.geometry.attributes.position,2))<1e-6);
assert(!baked.geometry.morphAttributes.position);
const stl=new STLExporter().parse(snapshot,{binary:true});assert.equal(stl.getUint32(80,true),3);
const glb=await encodeGLB(snapshot),loaded=(await new GLTFLoader().parseAsync(glb,'')).scene;
assert(point.distanceTo(new T.Vector3().fromBufferAttribute(loaded.getObjectByName('Body').geometry.attributes.position,2))<1e-6);
disposeGLBSnapshot(snapshot);
const saved=JSON.parse(JSON.stringify(controller.snapshot()));
const restored=createImportedShapes(await load());restored.restore(saved);
assert.deepEqual(restored.snapshot(),saved);
restored.restore([{id:linked.id,value:'0'},{id:other.id,value:5},{id:'unknown',value:1}]);
assert.equal(restored.fields.find(f=>f.id===linked.id).value,.25);
assert.equal(restored.fields.find(f=>f.id===other.id).value,1);
controller.reset();assert.deepEqual(controller.snapshot(),[]);assert.equal(body.morphTargetInfluences[0],.25);
assert.equal(body.skeleton.bones[0].rotation.z,.35);
assert.deepEqual(createImportedShapes(new T.Group()).fields,[]);
console.log('Imported morph grouping, source defaults, invalid values, skinned pose, actual STL/GLB export and JSON persistence passed.');
