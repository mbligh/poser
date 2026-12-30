// MakeHuman BVH channels are rotations in the global rest axes, not in
// each joint's bind-local axes. Convert by conjugating with the rest frame.
import * as T from 'three';

export async function readGzipJSON(path){
 const r=await fetch(path);if(!r.ok)throw Error('Missing asset: '+path);
 return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json();
}
const canonical=name=>name.toLowerCase().replaceAll('-','_');
const axisVector={X:new T.Vector3(1,0,0),Y:new T.Vector3(0,1,0),Z:new T.Vector3(0,0,1)};
const zUpToYUp=new T.Quaternion().setFromAxisAngle(axisVector.X,-Math.PI/2);
export function parseBVH(text){
 const tokens=text.match(/[^\s{}]+|[{}]/g)||[];
 let at=0,channels=0;const nodes=[];
 const take=()=>tokens[at++];
 const expect=x=>{if(take()!==x)throw Error('Invalid BVH: expected '+x);};
 const number=()=>{const t=take(),n=Number(t);if(t===undefined||!Number.isFinite(n))throw Error('Invalid BVH number');return n;};
 function node(name,parent,depth=0){
  if(depth>200||nodes.length>1000)throw Error('BVH skeleton is too large');
  const n={name,parent,offset:null,channels:[],start:channels};
  nodes.push(n);expect('{');expect('OFFSET');n.offset=[number(),number(),number()];
  if(tokens[at]==='CHANNELS'){
   take();const count=number();if(!Number.isInteger(count)||count<0||count>6)throw Error('Invalid BVH channel count');
   for(let i=0;i<count;i++){
    const type=take();if(!/^[XYZ](rotation|position)$/.test(type))throw Error('Unsupported BVH channel');
    n.channels.push(type);
   }
   channels+=count;
  }
  while(tokens[at]!=='}'){
   const type=take();
   if(type==='JOINT')node(take(),name,depth+1);
   else if(type==='End'){expect('Site');expect('{');expect('OFFSET');number();number();number();expect('}');}
   else throw Error('Invalid BVH hierarchy');
  }
  expect('}');
 }
 expect('HIERARCHY');expect('ROOT');node(take(),null);expect('MOTION');
 expect('Frames:');const frameCount=number();if(!Number.isInteger(frameCount)||frameCount<1)throw Error('BVH has no frames');
 expect('Frame');expect('Time:');const dt=number();if(dt<=0)throw Error('Invalid BVH frame time');
 const values=Array.from({length:channels},number);
 const names=new Map(nodes.map(n=>[canonical(n.name),n]));
 if(!['spine03','head','upperleg01.l','upperleg01.r','upperarm01.l','upperarm01.r'].every(n=>names.has(canonical(n))))throw Error('BVH must use the MakeHuman Default skeleton.');
 // Follow MakeHuman's automatic Y-up/Z-up detection with a spine offset.
 const vertical=names.get('spine02')?.offset||names.get('spine03').offset;
 const zUp=Math.abs(vertical[2])>Math.abs(vertical[1]);
 const rotations=new Map();
 for(const n of nodes){
  const q=new T.Quaternion();
  for(const [i,channel] of n.channels.entries())if(channel.endsWith('rotation'))
   q.multiply(new T.Quaternion().setFromAxisAngle(axisVector[channel[0]],T.MathUtils.degToRad(values[n.start+i])));
  if(zUp)q.premultiply(zUpToYUp).multiply(zUpToYUp.clone().invert());
  rotations.set(canonical(n.name),q.normalize());
 }
 return {rotations,frameCount,zUp};
}

export function bindPoseBVH(text,frames){
 const {rotations,frameCount,zUp}=parseBVH(text),pose={};
 for(const [id,frame] of frames){
  const q=rotations.get(canonical(id));if(!q)continue;
  const rest=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().extractRotation(frame));
  const delta=rest.clone().invert().multiply(q).multiply(rest).normalize();
  if(delta.angleTo(new T.Quaternion())<1e-7)continue;
  pose[id]=delta.toArray();
 }
 return {pose,frameCount,zUp};
}

// Shared pose JSON stores auxiliary rotations in the HM08 bone's bind-local
// axes. A foreign figure has no equivalent auxiliary root: apply its delta
// to the whole normalized figure in scene axes instead.
function rootRest(frames){
 const frame=frames?.get('root');
 return frame?new T.Quaternion().setFromRotationMatrix(new T.Matrix4().extractRotation(frame)):null;
}
export function poseRootRotation(record,frames){
 const q=record?.root,rest=rootRest(frames);
 if(!rest||!Array.isArray(q)||q.length!==4||!q.every(Number.isFinite)||Math.hypot(...q)<.001)return new T.Quaternion();
 return rest.clone().multiply(new T.Quaternion(...q).normalize()).multiply(rest.invert()).normalize();
}
export function poseRootRecord(rotation,frames){
 const rest=rootRest(frames);
 if(!rest||rotation.angleTo(new T.Quaternion())<1e-7)return {};
 return {root:rest.clone().invert().multiply(rotation).multiply(rest).normalize().toArray()};
}

// The stock MakeHuman wrist axes are not the anatomical palm axes used by
// Genesis. Reconstruct the complete reference arm (including unexposed
// shoulder and twist bones), without its separate whole-figure root delta.
// Return the palm frame and elbow-to-wrist direction in figure space.
export function referenceHandPose(frames,record,side){
 const chain=['spine05','spine04','spine03','spine02','spine01',
  ...['clavicle','shoulder01','upperarm01','upperarm02','lowerarm01','lowerarm02','wrist'].map(p=>p+'.'+side)];
 const id=p=>p+'.'+side;
 if(!frames||[...chain,id('finger3-1'),id('finger2-1'),id('finger5-1')].some(p=>!frames.has(p)))return null;
 const pos=p=>new T.Vector3().setFromMatrixPosition(frames.get(p));
 const rot=p=>new T.Quaternion().setFromRotationMatrix(new T.Matrix4().extractRotation(frames.get(p)));
 const hand=pos(id('finger3-1')).sub(pos(id('wrist'))).normalize();
 const palm=hand.clone().cross(pos(id('finger2-1')).sub(pos(id('finger5-1')))).multiplyScalar(side==='L'?-1:1).normalize();
 if(hand.lengthSq()<.5||palm.lengthSq()<.5)return null;
 const anatomical=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(palm,hand,palm.clone().cross(hand)));
 let world=new T.Matrix4(),parent=null,elbow,wrist;
 for(const p of chain){
  const local=frames.get(p).clone();
  if(parent)local.premultiply(frames.get(parent).clone().invert());
  const q=record[p];
  if(Array.isArray(q)&&q.length===4)local.multiply(new T.Matrix4().makeRotationFromQuaternion(new T.Quaternion(...q).normalize()));
  world.multiply(local);parent=p;
  if(p===id('lowerarm01'))elbow=new T.Vector3().setFromMatrixPosition(world);
  if(p===id('wrist'))wrist=new T.Vector3().setFromMatrixPosition(world);
 }
 const forearm=wrist.sub(elbow).normalize();
 if(forearm.lengthSq()<.5)return null;
 const orientation=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().extractRotation(world))
  .multiply(rot(id('wrist')).invert()).multiply(anatomical).normalize();
 return {orientation,forearm};
}

// Transport the source's posed palm onto the target's posed forearm,
// retaining its flexion and roll relative to that arm even if proportions
// or shoulder/elbow angles differ. Solve in the existing wrist control
// space; no bind matrices or native joint rotations are rewritten.
export function retargetHandDelta(reference,elbow,wrist,root){
 const rootRotation=root.getWorldQuaternion(new T.Quaternion());
 const direction=wrist.object.getWorldPosition(new T.Vector3()).sub(elbow.object.getWorldPosition(new T.Vector3())).normalize();
 if(direction.lengthSq()<.5)return null;
 const transport=new T.Quaternion().setFromUnitVectors(reference.forearm.clone().applyQuaternion(rootRotation),direction);
 const goal=transport.multiply(rootRotation).multiply(reference.orientation);
 const basis=wrist.object.parent.getWorldQuaternion(new T.Quaternion()).multiply(wrist.rest).multiply(wrist.adapterFrame);
 return basis.invert().multiply(goal).normalize();
}

// Compose source branch rotations in HM08 figure-space axes, then express
// the result in the target anatomical control axes. Each source delta is
// bind-local; conjugation removes the source bone's roll/rest inclination.
// The ancestor-to-descendant product is independent of the root rotation.
export function referenceBranchDelta(frames,record,ids,poseFrame){
 if(!poseFrame||!frames||ids.some(id=>!frames.has(id)))return null;
 const result=new T.Quaternion();
 for(const id of ids){
  const q=record[id];if(!Array.isArray(q)||q.length!==4||!q.every(Number.isFinite)||Math.hypot(...q)<.001)continue;
  const rest=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().extractRotation(frames.get(id)));
  result.multiply(rest.clone().multiply(new T.Quaternion(...q).normalize()).multiply(rest.invert()));
 }
 return poseFrame.clone().invert().multiply(result).multiply(poseFrame).normalize();
}
