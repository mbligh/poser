// Coordinate the stock HM08 shoulder girdle without replacing the rig.
// The user's three joint rotations remain the source of truth. Automatic
// offsets are derived, not accumulated or serialized as manual rotations.
import * as T from './vendor/three/build/three.module.js';

const radians=T.MathUtils.degToRad;
function manual(j){
 return j.rest.clone().multiply(new T.Quaternion().setFromEuler(new T.Euler(...j.values.map(radians),'XYZ')));
}

export function createShoulderAssist(rig,joints){
 const chains=[],byJoint=new Map();
 const frame=rig.frames.get('spine01');
 if(!frame)return null;
 // Body-space vertical and lateral axes expressed in the chest's rest frame.
 // These follow the posed chest, not the camera or world vertical.
 const inverse=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().extractRotation(frame)).invert();
 const up=new T.Vector3(0,1,0).applyQuaternion(inverse).normalize();
 for(const side of ['L','R']){
  const [clavicle,shoulder,arm]=['clavicle','shoulder01','upperarm01'].map(id=>joints.find(j=>j.id===id+'.'+side));
  if(!clavicle||!shoulder||!arm||arm.object.parent!==shoulder.object||shoulder.object.parent!==clavicle.object)continue;
  const outward=new T.Vector3(side==='L'?1:-1,0,0).applyQuaternion(inverse);
  const axis=outward.cross(up).normalize();
  const chain={clavicle,shoulder,arm,axis};
  chains.push(chain);
  for(const j of [clavicle,shoulder,arm])byJoint.set(j,chain);
 }
 if(!chains.length)return null;
 function update({clavicle,shoulder,arm,axis},enabled){
  const c=manual(clavicle),s=manual(shoulder),a=manual(arm);
  // Measure the actual requested arm direction relative to the chest.
  // Local Y is the long axis of the original MakeHuman upper-arm bone.
  const requested=c.clone().multiply(s).multiply(a);
  const elevation=Math.asin(T.MathUtils.clamp(new T.Vector3(0,1,0).applyQuaternion(requested).dot(up),-1,1));
  // Start gently at 55 degrees from arm-down. Reach full assistance at
  // 125 degrees. Neutral and normal low arm poses are entirely unchanged.
  const amount=enabled?T.MathUtils.smoothstep(elevation,radians(-35),radians(35)):0;
  if(!amount){
   clavicle.object.quaternion.copy(c);shoulder.object.quaternion.copy(s);arm.object.quaternion.copy(a);
   return;
  }
  const elevate=degrees=>new T.Quaternion().setFromAxisAngle(axis,radians(degrees)*amount);
  const correctedC=elevate(12).multiply(c);
  const correctedParent=elevate(16).multiply(correctedC).multiply(s);
  clavicle.object.quaternion.copy(correctedC);
  shoulder.object.quaternion.copy(correctedC.clone().invert().multiply(correctedParent));
  // Preserve the requested upper-arm orientation while raising its pivot.
  // Elbow, grip and rigid attachments keep their relative orientations.
  arm.object.quaternion.copy(correctedParent.clone().invert().multiply(requested).normalize());
 }
 return {
  apply(j,enabled){
   const chain=byJoint.get(j);if(!chain)return false;
   update(chain,enabled);return true;
  },
  applyAll(enabled){for(const chain of chains)update(chain,enabled);},
  affected(j){
   const chain=byJoint.get(j);
   return chain?[chain.clavicle.object,chain.shoulder.object,chain.arm.object]:null;
  }
 };
}
