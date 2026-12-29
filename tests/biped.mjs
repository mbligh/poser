// Run after ./setup. Optional real asset: node tests/biped.mjs /path/to/model.glb
// The synthetic hierarchy covers recognition without bundling a user's model.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as T from '../vendor/three/build/three.module.js';
import {GLTFLoader} from '../vendor/three/examples/jsm/loaders/GLTFLoader.js';
import {MeshoptDecoder} from '../vendor/three/examples/jsm/libs/meshopt_decoder.module.js';
import {detectRigAdapter,adaptedRotation} from '../rig-adapter.js';

function fixture(){
 const scene=new T.Group(),bones=[];
 function bone(name,parent=scene){const b=new T.Bone();b.name='Bip01_'+name;b.position.x=.1;parent.add(b);bones.push(b);return b;}
 const pelvis=bone('Pelvis'),spine=bone('Spine',pelvis),waist=bone('Spine1',spine),chest=bone('Spine2',waist),neck=bone('Neck',chest);
 bone('Head',neck);bone('MJaw',neck);
 for(const side of ['L','R']){
  const b=(part,parent)=>bone(side+'_'+part,parent);
  const clavicle=b('Clavicle',neck),arm=b('UpperArm',clavicle),forearm=b('Forearm',arm),hand=b('Hand',forearm);
  const thigh=b('Thigh',spine),calf=b('Calf',thigh),foot=b('Foot',calf);b('Toe0',foot);
  for(let f=0;f<5;f++){let parent=hand;for(let n=0;n<3;n++)parent=b('Finger'+f+(n||''),parent);}
 }
 const mesh=new T.SkinnedMesh(new T.BufferGeometry());scene.add(mesh);scene.updateMatrixWorld(true);mesh.bind(new T.Skeleton(bones));
 return scene;
}
const scene=fixture(),adapter=detectRigAdapter(scene);
assert.equal(adapter.id,'biped-v1');assert.equal(adapter.byBone.size,51);
const map=new Map([...adapter.byBone].map(([bone,j])=>[j.id,{bone,...j}]));
assert.equal(map.get('spine03').bone.name,'Bip01_Spine1');
assert.equal(map.get('finger1-1.L').bone.name,'Bip01_L_Finger0');
assert.equal(map.get('finger5-3.R').bone.name,'Bip01_R_Finger42');
assert(![...adapter.byBone.keys()].some(b=>b.name.includes('MJaw')));
const q=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),-.5);
const v=new T.Vector3(1,0,0);
assert(v.clone().applyQuaternion(adaptedRotation(new T.Quaternion(),map.get('lowerarm01.L').frame,q)).y<0);
assert(v.clone().applyQuaternion(adaptedRotation(new T.Quaternion(),map.get('finger2-1.L').frame,q)).y>0);
const arbitrary=new T.Quaternion().setFromEuler(new T.Euler(.3,.5,.7));
assert(adaptedRotation(arbitrary,map.get('wrist.L').frame,new T.Quaternion()).angleTo(arbitrary)<1e-7);
assert.equal(detectRigAdapter(new T.Group()),null);
scene.add(fixture());assert.equal(detectRigAdapter(scene),null,'ambiguous double rig stays native');
const partial=fixture();partial.getObjectByName('Bip01_L_UpperArm').name='Unrecognized';
assert.equal(detectRigAdapter(partial),null,'partial body stays native');
console.log('Biped detection, complete body, finger mapping, ambiguous/unknown fallback and signed flexion axes passed');

if(process.argv[2]){
 // Stub image decoding only: GLTFLoader still loads the actual compressed
 // geometry, binary inverse binds, texture references and skin weights.
 globalThis.ProgressEvent=class {};
 globalThis.self=globalThis;
 globalThis.Image=class {height=1;set src(v){queueMicrotask(()=>this.onload());}};
 globalThis.createImageBitmap=async()=>({width:1,height:1,close(){}});
 const data=fs.readFileSync(process.argv[2]);
 const load=async()=>(await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'')).scene;
 const model=await load(),rig=detectRigAdapter(model);assert.equal(rig?.id,'biped-v1');
 const joints=[...rig.byBone].map(([object,{id,frame}])=>({object,id,adapterFrame:frame,rest:object.quaternion.clone(),axes:['X rotation','Y rotation','Z rotation'],initial:[0,0,0],values:[0,0,0]}));
 // Exercise the real editor's rotation, reset and hand-curl functions without
 // WebGL. Only presentation callbacks are stubbed.
 const app=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8');
 const {apply,resetPose,setHandCurl,currentHandCurl}=new Function('T','adaptedRotation','joints','model','rigAdapter',`
  let loading=false,kind='glb',shoulderAssist=null,extraction=null,accessories=[];
  const rad=T.MathUtils.degToRad,angleLimit=(j,i,v)=>v,finishDrag=()=>{},align=()=>model.updateMatrixWorld(true),renderSliders=()=>{},msg=()=>{},syncJoint=()=>{},resetJoint=j=>{j.values=j.initial.slice();apply(j)};
  ${app.slice(app.indexOf('function apply(j){'),app.indexOf('// The upstream joint setters'))}
  const applyExtraPose=()=>{};
  ${app.slice(app.indexOf('function resetPose(){'),app.indexOf('// Screen-space inverse kinematics'))}
  ${app.slice(app.indexOf('function handPoseAngles('),app.indexOf('function selectedHandSide('))}
  return {apply,resetPose,setHandCurl,currentHandCurl};
 `)(T,adaptedRotation,joints,model,rig);
 const j=id=>joints.find(x=>x.id===id),point=id=>j(id).object.getWorldPosition(new T.Vector3());
 const manuallyPose=values=>{resetPose();for(const [id,angles] of Object.entries(values)){j(id).values=angles;apply(j(id));}model.updateMatrixWorld(true);};
 const raisedArm={'upperarm01.R':[-5,65,-55],'lowerarm01.R':[0,0,-55],'upperarm01.L':[-30,35,0],'lowerarm01.L':[0,0,40],'head':[0,12,0]};

 const meshes=[];model.traverse(o=>{if(o.isSkinnedMesh)meshes.push(o);});
 assert(meshes.length>0);
 const positions=()=>meshes.map(m=>Array.from({length:m.geometry.attributes.position.count},(_,i)=>m.getVertexPosition(i,new T.Vector3()).applyMatrix4(m.matrixWorld).toArray()).flat());
 const inverse=meshes.map(m=>m.skeleton.boneInverses.map(b=>b.toArray()));
 const nativeWeights=meshes.map(m=>m.geometry.attributes.skinWeight.array.slice());
 model.updateMatrixWorld(true);
 const neutral=positions();
 const unchanged=(a,b)=>assert(a.every((mesh,i)=>mesh.every((v,k)=>Math.abs(v-b[i][k])<1e-5)));
 manuallyPose({'spine01':[0,0,-5],'upperarm01.L':[-30,5,-20],'lowerarm01.L':[0,0,-45],'upperarm01.R':[30,0,-20],'lowerarm01.R':[0,0,-50],'upperleg01.L':[-5,0,10],'lowerleg01.L':[0,0,-18],'upperleg01.R':[5,0,10],'lowerleg01.R':[0,0,-18],'foot.L':[0,0,8],'foot.R':[0,0,8]});
 assert(Math.abs(point('foot.L').y-point('foot.R').y)<.025);
 manuallyPose({'spine01':[0,-10,0],'upperleg01.L':[0,0,30],'lowerleg01.L':[0,0,-12],'upperleg01.R':[0,0,-18],'lowerleg01.R':[0,0,-30],'foot.L':[0,0,-18],'foot.R':[0,0,28],'upperarm01.L':[-35,10,25],'lowerarm01.L':[0,0,10],'upperarm01.R':[30,-10,-20],'lowerarm01.R':[0,0,20]});assert(point('foot.L').z>point('foot.R').z+.1);
 manuallyPose(raisedArm);assert(point('wrist.R').y>point('upperarm01.R').y);
 assert(positions().some((m,i)=>m.some((v,k)=>Math.abs(v-neutral[i][k])>.01)),'skin actually deforms');
 // The wrist anchor is the original native bone, not a disconnected proxy.
 const prop=new T.Mesh(new T.BoxGeometry(.01,.01,.01));j('wrist.R').object.add(prop);prop.position.x=.1;
 model.updateMatrixWorld(true);const posedProp=prop.getWorldPosition(new T.Vector3());
 resetPose();assert(prop.getWorldPosition(new T.Vector3()).distanceTo(posedProp)>.1);
 unchanged(positions(),neutral);
 for(const side of ['L','R']){
  const other=side==='L'?'R':'L',otherQ=j('finger2-1.'+other).object.quaternion.clone(),wristQ=j('wrist.'+side).object.quaternion.clone();
  const finger=()=>j('wrist.'+side).object.worldToLocal(point('finger2-3.'+side));
  const open=finger();
  for(const n of [0,25,50,100]){setHandCurl(side,n);model.updateMatrixWorld(true);assert(Math.abs(currentHandCurl(side).curl-n)<1e-7);}
  assert(finger().x<open.x-.02&&finger().y>open.y,'fingers curl toward palm');
  assert(j('finger2-1.'+other).object.quaternion.angleTo(otherQ)<1e-7);
  assert(j('wrist.'+side).object.quaternion.angleTo(wristQ)<1e-7);
  setHandCurl(side,0);model.updateMatrixWorld(true);
 }
 manuallyPose(raisedArm);setHandCurl('R',50);model.updateMatrixWorld(true);
 const saved=JSON.parse(JSON.stringify(Object.fromEntries(joints.map(j=>[j.id,j.values])))),posed=positions();
 resetPose();for(const joint of joints){joint.values=saved[joint.id];apply(joint);}model.updateMatrixWorld(true);
 unchanged(positions(),posed);
 resetPose();unchanged(positions(),neutral);
 assert.deepEqual(meshes.map(m=>m.skeleton.boneInverses.map(b=>b.toArray())),inverse);
 for(let i=0;i<meshes.length;i++)assert.deepEqual(meshes[i].geometry.attributes.skinWeight.array,nativeWeights[i]);
 console.log('Actual GLB: manual posing, hand curl, wrist attachments, saved angles, skin deformation, reversible reset and unchanged bind matrices/weights passed');
}
