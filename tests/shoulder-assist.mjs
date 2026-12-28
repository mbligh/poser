// Run after ./setup: node tests/shoulder-assist.mjs
// Use the bundled production skeleton and skin, not a toy armature.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as T from '../vendor/three/build/three.module.js';
import {createShoulderAssist} from '../shoulder-assist.js';

const glb=fs.readFileSync(new URL('../vendor/bundled/MakeHuman.glb',import.meta.url));
assert.equal(glb.readUInt32LE(0),0x46546c67);
const jsonLength=glb.readUInt32LE(12),gltf=JSON.parse(glb.subarray(20,20+jsonLength).toString()),bin=28+jsonLength;
const nodes=gltf.nodes.map(n=>{
 const o=new T.Bone();o.name=n.name;
 if(n.translation)o.position.fromArray(n.translation);
 if(n.rotation)o.quaternion.fromArray(n.rotation);
 if(n.scale)o.scale.fromArray(n.scale);
 return o;
});
gltf.nodes.forEach((n,i)=>{for(const c of n.children||[])nodes[i].add(nodes[c]);});
const root=new T.Group();for(const i of gltf.scenes[gltf.scene].nodes)root.add(nodes[i]);
root.updateMatrixWorld(true);
const frames=new Map(nodes.map(b=>[b.name,b.matrixWorld.clone()]));
const joints=nodes.filter(b=>/^(clavicle|shoulder01|upperarm01)\.[LR]$/.test(b.name)).map(object=>({id:object.name,object,rest:object.quaternion.clone(),values:[0,0,0]}));
const assist=createShoulderAssist({frames},joints);
assert(assist);
const find=id=>joints.find(j=>j.id===id);
const position=b=>b.getWorldPosition(new T.Vector3());
const orientation=b=>b.getWorldQuaternion(new T.Quaternion()).normalize();
function pose(side,angles,enabled){
 const j=find('upperarm01.'+side);j.values=angles;
 assert(assist.apply(j,enabled));root.updateMatrixWorld(true);return j.object;
}
function reset(){joints.forEach(j=>j.values=[0,0,0]);assist.applyAll(true);root.updateMatrixWorld(true);}
const equalQ=(a,b)=>assert(a.angleTo(b)<1e-5);
const equalP=(a,b)=>assert(a.distanceTo(b)<1e-6);
const up=new T.Vector3(0,1,0);
for(const side of ['L','R']){
 reset();
 let arm=pose(side,[0,0,0],false),neutral=position(arm),neutralQ=orientation(arm);
 pose(side,[0,0,0],true);equalP(position(arm),neutral);equalQ(orientation(arm),neutralQ);
 // Find an extreme outward-and-upward pose within the editor's limits.
 let extreme=null,highest=-Infinity;
 for(const x of [-45,0,45])for(const y of [-90,-45,0,45,90])for(const z of [-90,-60,-30,0,30,60,90]){
  arm=pose(side,[x,y,z],false);
  const elevation=new T.Vector3(0,1,0).applyQuaternion(orientation(arm)).dot(up);
  if(elevation>highest){highest=elevation;extreme=[x,y,z];}
 }
 assert(highest>.5);
 arm=pose(side,extreme,false);const old=position(arm),oldQ=orientation(arm);
 const opposite=find('upperarm01.'+(side==='L'?'R':'L')).object,oppositeQ=orientation(opposite),oppositeP=position(opposite);
 const elbow=nodes.find(b=>b.name==='lowerarm01.'+side),elbowQ=orientation(elbow),oldElbow=position(elbow);
 pose(side,extreme,true);
 const raised=position(arm),lift=raised.y-old.y;
 assert(lift>.02&&lift<.08, 'Expected a local shoulder elevation at extreme pose');
 equalQ(orientation(arm),oldQ);equalQ(orientation(elbow),elbowQ);
 equalP(position(elbow).sub(oldElbow),raised.clone().sub(old));
 equalP(position(opposite),oppositeP);equalQ(orientation(opposite),oppositeQ);
 pose(side,extreme,true);equalP(position(arm),raised);equalQ(orientation(arm),oldQ);
 // Snapshots must include the whole driven chain so drag trials can undo it.
 assert.equal(assist.affected(find('upperarm01.'+side)).length,3);
 pose(side,extreme,false);equalP(position(arm),old);equalQ(orientation(arm),oldQ);
 // Manual girdle rotations must survive toggling and never accumulate.
 const shoulder=find('shoulder01.'+side);
 shoulder.values=[10,-8,12];assist.apply(shoulder,false);root.updateMatrixWorld(true);
 const manualQ=orientation(arm);
 assist.apply(shoulder,true);root.updateMatrixWorld(true);equalQ(orientation(arm),manualQ);
 assist.apply(shoulder,false);root.updateMatrixWorld(true);equalQ(orientation(arm),manualQ);
 assert.deepEqual(shoulder.values,[10,-8,12]);
 console.log(side,'extreme',extreme,'shoulder lift (mm)',Math.round(lift*1000));
}
reset();
console.log('Shoulder assistance: neutral, extreme, repeat, toggle, opposite arm, manual override, descendant orientation and drag snapshot checks passed.');

// Exercise the actual GLB skinning path used by picking, preview and STL.
// Read the tightly packed accessors in our bundled model directly.
function accessor(i){
 const a=gltf.accessors[i],bv=gltf.bufferViews[a.bufferView];
 const size={SCALAR:1,VEC3:3,VEC4:4,MAT4:16}[a.type];
 const C={5126:Float32Array,5123:Uint16Array,5125:Uint32Array,5121:Uint8Array}[a.componentType];
 assert(!bv.byteStride||bv.byteStride===size*C.BYTES_PER_ELEMENT);
 const offset=bin+(bv.byteOffset||0)+(a.byteOffset||0);
 return new T.BufferAttribute(new C(glb.buffer,glb.byteOffset+offset,a.count*size).slice(),size,a.normalized);
}
const geo=new T.BufferGeometry(),pr=gltf.meshes[0].primitives[0];
for(const [name,key] of [['position','POSITION'],['skinIndex','JOINTS_0'],['skinWeight','WEIGHTS_0']])geo.setAttribute(name,accessor(pr.attributes[key]));
const skin=gltf.skins[0],inv=accessor(skin.inverseBindMatrices);
const inverses=Array.from({length:inv.count},(_,i)=>new T.Matrix4().fromArray(inv.array,i*16));
const mesh=new T.SkinnedMesh(geo);
mesh.bind(new T.Skeleton(skin.joints.map(i=>nodes[i]),inverses),new T.Matrix4());
root.add(mesh);
function vertices(){
 root.updateMatrixWorld(true);
 return Array.from({length:geo.attributes.position.count},(_,i)=>mesh.getVertexPosition(i,new T.Vector3()));
}
const neutral=vertices();
assist.applyAll(false);const originalNeutral=vertices();
neutral.forEach((p,i)=>equalP(p,originalNeutral[i]));
pose('R',[-45,65,-20],false);const original=vertices();
pose('R',[-45,65,-20],true);const assisted=vertices();
let changedShoulder=0,unchangedLegs=0;
for(let i=0;i<assisted.length;i++){
 assert(assisted[i].toArray().every(Number.isFinite));
 const rest=new T.Vector3().fromBufferAttribute(geo.attributes.position,i);
 if(rest.y<0){equalP(assisted[i],original[i]);unchangedLegs++;}
 if(rest.x<-.08&&rest.x>-.3&&rest.y>.45&&original[i].distanceTo(assisted[i])>.001)changedShoulder++;
}
assert(changedShoulder>100&&unchangedLegs>100);
assist.applyAll(false);vertices().forEach((p,i)=>equalP(p,original[i]));
console.log('Baked skin vertices: neutral/toggle reversible,',changedShoulder,'shoulder vertices adjusted,',unchangedLegs,'lower-body vertices unchanged.');
