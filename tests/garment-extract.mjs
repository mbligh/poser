import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {clippedTrousers,fitTrousers,referenceAlignment,referenceClearance,cutSegments,fitReferenceTrousers} from '../garment-extract.js';
import {garment} from '../clothing.js';
import {detectRigAdapter} from '../rig-adapter.js';
import {applyGarmentMask,restoreGarmentMask} from '../garment-mask.js';
import {addSkinUV,smoothSkinNormals} from '../appearance.js';
import {smoothBody,detailedGarment} from '../surface-detail.js';
globalThis.ProgressEvent=class {};
globalThis.self=globalThis;
globalThis.Image=class {height=1;set src(v){queueMicrotask(()=>this.onload());}};
globalThis.createImageBitmap=async()=>({width:1,height:1,close(){}});
async function load(path){
 const data=fs.readFileSync(path);
 return (await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'')).scene;
}
assert.throws(()=>clippedTrousers(new T.Group()),/Biped/);
const target=await load('vendor/bundled/MakeHuman.glb');target.updateMatrixWorld(true);
let mesh;target.traverse(o=>{if(o.isSkinnedMesh)mesh=o;});
const pack=fs.readFileSync('vendor/bundled/shapes-v2.bin'),offset=pack.readUInt32LE(0);
const {count,skin,nearest,tights}=JSON.parse(pack.subarray(4,4+offset));
const keys=new Int32Array(pack.buffer,pack.byteOffset+4+offset,count*3),lookup=new Map();
for(const i of skin)lookup.set(keys.subarray(i*3,i*3+3).join(','),i);
const base=Float32Array.from(keys,x=>x/100000),skinIndex=[];let indices=[];
let pos=mesh.geometry.attributes.position;
for(let i=0;i<pos.count;i++){
 const id=lookup.get(new T.Vector3().fromBufferAttribute(pos,i).toArray().map(x=>Math.round(x*100000)).join(','));
 assert.notEqual(id,undefined);skinIndex[id]=i;indices.push(id);
}
// Exercise the actual browser UV-split mesh, including material groups.
const realFetch=globalThis.fetch;
globalThis.fetch=async url=>url==='./vendor/bundled/skins/hm08-uv.json.gz'?new Response(fs.readFileSync('vendor/bundled/skins/hm08-uv.json.gz')):realFetch(url);
indices=await addSkinUV(mesh,indices);globalThis.fetch=realFetch;pos=mesh.geometry.attributes.position;
indices.forEach((id,i)=>skinIndex[id]=i);
const rig={mesh,base,points:base.slice(),skinIndex,nearest,tights,count,indices,original:pos.array.slice(),restIndex:mesh.geometry.index,pivots:mesh.skeleton.bones.map(bone=>({bone,world:bone.getWorldPosition(new T.Vector3())}))};
const bodyIndex=mesh.geometry.index,bodyGroups=mesh.geometry.groups.map(group=>({...group}));
function counts(index){
 const edges=new Map();
 for(let i=0;i<index.count;i+=3)for(let j=0;j<3;j++){
  const a=indices[index.getX(i+j)],b=indices[index.getX(i+(j+1)%3)],k=[a,b].sort((a,b)=>a-b).join(':');
  edges.set(k,(edges.get(k)||0)+1);
 }
 return [...edges.values()].filter(n=>n!==2).length;
}
const baseline=counts(bodyIndex);
const dropped=applyGarmentMask(rig,[{minY:-.67,maxY:.09}]);assert(dropped>0);
assert(mesh.geometry.index.count<bodyIndex.count);
assert(counts(mesh.geometry.index)<=baseline,'body masking must not add boundary/nonmanifold edges');
restoreGarmentMask(rig);assert.equal(mesh.geometry.index,bodyIndex);assert.deepEqual(mesh.geometry.groups,bodyGroups);
console.log('Body mask removed',dropped,'triangles and restored original topology');
// Rebuild a head replacement and trouser mask in both orders without
// altering the head extension or losing the original body topology.
const app=fs.readFileSync('app.js','utf8'),accessories=[];
const refresh=new Function('T','bodyRig','accessories','smoothSkinNormals','applyGarmentMask','restoreGarmentMask',`
 const shoulderSurface=null,msg=message=>{throw Error(message);};
 ${app.slice(app.indexOf('function refreshBodyMasks(){'),app.indexOf('function headFitCorrection('))}
 return refreshBodyMasks;
`)(T,rig,accessories,smoothSkinNormals,applyGarmentMask,restoreGarmentMask);
const maskItem={source:{bodyMask:{minY:-.67,maxY:.09}}},headItem={replacement:'Head',neckExtension:90};
accessories.push(maskItem);refresh();assert(rig.garmentMask);
accessories.push(headItem);refresh();assert(rig.headMask&&rig.garmentMask);
const headIndex=rig.garmentMask.index,headCount=mesh.geometry.attributes.position.count;
accessories.shift();refresh();assert.equal(rig.garmentMask,null);assert.equal(mesh.geometry.index,headIndex);
assert.equal(mesh.geometry.attributes.position.count,headCount);
accessories.push(maskItem);refresh();assert(rig.garmentMask);
accessories.shift();refresh();assert.equal(rig.headMask,null);assert(rig.garmentMask);
accessories.pop();refresh();assert.equal(mesh.geometry.index,bodyIndex);
pos=mesh.geometry.attributes.position;
assert.equal(pos.count,rig.original.length/3);
console.log('Head and garment masks compose and restore independently');

if(!process.argv[2]){console.log('Unknown rig rejected. Pass a Biped GLB to test actual extraction.');process.exit(0);}
const source=await load(process.argv[2]);
// The optional real decoded RGBA normal map avoids a browser canvas in Node.
// With no supplied map use a patterned synthetic map to test UV integration.
const textures=new Set();
source.traverse(o=>{
 if(!o.isMesh)return;
 for(const m of [o.material].flat())if(m?.normalMap&&!textures.has(m.normalMap)){
  textures.add(m.normalMap);
  const real=process.env.SOURCE_NORMAL_RGBA&&m.name==='f013_body';
  const w=real?1024:64,h=w;
  const pixels=real?fs.readFileSync(process.env.SOURCE_NORMAL_RGBA):new Uint8Array(w*h*4);
  if(!real)for(let i=0;i<w*h;i++)pixels.set([128+Math.round(75*Math.sin(i%w*Math.PI/5)),128,235,255],i*4);
  m.normalMap.image={width:w,height:h,data:pixels};
 }
});
const extracted=clippedTrousers(source);
const native=clippedTrousers(source,{relief:0});
if(textures.size){
 assert(extracted.hasRelief&&extracted.triangles.length>native.triangles.length);
 const peak=extracted.heights.reduce((m,v)=>Math.max(m,Math.abs(v)),0);
 assert(peak>1e-5,'UV normal integration must produce nonzero geometric heights');
 console.log('Normal relief peak before amplification (source units)',peak,'triangles',extracted.triangles.length);
}
const {vertices,triangles}=extracted;
assert(vertices.length>100&&triangles.length>100);
assert(vertices.every(p=>p.y>=extracted.bottom-1e-6&&p.y<=extracted.top+1e-6));
const fitted=fitTrousers(extracted,rig),copy=JSON.parse(JSON.stringify(fitted));
const clothes=garment(rig,copy);clothes.userData.fit(.001,.012);
const g=clothes.geometry,geometry=g.attributes.position,outer=clothes.userData.detailSurface.n;
assert.equal(outer,vertices.length);assert(geometry.count===2*outer);
assert(geometry.array.every(Number.isFinite));
const edgeCounts=new Map();
for(let i=0;i<g.index.count;i+=3)for(let j=0;j<3;j++){
 const a=g.index.getX(i+j),b=g.index.getX(i+(j+1)%3),k=[a,b].sort((a,b)=>a-b).join(':');
 edgeCounts.set(k,(edgeCounts.get(k)||0)+1);
}
console.log('geometry',vertices.length,triangles.length,'lined',g.index.count/3,'nonmanifold edges',[...edgeCounts.values()].filter(n=>n!==2).length,'bounds',g.boundingBox.min.toArray(),g.boundingBox.max.toArray());
assert([...edgeCounts.values()].every(n=>n===2),'lining should be manifold by edge incidence');
const actualDropped=applyGarmentMask(rig,[fitted.bodyMask]);assert(actualDropped>0);
const masked=Array.from(mesh.geometry.index.array);
assert(counts(mesh.geometry.index)<=baseline);
const smooth=smoothBody(mesh,rig.original,1,true);assert(smooth.index===null&&smooth.attributes.position.count>0);smooth.dispose();
restoreGarmentMask(rig);assert.equal(mesh.geometry.index,bodyIndex);
assert(fitted.preserveDetail,'baked relief must bypass smoothing');
const rim=vertices.map((p,i)=>({p,i})).filter(({p})=>Math.abs(p.y-extracted.top)<1e-6);
const bodyFaces=[];for(let i=0;i<bodyIndex.count;i+=3){
 const a=bodyIndex.getX(i),b=bodyIndex.getX(i+1),c=bodyIndex.getX(i+2);
 const points=[a,b,c].map(j=>new T.Vector3().fromArray(rig.original,j*3));
 if(points.every(p=>Math.abs(p.x)<.34))bodyFaces.push(new T.Triangle(...points));
}
const closest=new T.Vector3(),rimDistances=rim.map(({i})=>{
 const p=new T.Vector3().fromBufferAttribute(geometry,i);
 return Math.sqrt(bodyFaces.reduce((min,t)=>Math.min(min,t.closestPointToPoint(p,closest).distanceToSquared(p)),Infinity));
});
const rimMax=Math.max(...rimDistances);
console.log('Waist edge surface gap max (mm):',rimMax*1000);
assert(rimMax<.013,'The waistband must hug the body within 13 mm of the surface');

// Regression: the high-waist, zero-relief extraction should not inherit
// the source character's broad seat shape. Compare an intentionally loose
// seat to the default fit, without changing the source folds or waist cut.
const seatSource=clippedTrousers(source,{waist:105,hem:-4,relief:0});
const loose=fitTrousers(seatSource,rig,{waistAllowance:2,seatAllowance:60});
const snug=fitTrousers(seatSource,rig,{waistAllowance:2,seatAllowance:10});
const objPositions=record=>record.obj.split('\n').filter(l=>l.startsWith('v ')).map(l=>new T.Vector3(...l.slice(2).split(' ').map(x=>Number(x)/10)));
const loosePos=objPositions(loose),snugPos=objPositions(snug);
const hipY=rig.pivots.find(p=>(p.bone.userData.name||p.bone.name)==='upperleg01.L').world.y;
const waistIds=seatSource.vertices.map((p,i)=>Math.abs(p.y-seatSource.top)<1e-6?i:-1).filter(i=>i>=0);
assert(waistIds.every(i=>loosePos[i].equals(snugPos[i])),'seat allowance must not move waistband vertices');
assert(loosePos.every((p,i)=>p.y>=hipY-.25-1e-6||p.equals(snugPos[i])),'seat fitting must not move lower legs');
const rear=points=>Math.min(...points.filter(p=>p.y>hipY-.15&&p.y<hipY+.03).map(p=>p.z));
const reduction=rear(snugPos)-rear(loosePos);
console.log('Seat posterior silhouette reduction (mm):',reduction*1000);
if(/Sports_Female_02/i.test(process.argv[2]))assert(reduction>.008,'Sports Female seat projection should shrink by at least 8 mm');
assert.throws(()=>fitTrousers(seatSource,rig,{seatAllowance:0}),/Seat allowance/);
// New source-context workflow. Its reference shape is not baked into
// the reusable garment: morphing back to the reference restores the offsets.
rig.values=[50,50,50,50,0,0,0];rig.detailValues={};
const alignment=referenceAlignment(source,rig);
assert(alignment.positions.every(p=>p.toArray().every(Number.isFinite)));
const cutLines=cutSegments(seatSource);
assert(cutLines.length>20&&cutLines.length%6===0);
for(let i=1;i<cutLines.length;i+=3)assert([seatSource.top,seatSource.bottom].some(y=>Math.abs(cutLines[i]-y)<seatSource.span*1e-5));
const flags=referenceClearance(seatSource,alignment,2);
assert(flags.length===rig.indices.length);
const ref=fitReferenceTrousers(seatSource,rig,alignment,{minimum:2});
assert(ref.source.referenceShape.values.length===7&&ref.source.preserveDetail);
const refMesh=garment(rig,ref.source);
refMesh.userData.fit(.001,.002);
assert(refMesh.geometry.attributes.position.array.every(Number.isFinite));
assert.equal(refMesh.userData.detailSurface.n,seatSource.vertices.length);
const exact=ref.source.obj.split('\n').filter(l=>l.startsWith('v ')).map(l=>new T.Vector3(...l.slice(2).split(' ').map(x=>Number(x)/10)));
function mappedSource(record,aligned,points){
 const records=record.source.mapping.split('\n').slice(2).map(l=>l.split(' ').map(Number));
 return records.map((m,i)=>{
  const ids=m.slice(0,3),weights=m.slice(3,6),indices=ids.map(id=>rig.skinIndex[id]),sourceAnchor=new T.Vector3(),refAnchor=new T.Vector3();
  indices.forEach((v,j)=>{sourceAnchor.addScaledVector(aligned.positions[v],weights[j]);refAnchor.addScaledVector(new T.Vector3().fromArray(rig.points,ids[j]*3),weights[j]);});
  return sourceAnchor.add(aligned.offset(indices,weights,points[i].clone().sub(refAnchor)));
 });
}
const errors=mappedSource(ref,alignment,exact).map((p,i)=>p.distanceTo(seatSource.vertices[i]));
// The mapped shoulder/elbow/wrist, hip/knee/ankle transforms must agree
// with the source landmarks, including their depth and lateral stance.
const sourceBones=new Map([...detectRigAdapter(source).byBone].map(([b,j])=>[j.id,b]));
const point=id=>rig.pivots.find(p=>(p.bone.userData.name||p.bone.name)===id).world;
for(const side of ['L','R'])for(const [a,b] of [['upperarm01','lowerarm01'],['lowerarm01','wrist'],['upperleg01','lowerleg01'],['lowerleg01','foot']]){
 const id=a+'.'+side,end=b+'.'+side,t=alignment.transforms.get(id);
 for(const joint of [id,end]){
  const mapped=point(joint).clone().applyMatrix3(t.linear).add(t.translation);
  assert(mapped.distanceTo(sourceBones.get(joint).getWorldPosition(new T.Vector3()))<1e-6,'3D segment landmark '+joint);
 }
}
for(const id of ['spine01','neck01']){
 const mapped=alignment.torso(point(id)).point,dest=sourceBones.get(id).getWorldPosition(new T.Vector3());
 assert(Math.abs(mapped.x-dest.x)<1e-6&&Math.abs(mapped.y-dest.y)<1e-6,'Torso height and lateral landmark '+id);
 assert(Math.abs(mapped.z-dest.z)<.10*alignment.scale,'Bounded sagittal registration '+id);
}

if(/Sports_Female_02/i.test(process.argv[2])){
 assert(alignment.registration.length>=10,'Source torso registration must locate usable sagittal sections');
 const uncorrected=referenceAlignment(source,rig,{correctTorso:false});
 const shifts=alignment.positions.map((p,i)=>p.clone().sub(uncorrected.positions[i]));
 assert(shifts.every(d=>Math.abs(d.x)<1e-7&&Math.abs(d.y)<1e-7),'Registration translates in depth only');
 assert(shifts.some(d=>d.z<-.045*alignment.scale),'Correction must reach the protruding chest/abdomen');
 const middle=alignment.registration.filter(s=>s.t>.3&&s.t<.65);
 assert(middle.every(s=>s.delta<-.035*alignment.scale),'The source thorax lies farther back relative to its pivots');
 console.log('Torso registration samples (mm)',alignment.registration.map(s=>Math.round(s.delta*1000)).join(', '));
}
console.log('Reference workflow: cut line segments',cutLines.length/6,'clearance flags',flags.filter(Boolean).length,'adjusted garment vertices',ref.corrected,'mean roundtrip error (source units)',errors.reduce((a,b)=>a+b,0)/errors.length);
assert(errors.filter(e=>e<.005*alignment.scale).length>exact.length*.5,'most outer sculpt should round trip without changing the source');
assert(alignment.torso(point('head')).point.distanceTo(alignment.headAnchor)<1e-6);
for(const side of ['L','R']){
 const t=alignment.transforms.get('foot.'+side),p=point('foot.'+side);
 assert(p.clone().applyMatrix3(t.linear).add(t.translation).distanceTo(sourceBones.get('foot.'+side).getWorldPosition(new T.Vector3()))<1e-6);
 assert(Math.abs(new T.Vector3(0,1,0).applyMatrix3(t.linear).y-alignment.scale)<1e-6,'Foot sole remains level in standing alignment');
}
// Refit a changed sagittal body profile, without changing the source rig.
rig.points=Float32Array.from(base,(v,i)=>i%3===2?v+.035*T.MathUtils.smoothstep(base[i-1],.02,.15)*(1-T.MathUtils.smoothstep(base[i-1],.38,.50)):v);
const unchanged=referenceAlignment(source,rig);
assert.deepEqual(unchanged.registration,alignment.registration);
const refitted=referenceAlignment(source,rig,{refit:true});
assert(refitted.registration.some((s,i)=>Math.abs(s.delta-alignment.registration[i]?.delta)>.008*alignment.scale),'Refit must account for the current morphed torso');
const restoredFit=referenceAlignment(source,rig,{fitSamples:refitted.registration});
assert.deepEqual(restoredFit.registration,refitted.registration);
assert(restoredFit.positions.every((p,i)=>p.distanceTo(refitted.positions[i])<1e-8));
rig.points=base.slice();
const originalSource=new Map([...sourceBones].map(([id,b])=>[id,b.getWorldPosition(new T.Vector3())]));
const posed=referenceAlignment(source,rig,{pose:{'upperleg01.L':[4,0,0],'lowerleg01.L':[-3,0,0]}});
const displacement=id=>posed.referencePositions.get(id).distanceTo(alignment.referencePositions.get(id));
assert(displacement('upperleg01.L')<1e-8);
assert(displacement('lowerleg01.L')>.01&&displacement('foot.L')>.01,'Child joints must follow hip corrections');
assert(displacement('foot.R')<1e-8&&displacement('wrist.L')<1e-8,'Other limbs remain unchanged');
for(const [id,b] of sourceBones)assert(b.getWorldPosition(new T.Vector3()).distanceTo(originalSource.get(id))<1e-8);
assert(posed.positions.some((p,i)=>p.distanceTo(alignment.positions[i])>.01));
const posedRef=fitReferenceTrousers(seatSource,rig,posed,{minimum:2});
const posedErrors=mappedSource(posedRef,posed,objPositions(posedRef.source)).map((p,i)=>p.distanceTo(seatSource.vertices[i]));
assert(posedErrors.filter(e=>e<.005*posed.scale).length>seatSource.vertices.length*.5,'Manual correction must round-trip garment offsets');
// Calibrate the thigh and calf independent of joint rotations. The sampled
// offsets are computed against the actual posed proxy and are not cumulative.
const legFitted=referenceAlignment(source,rig,{legSource:seatSource,refitLegs:true});
const legCal=legFitted.legRegistration;
for(const side of ['L','R'])for(const part of ['thigh','calf']){
 assert(legCal[side][part].length>=4,'Auto profile samples: '+side+' '+part);
 console.log('Leg correction '+side+' '+part+' (mm)',legCal[side][part].map(s=>Math.round(s.delta*1000)).join(', '));
}
const savedLegFit=referenceAlignment(source,rig,{legSamples:legCal});
assert(savedLegFit.positions.every((p,i)=>p.distanceTo(legFitted.positions[i])<1e-8),'Saved correction must restore exactly');
const recalibrated=referenceAlignment(source,rig,{legSource:seatSource,refitLegs:true,legSamples:legCal});
assert.deepEqual(recalibrated.legRegistration,legCal,'Repeated refit is not cumulative');
for(const [id,p] of alignment.referencePositions)assert(p.equals(legFitted.referencePositions.get(id)));
const disableFit=referenceAlignment(source,rig,{legSamples:legCal,correctLegs:false});
assert(disableFit.positions.every((p,i)=>p.equals(alignment.positions[i])));
const profile={L:{thigh:{offset:-20,depth:85},calf:{offset:20,depth:90}}};
const manual=referenceAlignment(source,rig,{legProfile:profile});
const leftHip=alignment.referencePositions.get('upperleg01.L'),leftKnee=alignment.referencePositions.get('lowerleg01.L');
const thighCenter=leftHip.clone().lerp(leftKnee,.5);
const middleThigh=alignment.positions.map((p,i)=>p.distanceTo(thighCenter)<.1*alignment.scale?i:-1).filter(i=>i>=0);
assert(middleThigh.some(i=>manual.positions[i].z<alignment.positions[i].z-.009*alignment.scale));
const rightHip=alignment.referencePositions.get('upperleg01.R'),rightKnee=alignment.referencePositions.get('lowerleg01.R');
const rightThighCenter=rightHip.clone().lerp(rightKnee,.5);
const rightThigh=alignment.positions.map((p,i)=>p.distanceTo(rightThighCenter)<.065*alignment.scale?i:-1).filter(i=>i>=0);
assert(rightThigh.length>0&&rightThigh.every(i=>manual.positions[i].distanceTo(alignment.positions[i])<.002*alignment.scale),'Unedited leg stays fixed');
for(const [id,p] of alignment.referencePositions)assert(p.equals(manual.referencePositions.get(id)));
const fittedFlags=referenceClearance(seatSource,legFitted,2).filter(Boolean).length;
console.log('Reference clearance before/after automatic leg fit',flags.filter(Boolean).length,fittedFlags);
if(/Sports_Female_02/i.test(process.argv[2]))assert(fittedFlags<flags.filter(Boolean).length,'Automatic leg profile must improve clearance on the actual source');
const profiledPose=referenceAlignment(source,rig,{pose:{'upperleg01.L':[4,0,0]},legSource:seatSource,refitLegs:true,legProfile:profile});
const profiledGarment=fitReferenceTrousers(seatSource,rig,profiledPose,{minimum:2});
const profileErrors=mappedSource(profiledGarment,profiledPose,objPositions(profiledGarment.source)).map((p,i)=>p.distanceTo(seatSource.vertices[i]));
assert(profileErrors.filter(e=>e<.005*profiledPose.scale).length>seatSource.vertices.length*.5,'Profile/pose corrections must round-trip offsets');
// A translated knee should refit both thigh and calf, not translate the
// entire downstream chain as a rotation would.
const kneeOffsets={'lowerleg01.L':[18,7,-24]};
const shifted=referenceAlignment(source,rig,{jointOffsets:kneeOffsets});
const kneeDelta=new T.Vector3(18,7,-24).multiplyScalar(.001*alignment.scale);
assert(shifted.referencePositions.get('lowerleg01.L').distanceTo(leftKnee.clone().add(kneeDelta))<1e-8);
for(const [id,p] of alignment.referencePositions)if(id!=='lowerleg01.L')assert(p.equals(shifted.referencePositions.get(id)),id+' must remain fixed');
assert(middleThigh.some(i=>shifted.positions[i].distanceTo(alignment.positions[i])>.005*alignment.scale));
const calfCenter=leftKnee.clone().lerp(alignment.referencePositions.get('foot.L'),.5);
assert(alignment.positions.some((p,i)=>p.distanceTo(calfCenter)<.07*alignment.scale&&shifted.positions[i].distanceTo(p)>.005*alignment.scale),'Calf must follow shifted knee');
assert(rightThigh.every(i=>shifted.positions[i].distanceTo(alignment.positions[i])<.002*alignment.scale));
for(const [id,b] of sourceBones)assert(b.getWorldPosition(new T.Vector3()).distanceTo(originalSource.get(id))<1e-8);
const shiftedPoseOptions={pose:{'upperleg01.L':[4,0,0]},jointOffsets:kneeOffsets,legProfile:profile,refitLegs:true,legSource:seatSource};
const shiftedPose=referenceAlignment(source,rig,shiftedPoseOptions);
const rotatedOnly=referenceAlignment(source,rig,{pose:shiftedPoseOptions.pose});
assert(shiftedPose.referencePositions.get('lowerleg01.L').distanceTo(rotatedOnly.referencePositions.get('lowerleg01.L').clone().add(kneeDelta))<1e-8);
assert(shiftedPose.referencePositions.get('foot.L').equals(rotatedOnly.referencePositions.get('foot.L')));
const shiftedRef=fitReferenceTrousers(seatSource,rig,shiftedPose,{minimum:2});
const shiftedErrors=mappedSource(shiftedRef,shiftedPose,objPositions(shiftedRef.source)).map((p,i)=>p.distanceTo(seatSource.vertices[i]));
assert(shiftedErrors.filter(e=>e<.005*shiftedPose.scale).length>seatSource.vertices.length*.5,'Joint translation included in inverse garment offsets');
const restoredShift=referenceAlignment(source,rig,{...shiftedPoseOptions,refitLegs:false,legSamples:shiftedPose.legRegistration});
assert(restoredShift.positions.every((p,i)=>p.distanceTo(shiftedPose.positions[i])<1e-8));
console.log('Independent joint offsets: adjacent segments, fixed neighbors, unchanged source, profile refit and extraction round-trip passed');
const reset=referenceAlignment(source,rig,{pose:{}});
assert(reset.positions.every((p,i)=>p.distanceTo(alignment.positions[i])<1e-8));
console.log('Refit calibration, saved samples, independent hierarchical pose, and posed garment offsets passed');
const refBefore=refMesh.geometry.attributes.position.array.slice();
rig.points=Float32Array.from(base,(v,i)=>i%3===0?v*.9:v);
const narrower=referenceAlignment(source,rig);
assert(narrower.positions.some((p,i)=>p.distanceTo(alignment.positions[i])>.005));
assert.deepEqual(narrower.registration,alignment.registration,'Reference morphs must not change skeletal registration');
const narrowRef=fitReferenceTrousers(seatSource,rig,narrower,{minimum:2});
const narrowMesh=garment(rig,narrowRef.source);
narrowMesh.userData.fit(0,.002);
const reconstructed=mappedSource(narrowRef,narrower,Array.from({length:seatSource.vertices.length},(_,i)=>new T.Vector3().fromBufferAttribute(narrowMesh.geometry.attributes.position,i)));
const reconstructionErrors=reconstructed.map((p,i)=>p.distanceTo(seatSource.vertices[i]));
assert(reconstructionErrors.filter(e=>e<.005*narrower.scale).length>seatSource.vertices.length*.5,'same morphed reference reconstructs the source outer surface');
narrowMesh.geometry.dispose();
refMesh.userData.fit(.001,.002);assert.notDeepEqual(refMesh.geometry.attributes.position.array,refBefore);
rig.points=base.slice();refMesh.geometry.dispose();
const initial=geometry.array.slice();
rig.points=Float32Array.from(base,(x,i)=>i%3===0?x*1.15:x);
clothes.userData.fit(.001,.012);assert.notDeepEqual(geometry.array,initial);
rig.points=base.slice();clothes.userData.fit(.001,.012);
assert.deepEqual(geometry.array,initial);
mesh.add(clothes);target.updateMatrixWorld(true);
const bone=mesh.skeleton.bones.find(b=>(b.userData.name||b.name)==='upperleg01.L');
bone.rotateZ(.4);target.updateMatrixWorld(true);
assert(Array.from({length:outer},(_,i)=>clothes.getVertexPosition(i,new T.Vector3())).some((p,i)=>p.distanceTo(new T.Vector3().fromArray(initial,i*3))>.03));
if(process.env.DUMP_GARMENT){
 fs.writeFileSync(process.env.DUMP_GARMENT,JSON.stringify({body:{p:Array.from(pos.array),index:Array.from(rig.restIndex.array),masked},clothes:{p:Array.from(initial),index:Array.from(g.index.array)},mask:fitted.bodyMask}));
}
console.log('Actual Biped garment: clipping, welded surface, portable mapping, liner, body morph and skeletal deformation passed');
