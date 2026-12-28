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
export function detectRigAdapter(model){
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
 return {id:'biped-v1',byBone:new Map([...byId].map(([id,b])=>[b,{id,frame:frameFor(id)}]))};
}

// Compose in the native bind-local frame, never touching inverse bind matrices
// or translation. Zero means the model's actual imported neutral pose.
export function adaptedRotation(rest,frame,delta){
 return rest.clone().multiply(frame).multiply(delta).multiply(frame.clone().invert()).normalize();
}
