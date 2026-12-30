// Synthetic Genesis-style bind skeleton with arbitrary bone roll, plus
// disconnected Rigify controls. No proprietary model assets are included.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {GLTFLoader} from '../vendor/three/examples/jsm/loaders/GLTFLoader.js';
import {bindPoseBVH,parseBVH,poseRootRotation,poseRootRecord,referenceHandPose,retargetHandDelta,referenceBranchDelta} from '../poses.js';
import * as T from 'three';
import {detectRigAdapter,adaptedRotation,applyRigTwists} from '../rig-adapter.js';
function fixture(){
 const model=new T.Group(),bones=[];
 function make(name,parent,xyz){
  const b=new T.Bone();b.name=name;parent.add(b);parent.updateWorldMatrix(true,false);
  b.position.copy(parent.worldToLocal(new T.Vector3(...xyz)));
  // Deliberately vary bind axes, independent of anatomy.
  b.quaternion.setFromEuler(new T.Euler(.3+bones.length*.04,-.6,.7));bones.push(b);return b;
 }
 const hip=make('hip',model,[0,1,0]),pelvis=make('pelvis',hip,[0,.98,0]);
 const s1=make('spine1',hip,[0,1.1,0]),s2=make('spine2',s1,[0,1.2,0]),s3=make('spine3',s2,[0,1.35,0]),s4=make('spine4',s3,[0,1.5,0]);
 const n1=make('neck1',s4,[0,1.65,0]),n2=make('neck2',n1,[0,1.7,0]);make('head',n2,[0,1.8,0]);
 for(const [side,sign] of [['l',1],['r',-1]]){
  const b=(name,parent,x,y,z=0)=>make(side+'_'+name,parent,[sign*x,y,z]);
  const collar=b('shoulder',s4,.08,1.53),upper=b('upperarm',collar,.2,1.5),elbow=b('forearm',upper,.5,1.5,.02),hand=b('hand',elbow,.78,1.5,.02);
  b('upperarmtwist1',upper,.22,1.5);b('upperarmtwist2',upper,.36,1.5);
  b('forearmtwist1',elbow,.52,1.5,.02);b('forearmtwist2',elbow,.66,1.5,.02);
  for(const [i,name] of ['thumb','index','mid','ring','pinky'].entries()){
   const z=.08-i*.035;
   let p=hand;
   for(let n=1;n<=3;n++)p=b(name+n,p,.81+n*.04,1.5,z);
  }
  const thigh=b('thigh',pelvis,.12,.97),shin=b('shin',thigh,.12,.53,.025),foot=b('foot',shin,.12,.09,0);
  b('toes',foot,.12,.02,.16);b('thightwist1',thigh,.12,.9);b('thightwist2',thigh,.12,.7);
 }
 // Genuine mesh skin, including unused native slots.
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3));
 g.setAttribute('skinIndex',new T.Uint16BufferAttribute([0,0,0,0,0,0,0,0,0,0,0,0],4));
 g.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0],4));
 const mesh=new T.SkinnedMesh(g);model.add(mesh);model.updateMatrixWorld(true);mesh.bind(new T.Skeleton(bones));
 const control=new T.Bone();control.name='l_upperarm';model.add(control); // not in a skin
 return {model,mesh,bones,control};
}
const f=fixture(),{model,bones,control}=f,adapter=detectRigAdapter(model);
assert.equal(adapter?.id,'genesis9-v1');assert.equal(adapter.byBone.size,51);
assert.equal(adapter.byBone.has(control),false);assert.equal(adapter.twists.length,2);
const joints=bones.map(object=>{const m=adapter.byBone.get(object);return {object,target:object,id:m?.id||object.name,adapterFrame:m?.frame,rest:object.quaternion.clone(),values:[0,0,0]};});
const raw=joints.map(j=>j.object.quaternion.clone());
const originalInverses=f.mesh.skeleton.boneInverses.map(m=>m.toArray());
const joint=id=>joints.find(j=>j.id===id);
const point=id=>joint(id).object.getWorldPosition(new T.Vector3());
const app=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8');
const slice=(a,b)=>app.slice(app.indexOf(a),app.indexOf(b));
globalThis.ProgressEvent=class {};
const data=fs.readFileSync(new URL('../vendor/bundled/MakeHuman.glb',import.meta.url));
const mh=(await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'')).scene;
mh.updateMatrixWorld(true);
let body;mh.traverse(o=>{if(o.isSkinnedMesh)body=o;});
const inverse=body.matrixWorld.clone().invert(),frames=new Map(body.skeleton.bones.map(b=>[b.userData.name||b.name,inverse.clone().multiply(b.matrixWorld)]));
const poses=JSON.parse(gunzipSync(fs.readFileSync(new URL('../vendor/bundled/poses/stock.json.gz',import.meta.url))));
const root=new T.Group();root.add(model);root.updateMatrixWorld(true);
const {apply:applyEditor,applyImportedPose,extraPose,applyExtraPose,resetPose,wholeControl,setWholeRotation}=new Function('T','joints','rigAdapter','adaptedRotation','applyRigTwists','root','model','canonicalPoseFrames','poseRootRotation','poseRootRecord','referenceHandPose','retargetHandDelta','referenceBranchDelta',`
 const rad=T.MathUtils.degToRad,angleLimit=(j,i,v)=>['spine05','spine03','spine01'].includes(j.id)?T.MathUtils.clamp(v,-45,45):j.id.startsWith('upperleg01.')?T.MathUtils.clamp(v,-90,90):j.id.startsWith('wrist.')?T.MathUtils.clamp(v,-90,90):
  j.id.startsWith('lowerarm01.')&&i===1?T.MathUtils.clamp(v,-90,90):
  j.id.startsWith('lowerarm01.')&&i===2?T.MathUtils.clamp(v,-110,45):v;
 let bodyRig=null,shoulderAssist=null,loading=false,extraction=null;
 const canUseStockPoses=()=>true,gripSides=()=>new Set(),keepGrip=()=>false,finishDrag=()=>{},
  align=()=>root.updateMatrixWorld(true),renderSliders=()=>{},msg=()=>{},
  resetJoint=j=>{j.values=[0,0,0];apply(j);},syncJoint=()=>{};
 const wholeControl={whole:true,object:root,values:[0,0,0],initial:[0,0,0]};
 ${slice('function setWholeRotation(', 'function gripSides()')}
 ${slice('function apply(j){','// The upstream joint setters')}
 ${slice('function poseAngles(j,q){',"$('apply-stock-pose').onclick")}
 ${slice('function resetPose(){','// Screen-space inverse kinematics')}
 return {apply,applyImportedPose,extraPose,applyExtraPose,resetPose,wholeControl,setWholeRotation};
`)(T,joints,adapter,adaptedRotation,applyRigTwists,root,model,frames,poseRootRotation,poseRootRecord,referenceHandPose,retargetHandDelta,referenceBranchDelta);
function apply(j,angles){j.values=angles;applyEditor(j);model.updateMatrixWorld(true);}
const neutral=point('wrist.L');
apply(joint('lowerarm01.L'),[0,0,-60]);
assert.ok(point('wrist.L').z>neutral.z+.1,'negative elbow Z bends toward front');
apply(joint('lowerarm01.L'),[0,0,0]);assert.ok(point('wrist.L').distanceTo(neutral)<1e-7);
const ankle=point('foot.L');apply(joint('lowerleg01.L'),[0,0,-45]);
assert.ok(point('foot.L').z<ankle.z-.15,'negative knee Z bends backward');
apply(joint('lowerleg01.L'),[0,0,0]);
const finger=point('finger2-3.L');apply(joint('finger2-1.L'),[0,0,-45]);
assert.ok(point('finger2-3.L').y<finger.y-.02,'finger flexion toward palm');
apply(joint('finger2-1.L'),[0,0,0]);
const t1=joint('l_forearmtwist1'),t2=joint('l_forearmtwist2'),wrist=joint('wrist.L'),before=point('wrist.L');
apply(wrist,[0,60,0]);
assert.ok(Math.abs(t1.object.quaternion.angleTo(t1.rest)-Math.PI/12)<1e-6);
assert.ok(Math.abs(t2.object.quaternion.angleTo(t2.rest)-Math.PI/4)<1e-6);
assert.ok(point('wrist.L').distanceTo(before)<1e-7,'twist branches do not rotate the wrist twice');
apply(t1,[10,0,0]);assert.equal(t1.values[0],10);
apply(wrist,[0,0,0]);apply(t1,[0,0,0]);
assert.ok(joints.every((j,i)=>j.object.quaternion.angleTo(raw[i])<1e-6));
assert.deepEqual(f.mesh.skeleton.boneInverses.map(m=>m.toArray()),originalInverses);
const partial=fixture();partial.bones.find(b=>b.name==='l_forearm').name='missing';assert.equal(detectRigAdapter(partial.model),null);
const invalid=fixture();invalid.model.attach(invalid.bones.find(b=>b.name==='l_forearm'));assert.equal(detectRigAdapter(invalid.model),null);
const double=fixture();double.model.add(fixture().model);assert.equal(detectRigAdapter(double.model),null);
const nested=fixture();const elbow=nested.bones.find(b=>b.name==='l_forearm'),twist=nested.bones.find(b=>b.name==='l_forearmtwist1');
twist.attach(nested.bones.find(b=>b.name==='l_hand'));
assert.ok(elbow.children.includes(twist));assert.equal(detectRigAdapter(nested.model).twists.length,1,'unsafe branch must not double-rotate wrist');
// Reuse a real bundled MakeHuman BVH's canonical controls on the foreign rig.
const pose=bindPoseBVH(poses.find(p=>p.bvh).bvh,frames).pose;
apply(t1,[10,0,0]);applyImportedPose(pose,'shared stock pose',true);model.updateMatrixWorld(true);
assert.equal(t1.values[0],10,'native advanced settings survive a shared pose');
assert.ok(joints.some(j=>j.adapterFrame&&j.values.some(v=>Math.abs(v)>1)));
assert.match(app,/\['biped-v1','genesis9-v1'\]\.includes\(p\.rigAdapter\)/);
// An actual Fly pose rotates the entire skinned figure and its equipment
// without adding that rotation to a constrained anatomical hip angle.
const attachment=new T.Object3D();joint('wrist.L').object.add(attachment);attachment.position.set(.1,.05,0);
for(const id of ['fly01','fly02','gym01']){
 const bvh=poses.find(p=>p.id===id).bvh,record=bindPoseBVH(bvh,frames).pose,expected=parseBVH(bvh).rotations.get('root');
 const {root:ignored,...limbs}=record;
 applyImportedPose(limbs,'limbs only',true);
 const hipAngles=joint('spine05').values.slice();
 const p=point('head'),a=attachment.getWorldPosition(new T.Vector3());
 const vertex=()=>f.mesh.getVertexPosition(1,new T.Vector3()).applyMatrix4(f.mesh.matrixWorld);
 const v=vertex();
 applyImportedPose(record,id,true);
 assert.ok(root.quaternion.angleTo(expected)<1e-6,id+' whole-body rotation');
 assert.ok(wholeControl.values.some(v=>Math.abs(v)>45),'Whole reflects stock orientation');
 assert.deepEqual(joint('spine05').values,hipAngles);
 assert.ok(point('head').distanceTo(p.applyQuaternion(expected))<1e-6);
 assert.ok(attachment.getWorldPosition(new T.Vector3()).distanceTo(a.applyQuaternion(expected))<1e-6);
 assert.ok(vertex().distanceTo(v.applyQuaternion(expected))<1e-6);
 // The same extras payload is used for standalone poses and project saves.
 const saved=JSON.parse(JSON.stringify(extraPose()));
 assert.ok(poseRootRotation(saved,frames).angleTo(expected)<1e-6);
 applyExtraPose();assert.deepEqual(extraPose(),{});
 applyExtraPose(saved);assert.ok(root.quaternion.angleTo(expected)<1e-6);
 applyImportedPose({pose:Object.fromEntries(joints.map(j=>[j.id,j.values])),extras:saved},'saved pose');
 assert.ok(root.quaternion.angleTo(expected)<1e-6);
}
// HM08 spine05 is a sibling of the two pelvis branches. Genesis hip is
// their common ancestor. Fight04 exposes the resulting false leg rotation.
const fightBVH=poses.find(p=>p.id==='fight04').bvh;
const fight=bindPoseBVH(fightBVH,frames).pose,rawFight=parseBVH(fightBVH).rotations;
const qOf=j=>new T.Quaternion().setFromEuler(new T.Euler(...j.values.map(T.MathUtils.degToRad),'XYZ'));
resetPose();
const waist=joint('spine03'),hip=joint('spine05');
const waistRest=waist.object.getWorldQuaternion(new T.Quaternion());
applyImportedPose(fight,'Fight04',true,'fight04');
assert.deepEqual(hip.values,[0,0,0],'HM08 spine05 must not rotate the Genesis common hip');
assert.ok(root.quaternion.angleTo(rawFight.get('root'))<1e-6,'root orientation must be applied exactly once');
const wanted=rawFight.get('root').clone().multiply(rawFight.get('spine05')).multiply(rawFight.get('spine04')).multiply(rawFight.get('spine03')).multiply(waistRest);
assert.ok(waist.object.getWorldQuaternion(new T.Quaternion()).angleTo(wanted)<1e-6,'lower spine branch rotations combine in scene axes');
const feet=['foot.L','foot.R'].map(point),waistQ=waist.object.getWorldQuaternion(new T.Quaternion());
const noSpine={...fight};delete noSpine.spine05;
applyImportedPose(noSpine,'Fight04 without lower spine',true);
assert.ok(feet.every((p,i)=>p.distanceTo(point(['foot.L','foot.R'][i]))<1e-6),'torso-only rotation leaves both legs unchanged');
assert.ok(waist.object.getWorldQuaternion(new T.Quaternion()).angleTo(waistQ)>.3,'torso twist is retained rather than discarded');
applyImportedPose(fight,'Fight04',true);
const withPelvis=['upperleg01.L','upperleg01.R'].map(id=>qOf(joint(id)));
const noRightPelvis={...fight};delete noRightPelvis['pelvis.R'];
applyImportedPose(noRightPelvis,'without right pelvis',true);
assert.ok(qOf(joint('upperleg01.L')).angleTo(withPelvis[0])<1e-7);
assert.ok(qOf(joint('upperleg01.R')).angleTo(withPelvis[1])>.2,'independent pelvis rotation reaches only corresponding thigh');
// Tagged MakeHuman JSON uses the same source branch retargeting. Old
// untagged poses and native Genesis JSON retain literal control angles.
const mhPose=Object.fromEntries(joints.filter(j=>j.adapterFrame).map(j=>[j.id,new T.Euler().setFromQuaternion(new T.Quaternion(...(fight[j.id]||[0,0,0,1])),'XYZ').toArray().slice(0,3).map(T.MathUtils.radToDeg)]));
applyImportedPose({poseSpace:'makehuman',pose:mhPose,extras:fight},'MakeHuman Fight04 JSON');
assert.deepEqual(hip.values,[0,0,0]);
assert.ok(waist.object.getWorldQuaternion(new T.Quaternion()).angleTo(wanted)<1e-6);
apply(hip,[10,20,30]);
const savedFight={poseSpace:'genesis9-v1',pose:Object.fromEntries(joints.map(j=>[j.id,j.values.slice()])),extras:extraPose(),figureRotation:wholeControl.values.slice()};
applyImportedPose(savedFight,'Genesis saved pose');
assert.deepEqual(hip.values,[10,20,30],'manual Genesis hip controls and saved angles remain unchanged');
const savedLegacy={...savedFight};delete savedLegacy.poseSpace;
applyImportedPose(savedLegacy,'legacy saved pose');
assert.deepEqual(hip.values,[10,20,30]);
for(const p of poses){
 const record=bindPoseBVH(p.bvh,frames).pose;
 applyImportedPose(record,p.name,true,p.id);
 assert.deepEqual(hip.values,[0,0,0]);
 assert.ok(root.quaternion.angleTo(parseBVH(p.bvh).rotations.get('root'))<1e-5);
 assert.ok(joints.every(j=>j.values.every(Number.isFinite)));
}
// Gym01 uses substantial upperarm02 twist and different wrist axes. Compare
// the destination palm against independent forward kinematics on the actual
// HM08 skeleton, transporting its forearm direction to the destination arm.
const gym=bindPoseBVH(poses.find(p=>p.id==='gym01').bvh,frames).pose;
const referenceBones=new Map(body.skeleton.bones.map(b=>[b.userData.name||b.name,b]));
const rot=b=>b.getWorldQuaternion(new T.Quaternion());
const restPosition=id=>new T.Vector3().setFromMatrixPosition(frames.get(id));
const restRotation=id=>new T.Quaternion().setFromRotationMatrix(new T.Matrix4().extractRotation(frames.get(id)));
for(const [id,b] of referenceBones)if(id!=='root'&&gym[id])b.quaternion.multiply(new T.Quaternion(...gym[id]));
mh.updateMatrixWorld(true);
applyImportedPose(gym,'Gym01',true,'gym01');
for(const side of ['L','R']){
 const id=p=>p+'.'+side,refWrist=referenceBones.get(id('wrist')),refElbow=referenceBones.get(id('lowerarm01'));
 const forward=restPosition(id('finger3-1')).sub(restPosition(id('wrist'))).normalize();
 const normal=forward.clone().cross(restPosition(id('finger2-1')).sub(restPosition(id('finger5-1')))).multiplyScalar(side==='L'?-1:1).normalize();
 const referenceBasis=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(normal,forward,normal.clone().cross(forward)));
 const direction=refWrist.getWorldPosition(new T.Vector3()).sub(refElbow.getWorldPosition(new T.Vector3())).normalize().applyQuaternion(root.quaternion);
 const targetDirection=point(id('wrist')).sub(point(id('lowerarm01'))).normalize();
 const desired=new T.Quaternion().setFromUnitVectors(direction,targetDirection).multiply(root.quaternion)
  .multiply(rot(refWrist)).multiply(restRotation(id('wrist')).invert()).multiply(referenceBasis);
 const hand=joint(id('wrist')),actual=rot(hand.object).multiply(hand.adapterFrame);
 assert.ok(actual.angleTo(desired)<.035,'Gym01 palm orientation '+side);
 assert.ok(hand.values.every(x=>Math.abs(x)<=90));
}
const exactGym=joints.map(j=>j.values.slice());
const savedGym={pose:Object.fromEntries(joints.map(j=>[j.id,j.values])),extras:extraPose(),figureRotation:wholeControl.values.slice()};
applyImportedPose(savedGym,'saved Gym01');
assert.deepEqual(joints.map(j=>j.values),exactGym,'saved joint angles must not retarget twice');
applyImportedPose(bindPoseBVH(poses.find(p=>p.id==='tpose').bvh,frames).pose,'T-pose',true,'tpose');
for(const side of ['L','R'])assert.equal(joint('lowerarm01.'+side).values[2],0,'T-pose elbow remains straight');
applyImportedPose(bindPoseBVH(poses.find(p=>p.id==='standing01').bvh,frames).pose,'standing',true);
assert.deepEqual(extraPose(),{});
applyImportedPose(bindPoseBVH(poses.find(p=>p.id==='fly02').bvh,frames).pose,'fly',true);
resetPose();assert.deepEqual(extraPose(),{});assert.ok(root.quaternion.angleTo(new T.Quaternion())<1e-7);
for(const bad of [undefined,null,{}, {root:[0,0,0,0]}, {root:[NaN,0,0,1]}]){
 applyExtraPose(bad);assert.deepEqual(extraPose(),{});
}
const hipAngles=joint('spine05').values.slice();
setWholeRotation([120,-140,95]);
assert.deepEqual(wholeControl.values,[120,-140,95]);
assert.deepEqual(joint('spine05').values,hipAngles);
const wholeSaved=JSON.parse(JSON.stringify({extras:extraPose(),figureRotation:wholeControl.values}));
const beforeWhole=root.quaternion.clone();
applyExtraPose();
applyExtraPose(wholeSaved.extras,wholeSaved.figureRotation);
assert.deepEqual(wholeControl.values,[120,-140,95]);
assert.ok(root.quaternion.angleTo(beforeWhole)<1e-7,'saved Euler representation is preserved');
resetPose();
assert.deepEqual(wholeControl.values,[0,0,0]);
assert.match(app,/poseExtras:canUseStockPoses\(\)\?extraPose\(\):undefined/);
assert.ok(joints.every((j,i)=>j.object.quaternion.angleTo(raw[i])<1e-6));
console.log('Genesis 9 profile: recognition, unrelated rig exclusion, arbitrary bind axes, elbow/knee/finger direction, independent twist, reset, ambiguous/partial fallback, project adapter ID, whole-figure Fly/Gym rotation, Fight04 branch isolation, stock pose and source-tagged JSON mapping, Gym01 palm orientation and saved-pose stability, weighted geometry/attachment following, pose extras round-trip and neutral reset passed.');
