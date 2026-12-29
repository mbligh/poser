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
