// Run after ./setup: node tests/shoulder-assist.mjs
// Use the bundled production skeleton and skin, not a toy armature.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
import * as T from '../vendor/three/build/three.module.js';
import {createShoulderAssist,createShoulderSurface} from '../shoulder-assist.js';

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
geo.setIndex(accessor(pr.indices));
for(const [name,key] of [['position','POSITION'],['skinIndex','JOINTS_0'],['skinWeight','WEIGHTS_0']])geo.setAttribute(name,accessor(pr.attributes[key]));
geo.computeVertexNormals();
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

// Reproduce the reported Wave preset with neutral (50%) and 100% masculine macro
// target weights. Use the exact bundled skin topology and shape-pack pivots.
const restPositions=geo.attributes.position.array.slice(),restNodeQuats=gltf.nodes.map(n=>new T.Quaternion().fromArray(n.rotation||[0,0,0,1]));
const restNodePositions=nodes.map(n=>n.position.clone());
const shape=fs.readFileSync(new URL('../vendor/bundled/shapes-v2.bin',import.meta.url));
const header=shape.readUInt32LE(0),meta=JSON.parse(shape.subarray(4,4+header).toString());
const keyStart=4+header,keyBytes=meta.count*12,len=(meta.count+meta.bones.length)*3;
const keys=new Int32Array(shape.buffer,shape.byteOffset+keyStart,meta.count*3);
const target=name=>new Int16Array(shape.buffer,shape.byteOffset+keyStart+keyBytes+meta.targets.indexOf(name)*len*2,len);
const male=target('maleyoung');
const developed=Int32Array.from(male);
const bulk=gunzipSync(fs.readFileSync(new URL('../vendor/bundled/muscle-bulk-v1.bin',import.meta.url)));
const muscle=new Int16Array(bulk.buffer,bulk.byteOffset,bulk.length/2);
for(let i=0;i<muscle.length;i+=4)for(let k=0;k<3;k++)developed[3*muscle[i]+k]+=muscle[i+1+k];
const pack=gunzipSync(fs.readFileSync(new URL('../vendor/bundled/muscle-layer-v1.bin',import.meta.url)));
const rows=new Int16Array(pack.buffer,pack.byteOffset,pack.length/2);
for(let i=0;i<rows.length;i+=13){
 for(let k=0;k<3;k++)developed[3*rows[i]+k]+=Math.round(.8*rows[i+7+k]);
}
const lookup=new Map(meta.skin.map(i=>[keys.subarray(i*3,i*3+3).join(','),i]));
const key=i=>Array.from(restPositions.subarray(i*3,i*3+3),v=>Math.round(v*100000)).join(',');

// Measure the actual upper silhouette from intersected triangle edges,
// independent of the corrective module's internal sampling/algorithm.
function silhouette(points,rest,pivot,x){
 const width=Math.abs(pivot.x),posX=-x*width;let high=-Infinity;
 const eligible=i=>-rest[3*i]/width>.18&&-rest[3*i]/width<1.7&&(rest[3*i+1]-pivot.y)/width>-.6&&(rest[3*i+1]-pivot.y)/width<.85;
 const idx=geo.index.array;
 for(let i=0;i<idx.length;i+=3){
  const ids=[idx[i],idx[i+1],idx[i+2]];if(!ids.every(eligible))continue;
  for(let j=0;j<3;j++){
   const a=points[ids[j]],b=points[ids[(j+1)%3]],f=(posX-a.x)/(b.x-a.x);
   if(f>=0&&f<=1)high=Math.max(high,T.MathUtils.lerp(a.y,b.y,f));
  }
 }
 return high;
}
function dent(points,rest,pivot,medial,lateral){
 return Math.max(...Array.from({length:35},(_,i)=>{
  const x=.57+i*.40/34,t=(x-.48)/(1.12-.48);
  return T.MathUtils.lerp(medial,lateral,t)-silhouette(points,rest,pivot,x);
 }));
}
for(const [masculine,delta] of [[0,male],[1,male],[1,developed]]){
 nodes.forEach((n,i)=>{n.position.copy(restNodePositions[i]);n.quaternion.copy(restNodeQuats[i]);});
 joints.forEach(j=>j.values=[0,0,0]);root.updateMatrixWorld(true);
 const shifts=new Map(nodes.map(b=>{
  const i=meta.bones.indexOf(b.name);
  return [b,i<0?new T.Vector3():new T.Vector3().fromArray(delta,(meta.count+i)*3).multiplyScalar(.00001*masculine)];
 }));
 // Capture all parent matrices before changing any pivot.
 const parents=nodes.map(b=>b.parent?new T.Matrix3().setFromMatrix4(b.parent.matrixWorld.clone().invert()):new T.Matrix3());
 nodes.forEach((b,i)=>{
  const shift=shifts.get(b).clone();
  if(shifts.has(b.parent))shift.sub(shifts.get(b.parent));
  b.position.add(shift.applyMatrix3(parents[i]));
 });
 for(let i=0;i<geo.attributes.position.count;i++){
  const id=lookup.get(key(i));assert.notEqual(id,undefined);
  geo.attributes.position.setXYZ(i,...Array.from(restPositions.subarray(3*i,3*i+3),(v,k)=>v+masculine*delta[id*3+k]*.00001));
 }
 geo.computeVertexNormals();const rest=geo.attributes.position.array.slice();
 root.updateMatrixWorld(true);mesh.skeleton.calculateInverses();
 const shapeFrames=new Map(nodes.map(b=>[b.name,b.matrixWorld.clone()]));
 const localRig={mesh,frames:shapeFrames},girdle=createShoulderAssist(localRig,joints),surface=createShoulderSurface(localRig);
 const base=vertices();surface.update([mesh],true);vertices().forEach((p,i)=>equalP(p,base[i]));
 find('upperarm01.R').values=[-5,65,-55];find('upperarm01.L').values=[-30,35,0];girdle.applyAll(true);
 for(const [name,z] of [['lowerarm01.R',-25],['lowerarm01.L',40]])nodes.find(b=>b.name===name).quaternion.multiply(new T.Quaternion().setFromEuler(new T.Euler(0,0,T.MathUtils.degToRad(z))));
 root.updateMatrixWorld(true);
 const before=vertices(),pivot=new T.Vector3().setFromMatrixPosition(shapeFrames.get('upperarm01.R'));
 const medial=silhouette(before,rest,pivot,.48),lateral=silhouette(before,rest,pivot,1.12);
 const oldDent=dent(before,rest,pivot,medial,lateral);
 surface.update([mesh],true);assert.deepEqual(surface.reference(mesh).array,rest);const after=vertices(),newDent=dent(after,rest,pivot,medial,lateral);
 console.log('Wave masculine',(50+masculine*50)+'%'+(delta===developed?' muscular':'')+' dent (model mm)',(oldDent*1000).toFixed(1),'→',(newDent*1000).toFixed(1));
 assert(oldDent>.005&&newDent<oldDent*.6,'Actual Wave shoulder contour must improve by at least 40%');
 for(let i=0;i<after.length;i++){
  assert(after[i].toArray().every(Number.isFinite));
  // The opposite shoulder, hands, head, and lower torso must not move.
  if(rest[3*i]>=0||rest[3*i+1]<.35||rest[3*i+1]>.72||rest[3*i]<-.30)equalP(after[i],before[i]);
 }
 surface.update([mesh],true);vertices().forEach((p,i)=>equalP(p,after[i]));
 localRig.elasticity=100;
 surface.update([mesh],true);
 const elastic=vertices(),elasticDent=dent(elastic,rest,pivot,medial,lateral);
 const neighbors=Array.from({length:elastic.length},()=>new Set());
 geo.index.array.forEach((a,k)=>{
  const b=geo.index.array[k%3===2?k-2:k+1];
  neighbors[a].add(b);neighbors[b].add(a);
 });
 function roughness(points){
  const motion=points.map((p,i)=>p.clone().sub(new T.Vector3().fromArray(rest,3*i)));
  let sum=0;
  for(const [i,row] of neighbors.entries()){
   if(rest[3*i]>-.10||rest[3*i]<-.24||Math.abs(rest[3*i+1]-pivot.y)>.075||!row.size)continue;
   const mean=new T.Vector3();
   for(const j of row)mean.add(motion[j]);
   sum+=motion[i].distanceToSquared(mean.divideScalar(row.size));
  }
  return Math.sqrt(sum);
 }
 console.log('Wave elastic dent mm',elasticDent*1000,'roughness ratio',roughness(elastic)/roughness(after));
 assert(roughness(elastic)<roughness(after));
 assert(elasticDent<oldDent*.6);
 elastic.forEach((p,i)=>{
  assert(p.distanceTo(after[i])<.00501);
  if(rest[3*i]>=0||rest[3*i+1]<.35)equalP(p,after[i]);
 });
 surface.update([mesh],true);vertices().forEach((p,i)=>equalP(p,elastic[i]));
 localRig.elasticity=0;
 surface.update([mesh],true);vertices().forEach((p,i)=>equalP(p,after[i]));
 // The same correction follows a transformed root, not global vertical.
 root.position.set(.3,-.15,.42);root.rotation.set(.2,-.4,.3);root.scale.setScalar(1.3);root.updateMatrixWorld(true);
 surface.update([mesh],true);vertices().forEach((p,i)=>equalP(p,after[i]));
 root.position.set(0,0,0);root.rotation.set(0,0,0);root.scale.setScalar(1);root.updateMatrixWorld(true);
 surface.update([mesh],false);vertices().forEach((p,i)=>equalP(p,before[i]));
 assert.deepEqual(geo.attributes.position.array,rest);
 // A fitted garment's two walls get the same correction, keeping thickness.
 const src=geo.attributes,ids=Array.from({length:src.position.count},(_,i)=>i).filter(i=>rest[3*i]<-.08&&rest[3*i]>-.24&&rest[3*i+1]>pivot.y-.03&&rest[3*i+1]<pivot.y+.09);
 const shellGeometry=new T.BufferGeometry(),count=ids.length;
 for(const name of ['position','skinIndex','skinWeight','normal']){
  const a=src[name],values=[];
  for(let layer=0;layer<2;layer++)for(const i of ids)for(let k=0;k<a.itemSize;k++)values.push(a.getComponent(i,k)+(name==='position'&&k===2?layer*.003:0));
  shellGeometry.setAttribute(name,new T.BufferAttribute(new a.array.constructor(values),a.itemSize));
 }
 shellGeometry.setIndex([0,count].flatMap(start=>Array.from({length:Math.floor(count/3)*3},(_,i)=>start+i)));
 const garment=new T.SkinnedMesh(shellGeometry);garment.bind(mesh.skeleton,mesh.bindMatrix);garment.userData.detailSurface={n:count};root.add(garment);root.updateMatrixWorld(true);
 const sampleGarment=()=>Array.from({length:2*count},(_,i)=>garment.getVertexPosition(i,new T.Vector3()));
 const garmentBefore=sampleGarment();surface.update([mesh,garment],true);const garmentAfter=sampleGarment();
 assert(garmentAfter.some((p,i)=>p.distanceTo(garmentBefore[i])>.001));
 for(let i=0;i<count;i++)equalP(garmentAfter[i].clone().sub(garmentBefore[i]),garmentAfter[i+count].clone().sub(garmentBefore[i+count]));
 surface.update([mesh,garment],false);sampleGarment().forEach((p,i)=>equalP(p,garmentBefore[i]));root.remove(garment);
}
console.log('Wave shoulder surface: masculine morph, localized geometry, reversible correction, garment shell thickness checks passed.');
