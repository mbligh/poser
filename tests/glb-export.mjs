import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {snapshotGLB,posedGeometry,encodeGLB,disposeGLBSnapshot} from '../glb-export.js';

// Browser FileReader used by Three's binary exporter; Node's Blob is real.
globalThis.FileReader=class {
 async readAsArrayBuffer(blob){this.result=await blob.arrayBuffer();this.onloadend?.();}
};
const require=createRequire(import.meta.url);
if(process.env.CANVAS_MODULE){
 const {createCanvas,ImageData}=require(process.env.CANVAS_MODULE);
 globalThis.ImageData=ImageData;
 globalThis.OffscreenCanvas=class {constructor(w,h){return createCanvas(w,h);}};
}
const g=new T.BufferGeometry();
g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0,1,1,0],3));
g.setAttribute('uv',new T.Float32BufferAttribute([0,0,1,0,0,1,1,1],2));
g.setAttribute('uv1',g.attributes.uv.clone());
g.setAttribute('color',new T.Float32BufferAttribute(new Array(12).fill(.5),3));
g.setAttribute('skinIndex',new T.Uint16BufferAttribute(new Array(16).fill(0),4));
g.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0],4));
g.setIndex([0,1,2,2,1,3]);g.addGroup(0,3,0);g.addGroup(3,3,1);g.computeVertexNormals();
g.setAttribute('tangent',new T.Float32BufferAttribute([1,0,0,1,1,0,0,1,1,0,0,1,1,0,0,1],4));
g.morphAttributes.position=[new T.Float32BufferAttribute([0,0,0,0,0,0,0,.4,0,0,.4,0],3)];g.morphTargetsRelative=true;
const mat=new T.MeshStandardMaterial({color:0x775533,vertexColors:true});
if(process.env.CANVAS_MODULE){
 const texture=rgb=>{const t=new T.DataTexture(new Uint8Array([...rgb,255]),1,1);t.needsUpdate=true;return t;};
 mat.map=texture([130,150,180]);mat.normalMap=texture([128,128,255]);
}
const mesh=new T.SkinnedMesh(g,[mat,new T.MeshStandardMaterial({color:0x448899})]);mesh.name='Body';
const bone=new T.Bone();bone.name='Joint';mesh.add(bone);mesh.bind(new T.Skeleton([bone]));
mesh.morphTargetInfluences[0]=.75;mesh.scale.set(-2,1.5,1);mesh.position.set(2,3,4);
const root=new T.Group();root.add(mesh);root.position.set(3,-2,.5);
root.updateMatrixWorld(true);bone.rotation.x=.4;bone.position.y=.3;
const prop=new T.Mesh(new T.BoxGeometry(.2,.3,.4),mat);prop.name='Equipment';bone.add(prop);
const hidden=new T.Mesh(new T.BoxGeometry(),mat);hidden.visible=false;root.add(hidden);
const stage=new T.Scene();stage.add(root,new T.GridHelper(),new T.PerspectiveCamera(),new T.Mesh(new T.BoxGeometry(),mat));
const base=new T.Mesh(new T.CylinderGeometry(),mat);stage.add(base);
stage.updateMatrixWorld(true);
const original=g.attributes.position.array.slice(),point=new T.Vector3();
const scale=.032/1.7,snapshot=snapshotGLB(root,base,{scale});
assert.equal(snapshot.children.length,3);
const baked=snapshot.children[0].geometry;
for(let i=0;i<4;i++){
 mesh.getVertexPosition(i,point).applyMatrix4(mesh.matrixWorld);
 assert(point.distanceTo(new T.Vector3().fromBufferAttribute(baked.attributes.position,i))<1e-6);
}
assert.deepEqual([...baked.index.array],[0,2,1,2,3,1]);
assert.equal(baked.attributes.tangent.getW(0),-1);
assert.deepEqual(baked.groups,g.groups);assert.deepEqual(g.attributes.position.array,original);
assert(!baked.attributes.skinWeight&&!baked.morphAttributes.position);
const data=Buffer.from(await encodeGLB(snapshot));
assert.equal(data.toString('ascii',0,4),'glTF');assert.equal(data.readUInt32LE(4),2);assert.equal(data.readUInt32LE(8),data.length);
const json=JSON.parse(data.toString('utf8',20,20+data.readUInt32LE(12)));
assert(!json.skins&&!json.animations&&!json.cameras);
assert.equal(json.meshes.length,3);assert.equal(json.meshes[0].primitives.length,2);
assert(json.nodes.some(n=>n.name==='Print base'));assert(json.nodes.some(n=>n.name==='Equipment'));
assert(json.nodes.some(n=>n.matrix?.[0]===scale));
const p=json.meshes[0].primitives[0];
for(const name of ['POSITION','NORMAL','TANGENT','TEXCOORD_0','TEXCOORD_1','COLOR_0'])assert(name in p.attributes);
assert(!p.targets&&!('JOINTS_0' in p.attributes));
if(process.env.CANVAS_MODULE){
 assert.equal(json.images.length,2);
 assert(json.images.every(i=>Number.isInteger(i.bufferView)&&!i.uri));
 assert(json.materials.some(m=>m.normalTexture&&m.pbrMetallicRoughness.baseColorTexture));
 const start=28+data.readUInt32LE(12);
 for(const i of json.images){const view=json.bufferViews[i.bufferView];assert.equal(data.subarray(start+(view.byteOffset||0),start+(view.byteOffset||0)+8).toString('hex'),'89504e470d0a1a0a');}
}
disposeGLBSnapshot(snapshot);
// Re-import a real untextured MakeHuman posed snapshot using the same loader.
const raw=fs.readFileSync(new URL('../vendor/bundled/MakeHuman.glb',import.meta.url));
const {scene}=await new GLTFLoader().parseAsync(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength),'');
scene.updateMatrixWorld(true);
let body;scene.traverse(o=>{if(o.isSkinnedMesh)body=o;});
assert(body);const joint=body.skeleton.bones.find(b=>b.name.replace(/[._]/g,'')==='upperarm01R');assert(joint);joint.rotation.z+=.6;
const sample=snapshotGLB(scene,null,{scale});
const expected=sample.children[0].geometry.attributes.position;
const bytes=await encodeGLB(sample);
const restored=(await new GLTFLoader().parseAsync(bytes,'')).scene;restored.updateMatrixWorld(true);
let restoredBody;restored.traverse(o=>{if(o.isMesh)restoredBody=o;});
assert(restoredBody&&!restoredBody.isSkinnedMesh);
assert.equal(restoredBody.geometry.attributes.position.count,expected.count);
for(let i=0;i<expected.count;i++){
 const a=new T.Vector3().fromBufferAttribute(expected,i).multiplyScalar(scale);
 const b=new T.Vector3().fromBufferAttribute(restoredBody.geometry.attributes.position,i).applyMatrix4(restoredBody.matrixWorld);
 assert(a.distanceTo(b)<1e-7);
}
disposeGLBSnapshot(sample);
console.log('Synthetic skinned/morphed/reflected geometry, material groups, equipment/base filtering and real MakeHuman GLB round-trip passed'+(process.env.CANVAS_MODULE?', including embedded diffuse and normal PNG textures.':'.'));
