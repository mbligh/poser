// Exercise the real HM08 shape morph and attachment code without WebGL.
import * as T from '../vendor/three/build/three.module.js';
import {GLTFLoader} from '../vendor/three/examples/jsm/loaders/GLTFLoader.js';
import {restFrames} from '../equipment.js';
import {addSkinUV,smoothSkinNormals} from '../appearance.js';
import {smoothBody} from '../surface-detail.js';
import fs from 'node:fs';
import assert from 'node:assert/strict';
globalThis.ProgressEvent=class {};
const app=fs.readFileSync('app.js','utf8');
const glb=fs.readFileSync('vendor/bundled/MakeHuman.glb');
const {scene}=await new GLTFLoader().parseAsync(glb.buffer.slice(glb.byteOffset,glb.byteOffset+glb.byteLength),'');
const binary=fs.readFileSync('vendor/bundled/shapes-v2.bin');
globalThis.fetch=async()=>new Response(fs.readFileSync('vendor/bundled/skins/hm08-uv.json.gz'));
const functions=new Function('T','restFrames','smoothSkinNormals','addSkinUV','binary',`
 let bodyRig,shapePack,detailPack,shoulderSurface=null,shoulderAssist=null;
 const shoulderMeshes=()=>[bodyRig.mesh],createShoulderAssist=()=>null,$=()=>({checked:false});
 const bodyPresets={Human:[50,50,50,50,0,0,0]},root=new T.Group(),joints=[],accessories=[];
 const fetch=async()=>({ok:true,arrayBuffer:async()=>binary.buffer.slice(binary.byteOffset,binary.byteOffset+binary.byteLength)});
 const loadDetails=async()=>({}),detailOffsets=(d,v,n)=>new Float32Array(n);
 const setupSegment=()=>{},align=()=>{},stretchOf=a=>new T.Matrix4().fromArray(a.figureStretch);
 ${app.slice(app.indexOf('async function loadShapeRig('),app.indexOf('function renderShape('))}
 ${app.slice(app.indexOf('function updateHeadMask('),app.indexOf('function fitReplacementHead('))}
 ${app.slice(app.indexOf('function updateAccessory('),app.indexOf('const catalogMaterials='))}
 return {root,joints,accessories,initialize:async scene=>bodyRig=await loadShapeRig(scene),shapeBody,updateHeadMask,headFitCorrection,updateAccessory};
`)(T,restFrames,smoothSkinNormals,addSkinUV,binary);
const {root,joints,accessories,initialize,shapeBody,updateHeadMask,headFitCorrection,updateAccessory}=functions;
const rig=await initialize(scene);assert(rig.skinSupported);root.add(scene);
const bounds=new T.Box3().setFromObject(scene,true),scale=1.7/bounds.getSize(new T.Vector3()).y;
scene.scale.multiplyScalar(scale);scene.position.sub(bounds.getCenter(new T.Vector3()).multiplyScalar(scale));root.updateMatrixWorld(true);
const bone=rig.pivots.find(p=>(p.bone.userData.name||p.bone.name)==='head').bone;
joints.push({id:'head',target:bone});
const item={replacement:'Head',joint:'head',position:[.02,.03,.04],rotationQuat:[0,0,0,1],scale:.1,factor:1,dimensions:[1,1,1],figureStretch:new T.Matrix4().toArray(),mesh:new T.Mesh(new T.BoxGeometry())};
bone.add(item.mesh);accessories.push(item);updateHeadMask();updateAccessory(item);root.updateMatrixWorld(true);
function relativeToRim(){
 const center=new T.Vector3(),p=new T.Vector3();
 for(const id of rig.headMask.rim)center.add(p.fromArray(rig.points,id*3));
 center.divideScalar(rig.headMask.rim.length).applyMatrix4(rig.mesh.matrixWorld);
 return item.mesh.getWorldPosition(new T.Vector3()).sub(center);
}
const tip=rig.headMask.extension[0].tip;
const tipLocal=()=>new T.Vector3().fromBufferAttribute(rig.mesh.geometry.attributes.position,tip);
const neutralTip=tipLocal();
const textured=smoothBody(rig.mesh,rig.mesh.geometry.attributes.position.array,1,true);
assert.equal(textured.attributes.uv.count,textured.attributes.position.count);
assert(textured.attributes.position.array.every(Number.isFinite));
assert(rig.mesh.geometry.attributes.normal.array.every(Number.isFinite));textured.dispose();
const neutral=relativeToRim(),offset=item.position.slice(),q=item.mesh.quaternion.clone();
assert(headFitCorrection(rig).length()<1e-7);
for(const gender of [0,100,50,0,50]){
 shapeBody([gender,50,50,50,0,0,0]);root.updateMatrixWorld(true);
 const delta=relativeToRim().sub(neutral);
 const rimBox=new T.Box3();for(const id of rig.headMask.extension[0].loop)rimBox.expandByPoint(new T.Vector3().fromBufferAttribute(rig.mesh.geometry.attributes.position,id));
 assert(Math.abs(tipLocal().y-rimBox.getCenter(new T.Vector3()).y-.09)<1e-6);
 if(gender!==50)assert(tipLocal().distanceTo(neutralTip)>1e-4,'Stub follows morphed rim');
 console.log('Gender',gender,'neck-relative drift',delta.length());
 assert(delta.length()<1e-6);assert.deepEqual(item.position,offset);assert(item.mesh.quaternion.equals(q));
}
// Height/build/age/heroic morphs also follow the fixed neck landmark.
for(const values of [[80,80,90,20,40,60,100],[20,25,10,80,0,35,0]]){
 shapeBody(values);root.updateMatrixWorld(true);assert(relativeToRim().distanceTo(neutral)<1e-6);
}
shapeBody([50,50,50,50,0,0,0]);root.updateMatrixWorld(true);
const before=item.mesh.getWorldPosition(new T.Vector3());
const tipWorld=()=>rig.mesh.getVertexPosition(tip,new T.Vector3()).applyMatrix4(rig.mesh.matrixWorld);
const tipBefore=tipWorld(),tipInHead=bone.worldToLocal(tipBefore.clone());
bone.quaternion.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),.3));
const posed=bone.quaternion.clone();root.updateMatrixWorld(true);
assert(item.mesh.getWorldPosition(new T.Vector3()).distanceTo(before)>.001,'Head follows rotation');
assert(tipWorld().distanceTo(bone.localToWorld(tipInHead.clone()))<1e-6,'Stub tip follows head bone exactly');
shapeBody([100,50,50,50,0,0,0]);assert(bone.quaternion.angleTo(posed)<1e-6,'Shape morph preserves head pose');
console.log('Replacement head anchor preserves user offsets, follows actual neck morph and retains bone pose');
