// Canonical HM08 control IDs, independent of the imported GLB's skin and
// joint indices. Biped's longitudinal axis is X, HM08's is Y. The
// right-handed basis below maps *control-local* axes into native bone space.
// The signed flexion axis differs between Biped's fingers and limbs.
import * as T from './vendor/three/build/three.module.js';

const names = new Map([
 ['pelvis','spine05'], ['spine1','spine03'], ['spine2','spine01'],
 ['neck','neck01'], ['head','head']
]);
const parts = {
 clavicle:'clavicle', upperarm:'upperarm01', forearm:'lowerarm01',
 hand:'wrist', thigh:'upperleg01', calf:'lowerleg01', foot:'foot', toe0:'toe'
};
for(const side of ['L','R']){
 for(const [native,id] of Object.entries(parts))names.set(side.toLowerCase()+' '+native,id+'.'+side);
 for(let f=0;f<5;f++)for(let n=0;n<3;n++)
  names.set(side.toLowerCase()+' finger'+f+(n||''),'finger'+(f+1)+'-'+(n+1)+'.'+side);
}

const Z = new T.Vector3(0,0,1), X = new T.Vector3(1,0,0);
// Xc=-Yn, Yc=Xn, Zc=Zn (limbs); Xc=Yn, Yc=Xn, Zc=-Zn
// (trunk, wrist and fingers). Foot controls retain native flexion about Z.
const limbFrame = new T.Quaternion().setFromAxisAngle(Z,-Math.PI/2);
const reversedFrame = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(
 new T.Vector3(0,1,0),X,new T.Vector3(0,0,-1)));
const identity = new T.Quaternion();
function frameFor(id){
 if(id.startsWith('foot.')||id.startsWith('toe.'))return identity.clone();
 return (/^(upperarm01|lowerarm01|upperleg01|lowerleg01|clavicle)\./.test(id)?limbFrame:reversedFrame).clone();
}
function sourceName(bone){return (typeof bone.userData.name==='string'?bone.userData.name:bone.name).replace(/_/g,' ').trim();}
function canonical(bone){
 const match=sourceName(bone).match(/^Bip\d+\s+(.+)$/i);
 return match&&names.get(match[1].toLowerCase());
}

// Require an unambiguous, complete biped body. Preserve arbitrary or partial
// foreign rigs as raw joints, and don't accidentally merge two skeletons.
function detectBiped(model){
 const byId=new Map(), bones=[];
 model.traverse(b=>{if(b.isBone)bones.push(b);});
 const skinBones=new Set();
 model.traverse(m=>{if(m.isSkinnedMesh)for(const b of m.skeleton.bones)skinBones.add(b);});
 for(const b of bones){
  if(!skinBones.has(b))continue;
  const id=canonical(b);if(!id)continue;
  if(byId.has(id))return null;
  byId.set(id,b);
 }
 const core=[...names.values()].filter(id=>!id.startsWith('finger')&&!id.startsWith('toe.'));
 if(!core.every(id=>byId.has(id)))return null;
 const hips=byId.get('spine05'),prefix=sourceName(hips).split(' ')[0].toLowerCase();
 if([...byId.values()].some(b=>sourceName(b).split(' ')[0].toLowerCase()!==prefix))return null;
 // All mapped joints must belong to one hierarchy; a merged GLB with multiple
 // independent bipeds must not look like one person.
 const mapped=new Set(byId.values());
 if(bones.some(b=>!mapped.has(b)&&byId.has(b.name)))return null;
 for(const id of byId.keys()){
  let b=byId.get(id);
  while(b&&b!==hips)b=b.parent;
  if(!b)return null;
 }
 return {id:'biped-v1',label:'Biped',byBone:new Map([...byId].map(([id,b])=>[b,{id,frame:frameFor(id)}]))};
}

// Genesis 9-style names on the actual skinned rig, not the separate
// Rigify control armature. Keep unmapped secondary bones in native space.
const genesisNames=new Map([
 ['hip','spine05'],['spine1','spine03'],['spine3','spine01'],['neck1','neck01'],['head','head']
]);
for(const side of ['L','R']){
 const prefix=side.toLowerCase()+'_';
 for(const [native,id] of Object.entries({shoulder:'clavicle',upperarm:'upperarm01',forearm:'lowerarm01',hand:'wrist',thigh:'upperleg01',shin:'lowerleg01',foot:'foot',toes:'toe'}))
  genesisNames.set(prefix+native,id+'.'+side);
 for(const [f,part] of ['thumb','index','mid','ring','pinky'].entries())for(let n=1;n<=3;n++)
  genesisNames.set(prefix+part+n,'finger'+(f+1)+'-'+n+'.'+side);
}
const nativeName=b=>String(b.userData.name||b.name).toLowerCase().trim();
const under=(bone,parent)=>{for(let b=bone;b;b=b.parent)if(b===parent)return true;return false;};
const unit=v=>v.lengthSq()>1e-12?v.normalize():null;
const perpendicular=(v,axis)=>unit(v.clone().addScaledVector(axis,-v.dot(axis)));
function detectGenesis(model){
 const bones=new Set();
 model.traverse(o=>{if(o.isSkinnedMesh)for(const b of o.skeleton.bones)bones.add(b);});
 const native=new Map(),byId=new Map();
 for(const b of bones){
  const key=nativeName(b);
  if(native.has(key))return null;
  native.set(key,b);
  const id=genesisNames.get(key);if(id)byId.set(id,b);
 }
 const core=[...genesisNames.values()].filter(id=>!id.startsWith('finger')&&!id.startsWith('toe.'));
 if(!core.every(id=>byId.has(id))||!native.has('pelvis')||!native.has('spine2')||!native.has('spine4')||!native.has('neck2'))return null;
 const hips=byId.get('spine05');
 if([...byId.values()].some(b=>!under(b,hips))||!under(native.get('pelvis'),hips))return null;
 // Confirm articulated ancestry, not merely a collection of similar names.
 function chain(ids){return ids.slice(1).every((id,i)=>under(byId.get(id),byId.get(ids[i])));}
 if(!chain(['spine05','spine03','spine01','neck01','head']))return null;
 for(const side of ['L','R']){
  for(const sequence of [['clavicle','upperarm01','lowerarm01','wrist'],['upperleg01','lowerleg01','foot']])
   if(!chain(sequence.map(id=>id+'.'+side)))return null;
  for(let f=1;f<=5;f++){
   const ids=[1,2,3].map(n=>'finger'+f+'-'+n+'.'+side);
   if(ids.some(id=>byId.has(id))&&(!ids.every(id=>byId.has(id))||!chain(['wrist.'+side,...ids])))return null;
  }
 }
 model.updateMatrixWorld(true);
 const pos=id=>byId.get(id)?.getWorldPosition(new T.Vector3());
 const direction=(id,to)=>pos(id)&&pos(to)?unit(pos(to).sub(pos(id))):null;
 const up=direction('spine05','head');
 const left=up&&perpendicular(pos('upperarm01.L').sub(pos('upperarm01.R')),up);
 const front=left&&unit(left.clone().cross(up));
 if(!front)return null;
 const bodyFrame=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(left,up,front));
 // Canonical HM08 local Y follows each segment. X is the direction of
 // negative-Z flexion (forward for arms, backward for knees, palmward
 // for fingers). Use anatomical landmarks to remove export-axis/roll assumptions.
 const byBone=new Map(),worldFrames=new Map();
 function frame(id,y,x,z){
  if(!y)return false;
  x=x&&perpendicular(x,y);
  if(!x&&z)x=unit(y.clone().cross(z));
  if(!x)return false;
  const q=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(x,y,x.clone().cross(y))).normalize();
  const b=byId.get(id);
  if(!b)return false;
  worldFrames.set(id,q);
  byBone.set(b,{id,frame:b.getWorldQuaternion(new T.Quaternion()).invert().multiply(q).normalize(),
   poseFrame:bodyFrame.clone().invert().multiply(q).normalize()});
  return true;
 }
 const torso=['spine05','spine03','spine01','neck01','head'];
 for(const [i,id] of torso.entries())if(!frame(id,i+1<torso.length?direction(id,torso[i+1]):up,front))return null;
 const twists=[];
 for(const side of ['L','R']){
  const id=part=>part+'.'+side,sign=side==='L'?1:-1;
  const arm=direction(id('upperarm01'),id('lowerarm01')),forearm=direction(id('lowerarm01'),id('wrist'));
  if(!arm||!forearm||!frame(id('clavicle'),direction(id('clavicle'),id('upperarm01')),front)||
     !frame(id('upperarm01'),arm,front))return null;
  // Parallel-transport the upper arm's bend axis onto the forearm.
  const transported=new T.Vector3(1,0,0).applyQuaternion(worldFrames.get(id('upperarm01')))
   .applyQuaternion(new T.Quaternion().setFromUnitVectors(arm,forearm));
  if(!frame(id('lowerarm01'),forearm,transported))return null;
  const thigh=direction(id('upperleg01'),id('lowerleg01')),shin=direction(id('lowerleg01'),id('foot'));
  const toe=direction(id('foot'),id('toe'));
  if(!frame(id('upperleg01'),thigh,front.clone().negate())||!frame(id('lowerleg01'),shin,front.clone().negate())||
     !frame(id('foot'),toe||front,null,left.clone().negate()))return null;
  if(byId.has(id('toe'))&&!frame(id('toe'),toe||front,null,left.clone().negate()))return null;
  const mid=pos(id('finger3-1')),index=pos(id('finger2-1')),little=pos(id('finger5-1'));
  const hand=mid?unit(mid.sub(pos(id('wrist')))):forearm;
  const palm=hand&&index&&little?unit(hand.clone().cross(index.sub(little)).multiplyScalar(sign)):null;
  if(!hand||!frame(id('wrist'),hand,palm?.clone().negate()||transported))return null;
  for(let f=1;f<=5;f++)for(let n=1;n<=3;n++){
   const finger=id('finger'+f+'-'+n);
   if(!byId.has(finger))continue;
   const dir=n<3?direction(finger,id('finger'+f+'-'+(n+1))):direction(id('finger'+f+'-'+(n-1)),finger);
   if(!frame(finger,dir,palm||transported)&&!frame(finger,dir,transported)&&!frame(finger,dir,up))return null;
  }
  // Only distribute wrist roll into independent forearm twist branches
  // when the hierarchy proves they cannot double-rotate the wrist.
  const elbow=byId.get(id('lowerarm01')),wrist=byId.get(id('wrist'));
  const candidates=[1,2].map(n=>native.get(side.toLowerCase()+'_forearmtwist'+n));
  if(candidates.every(b=>b&&b.parent===elbow&&!under(wrist,b))){
   twists.push({driver:wrist,targets:candidates.map((bone,i)=>({bone,fraction:i===0?.25:.75,
    axis:forearm.clone().applyQuaternion(bone.getWorldQuaternion(new T.Quaternion()).invert())}))});
  }
 }
 return {id:'genesis9-v1',label:'Genesis 9',byBone,twists};
}
export function detectRigAdapter(model){
 const biped=detectBiped(model),genesis=detectGenesis(model);
 return biped&&genesis?null:biped||genesis;
}

// Wrist roll adds a graduated rotation to independent twist branches while
// preserving user-entered native rotations on those same auxiliary joints.
export function applyRigTwists(changed,joints,adapter){
 for(const {driver,targets} of adapter.twists||[]){
  if(changed.object!==driver&&!targets.some(t=>t.bone===changed.object))continue;
  const source=joints.find(j=>j.object===driver);
  if(!source)continue;
  for(const {bone,axis,fraction} of targets){
   const j=joints.find(j=>j.object===bone);if(!j)continue;
   const manual=new T.Quaternion().setFromEuler(new T.Euler(...j.values.map(T.MathUtils.degToRad),'XYZ'));
   const roll=new T.Quaternion().setFromAxisAngle(axis,T.MathUtils.degToRad(source.values[1])*fraction);
   bone.quaternion.copy(j.rest).multiply(roll).multiply(manual).normalize();
  }
 }
}

// Compose in the native bind-local frame, never touching inverse bind matrices
// or translation. Zero means the model's actual imported neutral pose.
export function adaptedRotation(rest,frame,delta){
 return rest.clone().multiply(frame).multiply(delta).multiply(frame.clone().invert()).normalize();
}
