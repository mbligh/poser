// Exercise actual editor control, slider and legacy pose paths without WebGL.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
import * as T from 'three';
import {GLTFLoader} from '../vendor/three/examples/jsm/loaders/GLTFLoader.js';
import {bindPoseBVH,parseBVH,poseRootRotation,poseRootRecord} from '../poses.js';
globalThis.ProgressEvent=class {};
const app=fs.readFileSync('app.js','utf8'),slice=(a,b)=>app.slice(app.indexOf(a),app.indexOf(b));
const data=fs.readFileSync('vendor/bundled/MakeHuman.glb');
const {scene:model}=await new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
const root=new T.Group();root.add(model);root.updateMatrixWorld(true);
let mesh;model.traverse(o=>{if(o.isSkinnedMesh)mesh=o;});
const pivots=mesh.skeleton.bones.map(bone=>({bone,rotation:bone.quaternion.clone()}));
const frames=new Map(pivots.map(({bone})=>[bone.userData.name||bone.name,mesh.matrixWorld.clone().invert().multiply(bone.matrixWorld)]));
const bone=name=>pivots.find(p=>(p.bone.userData.name||p.bone.name)===name).bone;
const hip=bone('spine05'),wrist=bone('wrist.L'),rootBone=bone('root');
const sourceRotation=rootBone.quaternion.clone();
const joint={id:'spine05',label:'Hips',object:hip,axes:['X rotation','Y rotation','Z rotation'],values:[0,0,0],initial:[0,0,0],rest:hip.quaternion.clone()};
const prop=new T.Object3D();wrist.add(prop);prop.position.set(.1,.1,.1);
class Element{
 constructor(){this.children=[];}
 append(...nodes){this.children.push(...nodes);}
 replaceChildren(...nodes){this.children=nodes;}
 setAttribute(k,v){this[k]=v;}
 querySelectorAll(tag){return this.children.flatMap(c=>[...(c.tag===tag?[c]:[]),...c.querySelectorAll(tag)]);}
}
const elements=new Map(),$=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id);};
const document={createElement(tag){const e=new Element();e.tag=tag;return e;}};
const {wholeControl,renderSliders,applyExtraPose,extraPose,resetJoint,apply,setRig,angleRange}=new Function('T','root','joints','pivots','canonicalPoseFrames','poseRootRotation','poseRootRecord','$','document',`
 const rad=T.MathUtils.degToRad;
 ${slice('const wholeControl=', 'const clay=')}
 let selected=wholeControl,bodyRig={pivots},rigAdapter=null,kind='makehuman',shoulderAssist=null,extraction=null;
 const canUseStockPoses=()=>!!bodyRig||rigAdapter?.id==='genesis9-v1',partName=j=>j.label,
  refreshHandControls=()=>{},align=()=>root.updateMatrixWorld(true);
 ${slice('function slider(', 'function setupJoints(')}
 ${slice('function setWholeRotation(', 'function gripSides()')}
 ${slice('function axisFor(', 'function syncAxisOptions(')}
 ${slice('function isHip(', 'function score(d)')}
 return {wholeControl,renderSliders,applyExtraPose,extraPose,resetJoint,apply,angleRange,setRig:(rig,adapter)=>{bodyRig=rig;rigAdapter=adapter;kind='glb';}};
`)(T,root,[joint],pivots,frames,poseRootRotation,poseRootRecord,$,document);
const fly=JSON.parse(gunzipSync(fs.readFileSync('vendor/bundled/poses/stock.json.gz'))).find(p=>p.id==='fly02');
const q=parseBVH(fly.bvh).rotations.get('root');
const p=prop.getWorldPosition(new T.Vector3()),vertex=()=>mesh.getVertexPosition(100,new T.Vector3()).applyMatrix4(mesh.matrixWorld),v=vertex();
applyExtraPose({root:bindPoseBVH(fly.bvh,frames).pose.root});root.updateMatrixWorld(true);
assert.ok(root.quaternion.angleTo(q)<1e-6);
assert.ok(rootBone.quaternion.angleTo(sourceRotation)<1e-7,'legacy root rotation is not applied twice');
assert.ok(prop.getWorldPosition(new T.Vector3()).distanceTo(p.applyQuaternion(q))<1e-6);
assert.ok(vertex().distanceTo(v.applyQuaternion(q))<1e-6);
renderSliders();
const sliders=$('sliders').querySelectorAll('input');
assert.equal($('joint-name').textContent,'Whole');
assert.equal($('reset-joint').textContent,'Reset orientation');
assert.equal(sliders.length,3);
assert.ok(sliders.every(s=>s.min===-180&&s.max===180));
assert.deepEqual(angleRange(joint,0),[-45,45]);
joint.values=[20,15,10];apply(joint);
const hipQ=hip.quaternion.clone();
for(let i=0;i<3;i++){sliders[i].value=[-150,130,180][i];sliders[i].oninput();}
assert.deepEqual(wholeControl.values,[-150,130,180]);
assert.ok(hip.quaternion.angleTo(hipQ)<1e-7);
const saved=JSON.parse(JSON.stringify({figureRotation:wholeControl.values,extras:extraPose()}));
const expected=root.quaternion.clone();
resetJoint(wholeControl);
assert.deepEqual(wholeControl.values,[0,0,0]);
assert.ok(hip.quaternion.angleTo(hipQ)<1e-7);
applyExtraPose(saved.extras,saved.figureRotation);
assert.deepEqual(wholeControl.values,[-150,130,180]);
assert.ok(root.quaternion.angleTo(expected)<1e-7);
setRig(null,null); // Unmapped imported GLB, Biped or legacy mannequin.
applyExtraPose(undefined,saved.figureRotation);
assert.ok(root.quaternion.angleTo(expected)<1e-7);
applyExtraPose();assert.deepEqual(wholeControl.values,[0,0,0]);
assert.ok(root.quaternion.angleTo(new T.Quaternion())<1e-7);
assert.match(app,/figureRotation:wholeControl.values.slice\(\)/);
assert.match(app,/applyExtraPose\(p.poseExtras,p.figureRotation\)/);
console.log('Whole rotation: real HM08 geometry, legacy root migration, slider limits, hip independence, reset, exact save/load and native-rig project orientation passed.');
