// Exercise the real hand controls against the bundled rig without WebGL.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as T from '../vendor/three/build/three.module.js';
import {GLTFLoader} from '../vendor/three/examples/jsm/loaders/GLTFLoader.js';
globalThis.ProgressEvent=class {};
const app=fs.readFileSync('app.js','utf8');
const glb=fs.readFileSync('vendor/bundled/MakeHuman.glb');
const {scene}=await new GLTFLoader().parseAsync(glb.buffer.slice(glb.byteOffset,glb.byteOffset+glb.byteLength),'');
const joints=[];
scene.traverse(o=>{
 const id=o.userData.name||o.name;
 if(o.isBone&&/^(finger[1-5]-[1-3]|wrist)\.[LR]$/.test(id))
  joints.push({id,object:o,rest:o.quaternion.clone(),values:[0,0,0],axes:['X rotation','Y rotation','Z rotation']});
});
const buttons=[0,50,100].map(n=>({dataset:{handCurl:String(n)},classList:{toggle(){}},setAttribute(k,v){this[k]=v;}}));
const elements={'hand-controls':{hidden:true,querySelectorAll:()=>buttons},'hand-curl':{},'hand-curl-value':{}};
const $=id=>elements[id];
const {handJoints,setHandCurl,gripHand,currentHandCurl,refreshHandControls,changeHandCurl,choose,setRig}=new Function('T','joints','$',`
 let bodyRig={},shoulderAssist=null,rigAdapter=null,slot='Head',loading=false;
 const rad=T.MathUtils.degToRad,angleLimit=(j,i,x)=>T.MathUtils.clamp(x,-180,180);
 const align=()=>{},refreshSliders=()=>refreshHandControls();
 ${app.slice(app.indexOf('function apply(j){'),app.indexOf('// The upstream joint setters'))}
 ${app.slice(app.indexOf('const handSide='),app.indexOf('// Upgrade only complete untouched grips'))}
 return {handJoints,setHandCurl,gripHand,currentHandCurl,refreshHandControls,changeHandCurl,choose:s=>slot=s,setRig:v=>bodyRig=v};
`)(T,joints,$);
assert.equal(joints.length,32);
const snapshot=side=>handJoints(side).map(({j})=>j.values.slice());
for(const side of ['L','R']){
 assert.equal(handJoints(side).length,15);
 const other=side==='L'?'R':'L',before=snapshot(other),mirror=side==='L'?1:-1;
 const wrist=joints.find(j=>j.id==='wrist.'+side);wrist.values=[20,10,-30];const wristRotation=wrist.object.quaternion.clone();
 for(const curl of [0,10,25,50,75,100,65,0]){
  setHandCurl(side,curl);
  assert(Math.abs(currentHandCurl(side).curl-curl)<1e-8);
  for(const {j} of handJoints(side)){
   const expected=j.rest.clone().multiply(new T.Quaternion().setFromEuler(new T.Euler(...j.values.map(T.MathUtils.degToRad),'XYZ')));
   assert(j.object.quaternion.toArray().every((v,i)=>Math.abs(v-expected.toArray()[i])<1e-9));
  }
  assert.deepEqual(snapshot(other),before);
  assert.deepEqual(wrist.values,[20,10,-30]);assert(wrist.object.quaternion.equals(wristRotation));
 }
 gripHand({joint:'wrist.'+side});
 for(const {j,f,n} of handJoints(side)){
  const expected=f===1?[[5*mirror,30*mirror,-5],[0,0,-35],[0,0,-40]]:
   [[0,0,-(f===5?50:60)],[0,0,-80],[0,0,-45]];
  assert.deepEqual(j.values,expected[n-1]);
 }
 const grip=snapshot(side);setHandCurl(side,100);
 for(const [i,values] of snapshot(side).entries())assert(values[2]<grip[i][2]);
}
choose('Left hand');refreshHandControls();assert.equal(elements['hand-controls'].hidden,false);
changeHandCurl(50);assert.equal(elements['hand-curl'].value,50);assert.equal(buttons[1]['aria-pressed'],'true');
const right=snapshot('R');
changeHandCurl(0);assert.equal(buttons[0]['aria-pressed'],'true');assert.deepEqual(snapshot('R'),right);
handJoints('L')[0].j.values=[12,0,-20];const custom=snapshot('L');refreshHandControls();
assert.deepEqual(snapshot('L'),custom);assert(buttons.every(b=>b['aria-pressed']==='false'));
choose('Right hand');refreshHandControls();assert.equal(elements['hand-curl'].value,100);
choose('Head');refreshHandControls();assert.equal(elements['hand-controls'].hidden,true);
choose('Left hand');setRig(null);refreshHandControls();assert.equal(elements['hand-controls'].hidden,true);
console.log('Hand curl: real rig, independent hands, exact weapon grip, presets and UI state passed');
