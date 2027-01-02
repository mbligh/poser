import {fairBody} from './body-fairing.js';
import {softenShape,relaxPosteriorShoulder,relaxShoulderContours,relaxMedialScapula,relaxFace,relaxFaceTransitions,relaxNasalBridge} from './skin-elasticity.js';
import { buildMeshTree, renderMeshTree } from './mesh-tree.js';
import { setupBlenderImport } from './blender-import.js';
import { createModelInspector } from './model-inspector.js';
import { createImportedMaterialEditor } from './material-editor.js';
import { createViewportMaterials } from './viewport-materials.js';
import { createImportedShapes, morphSections } from './imported-shapes.js';
import { abdominalProfiles, abdominalWeights, commonShapeKeys, registrationCandidates, referenceSurface, fitReference, alignedDeltas, transferShapeFields, createRegisteredShape } from './anatomical-shape.js';
import { readGzipJSON, bindPoseBVH, poseRootRotation, poseRootRecord, referenceHandPose, retargetHandDelta, referenceBranchDelta } from './poses.js';
import {topologies,loadTopology,createTopology} from './topology.js';
import { clippedTrousers, fitTrousers, referenceAlignment, referenceClearance, cutSegments, fitReferenceTrousers, referenceJoints, sanitizeReferencePose, sanitizeReferenceOffsets, referenceOffsetLimit, sanitizeLegProfile } from './garment-extract.js';
import { applyGarmentMask, restoreGarmentMask } from './garment-mask.js';
import { detectRigAdapter, adaptedRotation, applyRigTwists } from './rig-adapter.js';
import { createShoulderAssist, createShoulderSurface } from './shoulder-assist.js';
import { loadSkins, addSkinUV, smoothSkinNormals, skinMaterial, eyeMaterial, eyePresets, defaultEye, validEye, eyeThumbnail, releaseSkin } from './appearance.js';
import { catalog, itemsFor, restFrames, buildItem, oppositeBone, mirrorFrame, reflectGeometry, mirrorAttachment, mirrorGrip } from './equipment.js?v=20261226-mirror';
import {addPectoralBulk} from './pectoral-shape.js';
import {fitEyeSize} from './eye-fit.js';
import {facialHairKinds,facialHairPresets,facialHairColorKeys,defaultHairColor,facialHairColor,validFacialHair,facialHairThumbnail,loadFacialHair,createFacialHair,disposeFacialHair} from './facial-hair.js';
import {roundEarContours} from './ear-shape.js';
import {loadDetails,shapeDetailOffsets,breastDistanceId,moveBreastMass,stabilizeBreastGrowth} from './detail-shapes.js';
import { garment, loadHairMaterial, installHairSurface, disposeHairSurface } from './clothing.js?v=20270101-stock-relief';
import { smoothBody, detailedGarment, foldSettings, hasFolds, supportsRelief, importedRelief } from './surface-detail.js';
import * as T from 'three';
import { Male, Female, Child, getStage } from 'mannequin';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { posedPoints, posedGeometry, snapshotGLB, disposeGLBSnapshot, encodeGLB } from './glb-export.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';

const $ = id => document.getElementById(id);
const {scene,camera,renderer,light} = getStage();
const vp = $('viewport');
vp.append(renderer.domElement);
renderer.domElement.style.cssText='position:absolute;inset:0;width:100%;height:100%';
renderer.setPixelRatio(Math.min(devicePixelRatio,2));
renderer.shadowMap.enabled = false;
scene.background = new T.Color(0x252d38);
light.position.set(2,5,4); light.intensity=2.4;
scene.add(new T.HemisphereLight(0xe2ebff,0x56515a,1.8));
const rim = new T.DirectionalLight(0xbad4ff,2);rim.position.set(-3,2,-3);scene.add(rim);
const orbit = new OrbitControls(camera,renderer.domElement);
orbit.enableDamping=true;orbit.target.set(0,.9,0);camera.position.set(2.9,1.9,4.3);
camera.near=.005;camera.far=100;camera.updateProjectionMatrix();
const grid=new T.GridHelper(12,60,0x4d5868,0x35404d);scene.add(grid);
const root=new T.Group(), handles=new T.Group();scene.add(root,handles);
// A virtual body part, deliberately not a bone, IK target or equipment anchor.
const wholeControl={whole:true,label:'Whole',object:root,axes:['X rotation','Y rotation','Z rotation'],values:[0,0,0],initial:[0,0,0]};
const clay=new T.MeshStandardMaterial({color:0xc7bba6,roughness:.75});
const selectedClay=new T.MeshStandardMaterial({color:0x8dcbdc,roughness:.75});
const baseMat=new T.MeshStandardMaterial({color:0x777e83,roughness:.72});
const base=new T.Mesh(new T.CylinderGeometry(1,1,1,96),baseMat);scene.add(base);
const names={male:'Male mannequin',female:'Female mannequin',child:'Child mannequin',cesium:'Human · CesiumMan',makehuman:'MakeHuman · anatomical',glb:'Imported GLB'};
const mannequinJoints=[
 ['body','Body','tilt turn bend'],['torso','Torso','tilt turn bend'],['head','Head','tilt turn nod'],
 ['l_arm','Left shoulder','straddle turn raise'],['l_elbow','Left elbow','bend'],['l_wrist','Left wrist','tilt turn bend'],['l_fingers','Left fingers','bend'],
 ['r_arm','Right shoulder','straddle turn raise'],['r_elbow','Right elbow','bend'],['r_wrist','Right wrist','tilt turn bend'],['r_fingers','Right fingers','bend'],
 ['l_leg','Left hip','straddle turn raise'],['l_knee','Left knee','bend'],['l_ankle','Left ankle','tilt turn bend'],
 ['r_leg','Right hip','straddle turn raise'],['r_knee','Right knee','bend'],['r_ankle','Right ankle','tilt turn bend']
];
const humanNames={spine05:'Hips',spine03:'Waist',spine01:'Chest',neck01:'Neck',head:'Head'};
for(const [side,label] of [['L','Left'],['R','Right']]){
 for(const [id,part] of [['clavicle','clavicle'],['shoulder01','shoulder girdle'],['upperarm01','shoulder'],['lowerarm01','elbow'],['wrist','wrist'],['upperleg01','hip'],['lowerleg01','knee'],['foot','ankle']])humanNames[id+'.'+side]=label+' '+part;
 for(let f=1;f<=5;f++)for(let n=1;n<=3;n++)humanNames['finger'+f+'-'+n+'.'+side]=label+' '+['thumb','index','middle','ring','little'][f-1]+' '+n;
}
const cesiumNames={Skeleton_torso_joint_1:'Hips',Skeleton_torso_joint_2:'Spine',torso_joint_3:'Chest',Skeleton_neck_joint_1:'Neck',Skeleton_neck_joint_2:'Head',
 Skeleton_arm_joint_R:'Right shoulder',Skeleton_arm_joint_R__2_:'Right elbow',Skeleton_arm_joint_R__3_:'Right wrist',Skeleton_arm_joint_L__4_:'Left shoulder',Skeleton_arm_joint_L__3_:'Left elbow',Skeleton_arm_joint_L__2_:'Left wrist',
 leg_joint_R_1:'Right hip',leg_joint_R_2:'Right knee',leg_joint_R_3:'Right ankle',leg_joint_R_5:'Right foot',leg_joint_L_1:'Left hip',leg_joint_L_2:'Left knee',leg_joint_L_3:'Left ankle',leg_joint_L_5:'Left foot'};
let drag=null,detailPreview=null,previewRevision=0,previewPending=false;
let shoulderAssist=null,shoulderSurface=null,rigAdapter=null,canonicalPoseFrames=null;
const hairReliefCache=new WeakMap();
const defaultHairRelief=.12;
let glbAppearance={clay:false,relief:.15},glbMaterials=new Map(),glbHeightCache=new WeakMap(),glbMaterialEditor=createImportedMaterialEditor();
let model,kind='makehuman',joints=[],selected=null,accessories=[],activeAccessory=null,glbData=null,busy=false,loading=false;
let importedInfluencingBones=new Set();
const rad=T.MathUtils.degToRad, v=new T.Vector3();
const msg=x=>$('status').textContent=x;
const viewportMaterials=createViewportMaterials();
const viewportOptions={normalMaps:true,bumpMaps:true,lighting:true};
const diagnosticInputs=[...document.querySelectorAll('[data-viewport-material]')];
for(const input of diagnosticInputs)input.onchange=()=>{
 const key=input.dataset.viewportMaterial;
 viewportOptions[key]=input.checked;
 for(const other of diagnosticInputs)if(other.dataset.viewportMaterial===key)other.checked=input.checked;
};
function renderViewport(afterRender){
 return viewportMaterials.render([root,detailPreview],viewportOptions,()=>{
  renderer.render(scene,camera);
  return afterRender?.();
 });
}
const modelInspector=createModelInspector({
 panel:$('model-inspector'),scene,materialFor:o=>glbMaterials.get(o)?.original||o.material,
 onViewChange:()=>clearDetailPreview(),
 materialEditor:()=>glbMaterialEditor,
 onMaterialChange:()=>{clearDetailPreview();if(extraction)refreshReferenceMaterials();},
 onSelectBone:bone=>{const j=joints.find(j=>j.object===bone);if(j){if(!jointInView(j)){$('pose-bone-filter').value=importedInfluencingBones.has(j.object)?'influencing':'all';}select(j);}},
 onDownload:downloadInspectedMeshes,
 captureFrame:()=>renderViewport(()=>({
  list:renderer.renderLists.get(scene,0),sortObjects:renderer.sortObjects,
  viewportMaterials:new Map([...glbMaterials.keys()].map(mesh=>[mesh,mesh.material])),
  camera:{position:camera.getWorldPosition(new T.Vector3()).toArray(),quaternion:camera.getWorldQuaternion(new T.Quaternion()).toArray(),near:camera.near,far:camera.far}
 })),
 onDownloadReport:report=>download(JSON.stringify(report,null,2),'poser-render-report.json','application/json')
});
function disposable(o){o.traverse(n=>{if(n.isMesh)n.geometry.dispose()});}
function bound(){
 root.updateMatrixWorld(true);
 if(!bodyRig?.headMask&&!bodyRig?.garmentMask&&!activeTopology())return new T.Box3().setFromObject(root,true);
 // The masked skin retains its original vertex IDs for morphing and UVs.
 // Exclude unused masked vertices from bounds (and therefore framing).
 const box=new T.Box3(),point=new T.Vector3();
 root.traverse(o=>{
  if(!o.isMesh||hiddenBody(o)||(o===bodyRig.topologyMesh&&!activeTopology())||(o.userData.facialHair&&!o.visible))return;
  const ids=o===bodyRig.mesh?(bodyRig.garmentMask||bodyRig.headMask)?.used:null;
  if(ids){for(const i of ids)box.expandByPoint(o.getVertexPosition(i,point).applyMatrix4(o.matrixWorld));}
  else for(let i=0;i<o.geometry.attributes.position.count;i++)box.expandByPoint(o.getVertexPosition(i,point).applyMatrix4(o.matrixWorld));
 });
 return box;
}
function num(id){const e=$(id);return Math.max(Number(e.min),Math.min(Number(e.max),Number(e.value)||Number(e.min)));}
function printSettings(){return {height:num('height'),diameter:num('diameter'),thickness:num('thickness'),base:$('base').checked,repair:$('repair').checked,voxel:num('voxel'),quality:Number($('quality').value)};}
function activeTopology(){return bodyRig?.topologyMesh?.visible?bodyRig.topologyMesh:null;}
function hiddenBody(o){return !!activeTopology()&&o===bodyRig.mesh;}
function isBodySurface(o){return o===(activeTopology()||bodyRig?.mesh);}
function syncTopology(){
 const rig=bodyRig;if(!rig)return;
 const blocked=!!(rig.headMask||rig.garmentMask);
 for(const mesh of Object.values(rig.facialHair))mesh.visible=!rig.headMask;
 if(rig.topologyMesh)rig.topologyMesh.visible=!blocked;
 if(activeTopology())rig.mesh.layers.disable(0);else rig.mesh.layers.enable(0);
 $('topology-note').textContent=rig.topologyMesh&&blocked?'Original HM08 is temporarily used for body masks / replacement heads.':'';
}
const defaultTopology='hm08_detailed',defaultMuscleLayer=100;
let topologyRequest=0;
function renderTopology(){
 $('topology-control').hidden=!bodyRig;
 $('topology-select').replaceChildren(...Object.entries(topologies).map(([id,name])=>new Option(name,id)));
 $('topology-select').value=bodyRig?.topologyId||'';
 $('topology-note').textContent='';
}
async function chooseTopology(id){
 const rig=bodyRig,request=++topologyRequest;
 if(!rig||!Object.hasOwn(topologies,id))return;
 try{
  const data=id?await loadTopology(id):null;
  if(rig!==bodyRig||request!==topologyRequest)return;
  const next=data?createTopology(rig,id,data):null;
  if(rig.topologyMesh){rig.topologyMesh.removeFromParent();rig.topologyMesh.geometry.dispose();}
  rig.topologyMesh=next;rig.topologyId=id;
  if(next)rig.mesh.add(next);
  shapeBody(rig.values);
  $('topology-select').value=id;applyAppearance();align();
  msg('Topology: '+topologies[id]);
 }catch(e){
  if(rig===bodyRig&&request===topologyRequest){$('topology-select').value=rig.topologyId||'';msg(e.message);}
  console.error(e);
 }
}
$('topology-select').onchange=()=>chooseTopology($('topology-select').value);
function shoulderMeshes(){return bodyRig?[bodyRig.mesh,...(bodyRig.topologyMesh?[bodyRig.topologyMesh]:[]),...accessories.filter(a=>a.source).map(a=>a.mesh)]:[];}
function refreshShoulderSurface(){
 if(!shoulderSurface)return;
 root.updateMatrixWorld(true);
 shoulderSurface.update(shoulderMeshes(),$('shoulder-assist').checked);
}
function align(){
 if(!model)return;
 syncTopology();
 refreshShoulderSurface();
 clearDetailPreview();
 const s=printSettings(),k=1.7/s.height;
 if(bodyRig){const ratio=activeTopology()?activeTopology().geometry.boundingBox.getSize(new T.Vector3()).y/bodyRig.baseHeight:bodyRig.heightRatio;$('standing-height').textContent='Standing height without base: '+(s.height*ratio).toFixed(1)+' mm';}
 base.visible=s.base;base.scale.set(s.diameter*k/2,s.thickness*k,s.diameter*k/2);base.position.y=s.thickness*k/2;
 root.position.y=0;const b=bound();root.position.y=(s.base?s.thickness*k-.015:0)-b.min.y;root.updateMatrixWorld(true);
 updateHandles();refreshAccessoryOffsets();refreshHandControls();modelInspector.updateHighlight();
 if(extraction){
  if(root.quaternion.angleTo(new T.Quaternion())>1e-7||joints.some(j=>j.values.some(v=>Math.abs(v)>.001)))stopExtraction('Clothing fitting closed: return to the neutral source pose to continue.');
  else refreshExtraction(true);
 }
}
function frame(){
 // Clear any residual camera motion before framing a newly selected model.
 const damping=orbit.enableDamping;orbit.enableDamping=false;orbit.update();orbit.enableDamping=damping;
 const b=bound();if(base.visible)b.expandByObject(base);const center=b.getCenter(new T.Vector3()),size=b.getSize(new T.Vector3());
 orbit.target.copy(center);const d=Math.max(size.y,size.x/Math.max(camera.aspect,.3),size.z,1)*2.5;
 camera.position.copy(center).add(new T.Vector3(d*.45,d*.2,d));orbit.update();
}
new ResizeObserver(()=>{const w=vp.clientWidth,h=vp.clientHeight;if(!w||!h)return;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();}).observe(vp);
renderer.setAnimationLoop(()=>{orbit.update();if(drag?.moved)solveDrag();renderViewport();});
// A joint is the pivot at one end of a body part. Select and highlight the
// part controlled by that pivot, rather than using the pivot itself as a target.
const limbParts={shoulder:'upper arm',elbow:'forearm',wrist:'hand',hip:'upper leg',knee:'lower leg',ankle:'foot'};
function partName(j){
 const m=j.label.match(/^(Left|Right) (.+)$/);
 return m&&limbParts[m[2]]?m[1]+' '+limbParts[m[2]]:j.label;
}
function select(j){
 selected=j;if(j&&!j.whole)chooseSlot(slotFor(j),j);renderJoints();renderSliders();syncAxisOptions();
 modelInspector.setPoseBone(j?.object?.isBone?j.object:null);
 if(model)model.traverseVisible(o=>{if(o.isMesh&&!o.isSkinnedMesh&&!o.userData.catalog&&!o.userData.equipmentColor&&!glbMaterials.has(o))o.material=jointAncestor(o)===j?selectedClay:clay;});
 updateHandles();
}
function jointInView(j){
 if(kind!=='glb')return true;
 const mode=$('pose-bone-filter').value;
 return mode==='all'||mode==='anatomical'&&!!j.adapterFrame||
  mode==='influencing'&&importedInfluencingBones.has(j.object);
}
function viewJoints(){return joints.filter(jointInView);}
function updateBoneFilter(){
 finishDrag();
 const visible=viewJoints();
 if((selected&&!selected.whole&&!visible.includes(selected))||(!selected&&visible.length))
  select(visible.find(j=>j.label==='Hips')||visible[0]||wholeControl);
 else{renderJoints();updateHandles();}
}
$('pose-bone-filter').onchange=updateBoneFilter;
function renderJoints(){
 const list=$('joints'),wasOpen=list.querySelector('details')?.open,visible=viewJoints();
 if(kind==='glb')$('pose-bone-count').textContent=visible.length+' of '+joints.length+' bones shown'+(visible.length?'':' · choose All bones to inspect controls');
 function button(j){
  const b=document.createElement('button');b.textContent=partName(j);b.title=j.label;b.setAttribute('aria-label',j.label===partName(j)?j.label:partName(j)+' ('+j.label+')');
  if(partName(j)!==j.label){const detail=document.createElement('small');detail.textContent=j.label.split(' ').slice(1).join(' ');b.append(detail);}
  b.classList.toggle('active',j===selected);if(j.whole)b.classList.add('whole-control');b.setAttribute('aria-pressed',String(j===selected));b.onclick=()=>select(j);return b;
 }
 if(!rigAdapter){list.replaceChildren(button(wholeControl),...visible.map(button));return;}
 list.replaceChildren(button(wholeControl),...visible.filter(j=>j.adapterFrame).map(button));
 const extras=visible.filter(j=>!j.adapterFrame);
 if(extras.length&&rigAdapter?.id==='genesis9-v1'){
  const groups=new Map();
  for(const j of extras){
   const key=(j.object.userData.name||j.object.name).toLowerCase();
   const group=/toe|metatarsal/.test(key)?'Feet':/metacarpal|thumb|index|pinky|ring|_mid[123]/.test(key)?'Hands':
    /face|brow|squint|cheek|nostril|orbital|eyelid|lip|_ear|_eye|jaw|teeth|tongue|chin/.test(key)?'Face':
    /twist|jgl|pectoral/.test(key)?'Advanced deformation':'Other bones';
   if(!groups.has(group))groups.set(group,[]);groups.get(group).push(j);
  }
  for(const [name,items] of groups){
   const details=document.createElement('details'),summary=document.createElement('summary'),group=document.createElement('div');
   summary.textContent=name;group.className='extra-joints';group.append(...items.map(button));
   details.open=items.includes(selected);details.append(summary,group);list.append(details);
  }
 }else if(extras.length){
  const details=document.createElement('details'),summary=document.createElement('summary'),group=document.createElement('div');
  summary.textContent='Additional bones';group.className='extra-joints';group.append(...extras.map(button));
  details.open=!!wasOpen||extras.includes(selected);details.append(summary,group);list.append(details);
 }
}
const handleGeo=new T.SphereGeometry(.025,16,12);
const handleMat=new T.MeshBasicMaterial({color:0xe0b67e,depthTest:false,transparent:true,opacity:.8});
const activeMat=new T.MeshBasicMaterial({color:0x79e1ff,depthTest:false});
// Midpoint of the bone/segment, expressed in the controlling joint's local
// space. This gives a non-zero lever arm when rotating at the knee or elbow.
function segmentPoint(j){
 return j.target.localToWorld(j.handleLocal.clone());
}
function setupSegment(j){
 const pivot=j.target.getWorldPosition(new T.Vector3());
 let end=null;
 const nextPart={shoulder:'elbow',elbow:'wrist',hip:'knee',knee:'ankle'};
 const m=j.label.match(/^(Left|Right) (.+)$/);
 if(m&&nextPart[m[2]]){
  const child=joints.find(k=>k.label===m[1]+' '+nextPart[m[2]]);
  if(child)end=child.target.getWorldPosition(new T.Vector3());
 }
 if(!end&&m&&m[2]==='wrist'){
  const finger=j.mannequin?model[j.id[0]+'_finger_2']:joints.find(k=>k.label===m[1]+' middle 1')?.target;
  if(finger)end=finger.getWorldPosition(new T.Vector3());
 }
 if(!end&&!j.mannequin){
  const child=j.target.children.find(o=>o.isBone&&o.position.lengthSq()>1e-8);
  if(child)end=child.getWorldPosition(new T.Vector3());
 }
 // Terminal mannequin parts can be grabbed by their surface; use the image
 // centre for the handle if the part has no next joint.
 if(!end&&j.mannequin&&j.object.image){
  const b=new T.Box3().setFromObject(j.object.image,true);
  if(!b.isEmpty())end=b.getCenter(new T.Vector3()).multiplyScalar(2).sub(pivot);
 }
 j.handleLocal=j.target.worldToLocal(end?pivot.clone().lerp(end,.5):pivot);
}
function updateHandles(){
 handles.visible=$('markers').checked&&!detailPreview&&!extraction;
 for(const p of handles.children){
  const j=p.userData.joint,mode=$('pose-bone-filter').value;
  p.visible=jointInView(j)&&(j===selected||(kind==='glb'&&mode!=='anatomical')||
   (!j.id.endsWith('fingers')&&(kind!=='makehuman'&&!rigAdapter||!j.id.startsWith('finger'))&&(!rigAdapter||j.adapterFrame)));
  if(p.visible){p.position.copy(segmentPoint(j));p.material=j===selected?activeMat:handleMat;}
 }
}
function slider(container,label,value,min,max,step,fn){
 const row=document.createElement('div');row.className='joint-row';const l=document.createElement('span'),out=document.createElement('output');l.textContent=label;out.textContent=Number(value).toFixed(step<1?2:0);row.append(l,out);
 const el=document.createElement('input');el.type='range';el.min=min;el.max=max;el.step=step;el.value=value;el.setAttribute('aria-label',label);
 el.oninput=()=>{out.textContent=el.value;fn(Number(el.value));};container.append(row,el);return {el,out};
}
function renderSliders(){
 const box=$('sliders');box.replaceChildren();$('joint-name').textContent=selected?partName(selected):'';
 if(!selected)return;
 const j=selected;
 $('reset-joint').textContent=j.whole?'Reset orientation':'Reset part';
 j.axes.forEach((axis,i)=>{const [min,max]=angleRange(j,i);slider(box,axis[0].toUpperCase()+axis.slice(1),j.values[i],min,max,1,val=>{setDragAngle(j,i,val);syncJoint(j);refreshSliders();align();});});
 if(extraction)for(const el of box.querySelectorAll('input'))el.disabled=true;
}
function apply(j){
 if(j.whole){j.object.quaternion.setFromEuler(new T.Euler(...j.values.map(rad),'XYZ'));return;}
 if(j.mannequin){const prior=snapshot(j);j.axes.forEach((axis,i)=>{j.object[axis]=angleLimit(j,i,j.values[i]);});if(!constrainMannequinAngles(j))restore(prior);syncJoint(j);}
 else if(!shoulderAssist?.apply(j,$('shoulder-assist').checked)){
  const delta=new T.Quaternion().setFromEuler(new T.Euler(...j.values.map(rad),'XYZ'));
  if(j.adapterFrame)j.object.quaternion.copy(adaptedRotation(j.rest,j.adapterFrame,delta));
  else j.object.quaternion.copy(j.rest).multiply(delta);
  if(rigAdapter?.twists?.length)applyRigTwists(j,joints,rigAdapter);
 }
}
// The upstream joint setters rotate about anatomical axes, changing Euler order.
// Keep the actual orientation for drag trials and reset; do not reapply all axes per trial.
function affected(j){
 if(!j.mannequin)return shoulderAssist?.affected(j)||[j.object,...(rigAdapter?.twists||[]).filter(t=>t.driver===j.object||t.targets.some(x=>x.bone===j.object)).flatMap(t=>t.targets.map(x=>x.bone)).filter(b=>b!==j.object)];
 if(j.id==='head')return [j.object,j.object.parentJoint];
 if(j.id.endsWith('fingers'))return Array.from({length:5},(_,i)=>j.object['finger_'+i]).flatMap(f=>[f,f.mid,f.tip]);
 return [j.object];
}
function snapshot(j){return affected(j).map(o=>[o,o.quaternion.clone()]);}
function restore(state){for(const [o,q] of state)o.quaternion.copy(q);}
function mannequinAngle(j,axis){
 return Number(j.object[axis])||0;
}
function syncJoint(j){if(j.mannequin)j.values=j.axes.map(a=>mannequinAngle(j,a));}
function refreshSliders(){
 refreshHandControls();
 if(!selected)return;
 const box=$('sliders'),inputs=box.querySelectorAll('input'),outputs=box.querySelectorAll('output');
 selected.values.forEach((value,i)=>{if(inputs[i])inputs[i].value=value;if(outputs[i])outputs[i].textContent=Math.round(value);});
}
function resetJoint(j){j.values=[...j.initial];if(j.mannequin){restore(j.initialRotation);syncJoint(j);}else apply(j);}
function setupJoints(adapter){
 rigAdapter=adapter;
 importedInfluencingBones=kind==='glb'?modelInspector.influencingBones():new Set();
 $('imported-bone-controls').hidden=kind!=='glb';
 const filter=$('pose-bone-filter');
 filter.replaceChildren(...(rigAdapter?[new Option('Mapped anatomy','anatomical')]:[]),
  new Option('Influencing geometry','influencing'),new Option('All bones','all'));
 filter.value=rigAdapter?'anatomical':'influencing';
 if(kind==='male'||kind==='female'||kind==='child'){
  joints=mannequinJoints.map(([id,label,axes])=>{let object=model[id];axes=axes.split(' ');const values=axes.map(a=>Number(object[a])||0);return {id,label,object,target:id.endsWith('fingers')?model[id[0]+'_wrist']:object,axes,values,initial:[...values],mannequin:true};});
 }else{
  const reserved=new Set(rigAdapter?[...rigAdapter.byBone.values()].map(j=>j.id):[]);
  joints=[];model.traverse(o=>{if(o.isBone&&(kind!=='makehuman'||Object.hasOwn(humanNames,o.userData.name||o.name))){
   const mapped=rigAdapter?.byBone.get(o);let id=mapped?.id||(kind==='makehuman'?o.userData.name:o.name)||'bone-'+joints.length;
   // A disconnected rig may have its own "head" etc. Do not let a native
   // extra collide with a canonical control's project/attachment ID.
   if(rigAdapter&&!mapped){
    const raw=id;let suffix=0;
    while(reserved.has(id)){id='native:'+raw+(suffix?':'+suffix:'');suffix++;}
    reserved.add(id);
   }
   const label=mapped?(humanNames[id]||({ 'toe.L':'Left toes','toe.R':'Right toes' })[id]):(kind==='makehuman'?humanNames[o.userData.name||o.name]:cesiumNames[o.name]);
   joints.push({id,label:label||o.name||'Bone '+(joints.length+1),object:o,target:o,axes:['X rotation','Y rotation','Z rotation'],values:[0,0,0],initial:[0,0,0],rest:o.quaternion.clone(),adapterFrame:mapped?.frame});
  }});
 }
 for(const j of joints)if(j.mannequin)j.initialRotation=snapshot(j);
 if(kind==='makehuman'||rigAdapter){
  const order=[...Object.values(humanNames),'Left toes','Right toes'];
  const rank=j=>order.includes(j.label)?order.indexOf(j.label):order.length;
  joints.sort((a,b)=>rank(a)-rank(b));
 }
 shoulderAssist=bodyRig?createShoulderAssist(bodyRig,joints):null;
 shoulderSurface=bodyRig?createShoulderSurface(bodyRig,smoothSkinNormals):null;
 $('shoulder-assist-label').hidden=!shoulderAssist;
 $('shoulder-assist').checked=true;
 root.updateMatrixWorld(true);
 handles.clear();for(const j of joints){setupSegment(j);const p=new T.Mesh(handleGeo,handleMat);p.renderOrder=100;p.userData.joint=j;handles.add(p);}
 const visible=viewJoints();
 select(visible.find(j=>j.label==='Hips')||visible[0]||wholeControl);
 if(!visible.length)chooseSlot('Head');
}
function b64(buffer){const bytes=new Uint8Array(buffer);let s='';for(let i=0;i<bytes.length;i+=32768)s+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(s);}
function unb64(str){return Uint8Array.from(atob(str),c=>c.charCodeAt(0)).buffer;}
// MakeHuman offsets are in bind space. Keep immutable source data so edits
// are independent of slider order and of the character's current pose.
const shapeFields = [
 ['gender','Gender','Feminine','Masculine'],
 ['build','Build','Thin','Heavy'],
 ['muscle','Muscularity','Slender','Muscular'],
 ['stature','Height','Short','Tall'],
 ['age','Age','Young adult','Elderly'],
 ['hero','Proportions','Realistic','Heroic'],
 ['ears','Ear shape','Round','Pointed'],
 ['abs','Abdominal definition','Original','Defined']
];
const bodyPresets = {
 Human:    [50,50,50,50, 0, 0,  0, 0],
 Elf:      [40,29,43,77, 0,25,100, 0],
 Dwarf:    [70,78,78, 9,40,60,  0, 0],
 Halfling: [45,62,32, 0, 5, 0, 38, 0],
 Orc:      [82,70,98,69,15,96, 70, 0]
};
let bodyRig=null,shapePack,detailPack,extraction=null,importedShapes=createImportedShapes(null),registeredShape=null;
async function loadShapeRig(scene){
 if(!shapePack){
  const response=await fetch('vendor/bundled/shapes-v2.bin');
  if(!response.ok)throw Error('MakeHuman shapes missing. Update the bundled files with git pull.');
  shapePack=await response.arrayBuffer();
 }
 await loadMuscleBulk();
 let mesh;
 scene.traverse(o=>{if(o.isSkinnedMesh)mesh=o;});
 scene.updateMatrixWorld(true);
 const offset=new DataView(shapePack).getUint32(0,true);
 const {count,bones,targets,skin,nearest,tights}=JSON.parse(new TextDecoder().decode(new Uint8Array(shapePack,4,offset)));
 const keys=new Int32Array(shapePack,4+offset,count*3),lookup=new Map();
 for(const i of skin)lookup.set(keys.subarray(i*3,i*3+3).join(','),i);
 const pos=mesh.geometry.attributes.position;
 const key=p=>p.toArray().map(x=>Math.round(x*100000)).join(',');
 let indices=Array.from({length:pos.count},(_,i)=>lookup.get(key(new T.Vector3().fromBufferAttribute(pos,i))));
 const pivots=mesh.skeleton.bones.map(bone=>({
  bone,index:bones.indexOf(bone.userData.name||bone.name),
  position:bone.position.clone(),rotation:bone.quaternion.clone(),
  world:bone.getWorldPosition(new T.Vector3()),
  inverseParent:new T.Matrix3().setFromMatrix4(bone.parent.matrixWorld.clone().invert())
 }));
 if(indices.includes(undefined)||pivots.some(p=>p.index<0))throw Error('Shape pack does not match MakeHuman rig.');
 let skinSupported=false;
 try{indices=await addSkinUV(mesh,indices);skinSupported=true;}catch(e){console.warn(e.message);}
 const original=mesh.geometry.attributes.position.array.slice();
 const length=(count+bones.length)*3;
 const deltas=Object.fromEntries(targets.map((name,i)=>[name,
  new Int16Array(shapePack,4+offset+keys.byteLength+i*length*2,length)]));
 mesh.geometry.computeBoundingBox();
 const baseHeight=mesh.geometry.boundingBox.getSize(new T.Vector3()).y;
 detailPack ||= await loadDetails(count,bones.length);
 const base=Float32Array.from(keys,x=>x/100000),skinIndex=[];
 indices.forEach((id,i)=>skinIndex[id]=i);
 const rig={mesh,skinSupported,appearance:{skin:'',clay:false,eye:defaultEye,hair:defaultHairColor,eyebrows:'',eyelashes:'',eyebrowColor:null,eyelashColor:null},facialHair:{},facialHairRequests:{},details:detailPack,detailValues:{},base,points:base.slice(),skinIndex,nearest,tights,original,indices,restIndex:mesh.geometry.index,restGroups:mesh.geometry.groups.map(g=>({...g})),pivots,deltas,count,baseHeight,heightRatio:1,values:[...bodyPresets.Human]};
 restFrames(rig);canonicalPoseFrames ||= new Map([...rig.frames].map(([id,m])=>[id,m.clone()]));rig.neutralHeadFrame=rig.frames.get('head').clone();return rig;
}

let musclePack,muscleBulk;
async function loadMuscleBulk(){
 if(muscleBulk)return;
 const response=await fetch('vendor/bundled/muscle-bulk-v1.bin');
 if(!response.ok)throw Error('Muscle bulk data missing. Update the bundled files with git pull.');
 const rows=new Int16Array(await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
 if(!rows.length||rows.length%4)throw Error('Invalid muscle bulk data');
 muscleBulk=rows;
}
function addMuscleBulk(details,muscle,count){
 const strength=(2*muscle-1)/100000;
 if(!strength)return;
 for(let i=0;i<muscleBulk.length;i+=4){
  const id=muscleBulk[i];if(id<0||id>=count)throw Error('Invalid muscle bulk vertex');
  for(let k=0;k<3;k++)details[3*id+k]+=muscleBulk[i+1+k]*strength;
 }
}
async function loadMuscleLayer(count){
 if(musclePack)return;
 const response=await fetch('vendor/bundled/muscle-layer-v1.bin');
 if(!response.ok)throw Error('Muscle layer unavailable');
 const rows=new Int16Array(await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
 if(!rows.length||rows.length%13)throw Error('Invalid muscle layer');
 for(let i=0;i<rows.length;i+=13)if(rows[i]<0||rows[i]>=count)throw Error('Invalid muscle vertex');
 musclePack=rows;
}
function addMuscleLayer(details,rig,gender,build,muscle){
 // Each record stores a vertex and two (relief, shoulder correction) pairs.
 const female=rig.topologyId==='female_muscle_13442',male=rig.topologyId==='male_muscle_13290';
 const sculpted=female||male;
 const mix=male?1:female?0:gender;
 const strength=rig.muscleLayer/100/100000;
 const relief=sculpted?0:strength*.8*(1-.7*T.MathUtils.smoothstep(build,.5,1));
 // On a sculpted proxy only repair its own shoulder, independent of Build.
 const correction=sculpted?strength:0;
 for(let i=0;i<musclePack.length;i+=13){
  const offset=3*musclePack[i];
  for(let k=0;k<3;k++){
   const j=i+1+k;
   details[offset+k]+=relief*((1-mix)*musclePack[j]+mix*musclePack[j+6])
    +correction*((1-mix)*musclePack[j+3]+mix*musclePack[j+9]);
  }
 }
}
function shapeTransform(rig,values,detailValues=rig.detailValues){
 const {pivots,deltas,count}=rig;
 const [gender,build,muscle,stature,age,hero,ears,abs=0]=values.map(x=>x/100);
 const layers=[],elasticLayers=[];
 function add(name,weight){
  if(!weight)return;
  const layer=[deltas[name],weight/100000];
  layers.push(layer);
  // Preserve the reference anatomy while relaxing changes relative to it.
  if(/weight$|muscle$|ideal$/.test(name))elasticLayers.push(layer);
 }
 // At the middle of the gender slider preserve the original neutral mesh.
 for(const sex of ['male','female']){
  const fraction=sex==='male'?gender:1-gender;
  add(sex+'young',Math.max(0,2*fraction-1)*(1-age));
  add(sex+'old',fraction*age);
  add(sex+(build<.5?'min':'max')+'weight',fraction*Math.abs(2*build-1));
  add(sex+'ideal',fraction*hero);
 }
 add('ears',ears);
 const details=shapeDetailOffsets(rig.details,detailValues,(count+pivots.length)*3,breastDistanceId);
 if(rig.muscleLayer)addMuscleLayer(details,rig,gender,build,muscle);
 // The rounded abdominal envelopes already span neighbouring vertices.
 // Diffusing them again erases the separation between muscle rows.
 if(rig.elasticity)softenShape(rig,elasticLayers,details);
 addMuscleBulk(details,muscle,count);
 if(abs){
  const [low,high]=abdominalProfiles(rig),[lean,strong]=abdominalWeights(build,muscle,abs);
  for(let i=0;i<low.length;i++)details[i]+=lean*low[i]+strong*high[i];
 }
 // HM08's posterior crease is a geometric discontinuity of the shaped
 // surface. The muscle proxies have their own sculpted contours; do not
 // propagate this topology-specific relaxation into them or registered GLBs.
 if(rig===bodyRig&&(!rig.topologyId||rig.topologyId==='hm08_detailed')){
  const sculptStrength=Math.max((rig.muscleLayer||0)/100,Math.max(0,2*muscle-1));
  relaxPosteriorShoulder(rig,layers,details,sculptStrength);
  relaxShoulderContours(rig,layers,details,sculptStrength);
  relaxMedialScapula(rig,layers,details,sculptStrength);
  relaxFace(rig,layers,details);
  relaxFaceTransitions(rig,layers,details);
  relaxNasalBridge(rig,layers,details);
 }
 const breastDistance=detailValues[breastDistanceId]||0,breastSize=detailValues['breast/breast-size']||0;
 stabilizeBreastGrowth(rig,layers,details,breastDistance,gender,!!rig.mesh,breastSize);
 moveBreastMass(rig,layers,details,breastDistance,gender,!!rig.mesh,breastSize);
 // Add the underlying chest wall after breast-specific transport so breast
 // distance does not rotate the pectoral muscle itself around the rib cage.
 if(rig===bodyRig&&rig.topologyId===defaultTopology)addPectoralBulk(rig,details,muscle);
 const height=2*stature-1;
 function deform(point,index){
  const i=index*3;
  for(const [delta,w] of layers){
   point.x+=delta[i]*w;point.y+=delta[i+1]*w;point.z+=delta[i+2]*w;
  }
  point.x+=details[i];point.y+=details[i+1];point.z+=details[i+2];
  // Shorten the legs more than the trunk. Leave head and foot height alone.
  const y=point.y,legs=T.MathUtils.clamp(y,-.73,0),torso=T.MathUtils.clamp(y,0,.58);
  point.y+=height*(legs*.40+torso*.18);
  const shoulders=T.MathUtils.smoothstep(y,0,.42)*(1-T.MathUtils.smoothstep(y,.51,.68));
  point.x*=1+hero*.19*shoulders;
  point.z*=1+hero*.10*shoulders;
  return point;
 }
 return roundEarContours(rig,fitEyeSize(rig,deform),ears);
}
function deformShape(rig,values){
 const {mesh,original,indices,pivots,count}=rig;
 rig.values=values.slice();
 const deform=shapeTransform(rig,values);
 const point=new T.Vector3(),g=mesh.geometry,pos=g.attributes.position;
 for(let i=0;i<count;i++)deform(point.fromArray(rig.base,i*3),i).toArray(rig.points,i*3);
 for(const p of pivots)p.morphed=deform(p.world.clone(),count+p.index);
 const fair=rig===bodyRig&&(!rig.topologyId||rig.topologyId===defaultTopology);
 if(fair)fairBody(rig);else rig.bodyFairNormals=null;
 for(let i=0;i<indices.length;i++){
  if(fair)point.fromArray(rig.points,indices[i]*3);
  else deform(point.fromArray(original,i*3),indices[i]);
  pos.setXYZ(i,point.x,point.y,point.z);
 }
 updateNeckExtension(rig);
 pos.needsUpdate=true;smoothSkinNormals(g);g.computeBoundingBox();g.computeBoundingSphere();
 rig.heightRatio=g.boundingBox.getSize(point).y/rig.baseHeight;
 return deform;
}
function shapeBody(values){
 for(const mesh of shoulderMeshes())shoulderSurface?.restore(mesh);
 const deform=deformShape(bodyRig,values),{mesh,pivots,count}=bodyRig;
 bodyRig.topologyMesh?.userData.fitTopology();
 for(const hair of Object.values(bodyRig.facialHair))hair.userData.fitFacialHair();
 for(const a of accessories)if(a.source)a.mesh.userData.fit(a.clearance,a.thickness);
 // Move each pivot by its displacement relative to its parent's, then
 // rebind in the neutral pose before restoring the user's joint rotations.
 const shifts=new Map();
 for(const p of pivots)shifts.set(p.bone,deform(p.world.clone(),count+p.index).sub(p.world));
 const rotations=pivots.map(p=>p.bone.quaternion.clone());
 for(const p of pivots){
  const delta=shifts.get(p.bone).clone(),parent=shifts.get(p.bone.parent);
  if(parent)delta.sub(parent);
  p.bone.position.copy(p.position).add(delta.applyMatrix3(p.inverseParent));
  p.bone.quaternion.copy(p.rotation);
 }
 root.updateMatrixWorld(true);
 const bind=mesh.matrixWorld.clone().multiply(mesh.bindMatrix.clone().invert());
 mesh.skeleton.calculateInverses();
 for(const m of mesh.skeleton.boneInverses)m.multiply(bind);
 restFrames(bodyRig);
 for(const a of accessories){if(a.catalog)refitItem(a);else if(a.replacement==='Head')updateAccessory(a);}
 for(const j of joints)setupSegment(j);
 pivots.forEach((p,i)=>p.bone.quaternion.copy(rotations[i]));
 shoulderAssist=createShoulderAssist(bodyRig,joints);
 shoulderAssist?.applyAll($('shoulder-assist').checked);
 align();
}
function shapeSubsection(container,label){
 const details=document.createElement('details'),summary=document.createElement('summary');
 summary.textContent=label;details.append(summary);container.append(details);return details;
}
// Use the same macro slider labels and endpoints for both character paths.
function commonShapeField(box,field,value,change){
 const [key,label,low,high]=field,wrapper=document.createElement('div');
 const {el}=slider(wrapper,label,value,0,100,1,change);
 el.id='shape-'+key;el.setAttribute('aria-description',low+' to '+high);
 const ends=document.createElement('div');ends.className='shape-ends';
 for(const caption of [low,high]){const span=document.createElement('span');span.textContent=caption;ends.append(span);}
 wrapper.append(ends);box.append(wrapper);
}
// Reuse the native shape evaluator. Subtract the three already-transferred
// controls to preserve their seam smoothing and existing project geometry.
function importedBodyEditor(reference,alignment,controller,record){
 const {base,indices,deltas,count,details}=reference;
 const rig={base,indices,deltas,count,details,pivots:{length:reference.pivots.length},detailValues:{},values:[]};
 for(const [id,value] of Object.entries(record.details||{})){
  const field=details.fields.get(id);
  if(field&&Number.isFinite(value)&&value)rig.detailValues[id]=T.MathUtils.clamp(Math.round(value),field.min,100);
 }
 const common=shapeFields.map(([key])=>commonShapeKeys.includes(key));
 const field=new Float32Array(indices.length*3),fine=field.slice(),p=new T.Vector3(),q=new T.Vector3();
 const linears=alignment.linears;
 function edit(values){
  rig.values=values.slice();
  const macros=Object.fromEntries(shapeFields.map(([key],i)=>[key,values[i]]));
  const baseline=values.map((v,i)=>common[i]?v:bodyPresets.Human[i]);
  if(!Object.keys(rig.detailValues).length&&values.every((v,i)=>v===baseline[i])){
   controller.set(macros);return;
  }
  // Separate broad and fine changes so crossing gender 50 cannot
  // abruptly change the smoothing of an existing regional adjustment.
  const broad=values.some((v,i)=>v!==baseline[i]);
  const full=shapeTransform(rig,values),original=shapeTransform(rig,baseline,{});
  const coarse=broad&&Object.keys(rig.detailValues).length?shapeTransform(rig,values,{}):null;
  const t=new T.Vector3();
  for(let i=0;i<indices.length;i++){
   const id=indices[i];p.fromArray(base,3*id);q.copy(p);
   if(coarse){
    coarse(t.copy(p),id);
    full(p,id).sub(t).applyMatrix3(linears[i]).toArray(fine,i*3);
    p.copy(t);
   }else full(p,id);
   p.sub(original(q,id)).applyMatrix3(linears[i]).toArray(field,i*3);
  }
  controller.set(macros,field,broad,coarse?fine:null);
 }
 edit(shapeFields.map(([key],i)=>Number.isFinite(record.values?.[key])?T.MathUtils.clamp(Math.round(record.values[key]),0,100):bodyPresets.Human[i]));
 const snapshot=controller.snapshot;
 controller.snapshot=()=>({...snapshot(),values:Object.fromEntries(shapeFields.map(([key],i)=>[key,rig.values[i]])),details:{...rig.detailValues}});
 return {rig,edit};
}
async function registerBody(record){
 if(loading||busy||extraction||!rigAdapter||registeredShape)throw Error('Return to the imported figure before registering the body.');
 const selectedModel=model,adapter=rigAdapter,candidates=registrationCandidates(model,adapter);
 if(record?.version!==1||!Array.isArray(record.body)||!Array.isArray(record.follow))throw Error('Invalid body registration.');
 const body=candidates.filter(c=>record.body.includes(c.id)),follow=candidates.filter(c=>record.follow.includes(c.id)&&!record.body.includes(c.id));
 if(!body.length)throw Error('Select at least one skinned body mesh.');
 if(body.length!==new Set(record.body).size||follow.length!==new Set(record.follow).size)throw Error('Saved registration mesh selection no longer matches the source.');
 if([...body,...follow].some(c=>c.mesh.geometry.morphAttributes.position?.length&&!c.mesh.geometry.morphTargetsRelative))throw Error('Absolute source morphs are unsupported; reimport with baked shape keys.');
 busy=true;let reference;
 try{
  finishDrag();clearDetailPreview();modelInspector.resetView();msg('Loading anatomical reference…');
  reference=(await gltfLoader().loadAsync('vendor/bundled/MakeHuman.glb')).scene;
  const rig=await loadShapeRig(reference);
  if(model!==selectedModel||rigAdapter!==adapter)throw Error('Character changed during registration.');
  msg('Registering anatomical surfaces…');
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  if(model!==selectedModel||rigAdapter!==adapter)throw Error('Character changed during registration.');
  const whole=root.quaternion.clone(),rotations=joints.map(j=>[j.object,j.object.quaternion.clone()]),native=importedShapes.snapshot();
  let records,alignment;
  try{
   // Always map to the original neutral import, not the current pose or
   // native morph overrides. Restore those exactly when computation ends.
   root.quaternion.identity();for(const j of joints)j.object.quaternion.copy(j.rest);
   importedShapes.reset();root.updateMatrixWorld(true);
   const bodyMeshes=new Set(body.map(c=>c.mesh));
   alignment=referenceAlignment(model,rig,{bodyMeshes,correctTorso:true});
   const fitted=fitReference(rig,alignment,body,adapter);
   const nearest=referenceSurface(rig,fitted),fields=[];
   for(const key of ['build','muscle'])for(const value of [0,100]){
    const values=bodyPresets.Human.slice();values[shapeFields.findIndex(f=>f[0]===key)]=value;deformShape(rig,values);
    fields.push(alignedDeltas(rig,alignment));
   }
   // Followers track bulk, without embossing abdominal grooves into clothing.
   const profiles=abdominalProfiles(rig).map(field=>alignedDeltas(rig,alignment,field));
   records=transferShapeFields(body,adapter,nearest,[...fields,...profiles],alignment.scale,true);
   for(const c of follow)records.push(...transferShapeFields([c],adapter,nearest,fields,alignment.scale,true));
   const matched=records.slice(0,body.length).reduce((n,r)=>n+r.matched,0);
   if(!matched)throw Error('No nearby anatomical surface correspondence; use a neutral standing figure and select its body.');
  }finally{
   root.quaternion.copy(whole);for(const [bone,q] of rotations)bone.quaternion.copy(q);
   importedShapes.restore(native);root.updateMatrixWorld(true);
  }
  registeredShape=createRegisteredShape(records,body.map(c=>c.id),follow.map(c=>c.id));
  registeredShape.editor=importedBodyEditor(rig,alignment,registeredShape,record);align();renderShape();
  msg('Body registered · shape controls ready');
 }finally{if(reference)disposable(reference);busy=false;}
}
function renderRegistration(box){
 if(!rigAdapter)return;
 if(registeredShape){
  const controller=registeredShape;
  const reset=document.createElement('button');reset.className='wide';reset.textContent='Reset body shape';
  reset.onclick=()=>{if(busy||loading)return;controller.editor.rig.detailValues={};controller.editor.edit(bodyPresets.Human);align();renderShape();};
  box.append(reset);
  const status=document.createElement('p');status.className='muted';
  const ids=controller.snapshot().body,body=controller.entries.filter(r=>ids.includes(r.id)),n=body.reduce((s,r)=>s+r.vertices,0),matched=body.reduce((s,r)=>s+r.matched,0);
  status.textContent=Math.round(100*matched/Math.max(1,n))+'% of selected body vertices matched within the anatomical search distance. Original materials and skinning retained.';box.append(status);
  const clear=document.createElement('button');clear.className='wide';clear.textContent='Clear body registration';
  clear.onclick=()=>{if(busy||loading)return;controller.dispose();registeredShape=null;align();renderShape();};box.append(clear);return;
 }
 const candidates=registrationCandidates(model,rigAdapter);
 if(!candidates.length)return;
 const panel=shapeSubsection(box,'Register body meshes');
 panel.id='body-registration';
 const note=document.createElement('p');note.className='muted';note.textContent='Choose bare body meshes. Clothing can follow the transferred shape but is excluded from the anatomical fit.';
 const visible=document.createElement('button');visible.className='wide';visible.textContent='Use visible meshes as body';
 const preview=document.createElement('label');preview.className='toggle';
 const check=document.createElement('input');check.type='checkbox';check.id='registration-preview';preview.append(check,'Preview body only');
 const list=document.createElement('div');list.className='registration-meshes';
 const status=document.createElement('p');status.className='muted';status.setAttribute('role','status');
 const submit=document.createElement('button');submit.className='wide primary';submit.textContent='Register selected body';
 const named=candidates.filter(c=>/\bbody\b|genesis.?9|genesis.?8|skin|flesh/i.test(c.name)&&!/cloth|shirt|trouser|boot|hair|eye|lash|brow|tear|mouth|teeth/i.test(c.name));
 const defaults=new Set((named.length?named:[candidates.slice().sort((a,b)=>b.vertices-a.vertices)[0]]).map(c=>c.id));
 const roles=new Map(candidates.map(c=>[c.id,defaults.has(c.id)?'body':'none'])),rows=[];
 renderMeshTree(list,buildMeshTree(model,candidates),{rowFor(node){
  const label=document.createElement('label'),text=document.createElement('span'),c=node.record;
  text.textContent=c?c.name+' #'+(c.id+1):node.name+' ('+node.records.length+')';
  text.title=c?c.vertices.toLocaleString()+' vertices':node.path;
  const role=document.createElement('select');
  if(c)role.dataset.registrationMesh=c.id;else role.dataset.registrationGroup=node.key;
  role.setAttribute('aria-label',node.name+(c?' registration role':' group registration role'));
  role.replaceChildren(new Option('Body','body'),new Option('Follow shape','follow'),new Option('Unchanged','none'));
  if(!c){const mixed=new Option('Mixed','mixed');mixed.disabled=true;role.append(mixed);}
  label.append(text,role);rows.push({node,role});
  role.onchange=()=>{for(const r of node.records)roles.set(r.id,role.value);refresh();};
  return label;
 }});
 function refresh(){
  for(const {node,role} of rows){
   const values=new Set(node.records.map(c=>roles.get(c.id)));role.value=values.size===1?[...values][0]:'mixed';
  }
  const body=candidates.filter(c=>roles.get(c.id)==='body');submit.disabled=!body.length;
  status.textContent=body.length+' body mesh'+(body.length===1?'':'es')+' selected';
  if(check.checked)modelInspector.previewSubset(body.map(c=>c.mesh));
 }
 check.onchange=()=>{if(check.checked)refresh();else modelInspector.clearSubsetPreview();};
 panel.ontoggle=()=>{if(!panel.open&&check.checked){check.checked=false;modelInspector.clearSubsetPreview();}};
 visible.onclick=()=>{
  for(const c of candidates)roles.set(c.id,c.mesh.layers.isEnabled(0)?'body':'none');
  refresh();
 };
 submit.onclick=async()=>{
  const body=candidates.filter(c=>roles.get(c.id)==='body').map(c=>c.id),follow=candidates.filter(c=>roles.get(c.id)==='follow').map(c=>c.id);
  submit.disabled=true;status.textContent='Registering…';
  try{await registerBody({version:1,body,follow,values:{}});}
  catch(e){status.textContent=e.message;msg(e.message);console.error(e);submit.disabled=false;}
 };
 panel.append(note,visible,preview,list,status,submit);refresh();
}
function renderImportedShape(box,advanced){
 const controller=importedShapes,fields=controller.fields;
 renderRegistration(box);
 $('shape-note').textContent=registeredShape?'Human resets the imported shape. Joint positions stay fixed, so large proportion changes can affect posing.':rigAdapter?'Register the bare body to enable presets and detailed body controls. Native shape keys are optional.':'This rig does not yet have a recognized anatomical mapping.';
 if(!fields.length){if(!rigAdapter)$('shape-note').textContent+=' No editable native shape keys.';return;}
 const nativePanel=shapeSubsection(advanced,'Detailed native adjustments');
 const filter=document.createElement('input');filter.type='search';filter.placeholder='Find morph…';filter.setAttribute('aria-label','Find morph');
 const reset=document.createElement('button');reset.className='wide';reset.textContent='Reset native morphs';
 const count=document.createElement('p'),groups=document.createElement('div');count.className='muted';
 nativePanel.append(filter,reset,count,groups);
 function draw(){
  groups.replaceChildren();
  const query=filter.value.trim().toLowerCase(),matches=fields.filter(f=>[f.name,f.label,f.section,...f.meshNames].some(s=>s.toLowerCase().includes(query)));
  count.textContent=matches.length+' of '+fields.length+' morph controls';
  for(const section of morphSections){
   const group=matches.filter(f=>f.section===section);if(!group.length)continue;
   const container=shapeSubsection(groups,section+' ('+group.length+')');container.open=Boolean(query)||section==='General';
   for(const f of group){
    const field=document.createElement('div');
    const {el}=slider(field,f.label,f.value,f.min,f.max,.01,value=>{
     if(controller!==importedShapes||loading||busy||extraction)return;
     controller.set(f.id,value);align();
    });
    el.dataset.morph=f.id;el.title=(f.name||f.label)+' · Imported: '+f.baseline+' · '+f.meshNames.join(', ');
    container.append(field);
   }
  }
 }
 filter.oninput=draw;
 reset.onclick=()=>{if(controller!==importedShapes||loading||busy||extraction)return;controller.reset();align();draw();};
 nativePanel.ontoggle=()=>{if(nativePanel.open&&!groups.childElementCount)draw();};
}
function renderShape(){
 const rig=extraction?.rig||bodyRig||registeredShape?.editor.rig;
 $('shape').hidden=!rig&&kind!=='glb';$('standing-height').hidden=!bodyRig;
 $('shape-heading').textContent=extraction?'Reference body shape':'Body shape';
 $('shape-note').textContent=extraction?'Fit the reference underneath the imported trousers. Red marks insufficient clothing clearance.':'Choose Human to reset the shape. Height changes the printed size relative to the Human scale in Print settings.';
 $('height-label').textContent=bodyRig?'Human scale (mm)':'Figure height (mm)';
 const box=$('shape-controls'),advanced=$('detail-controls'),menu=$('shape-preset');
 // Older pages may lack the optional panel. Finish startup and base alignment.
 let experimental=$('muscle-controls');
 if(!experimental){
  experimental=document.createElement('div');
  experimental.id='muscle-controls';
  box.after(experimental);
 }
 experimental.replaceChildren();
 experimental.hidden=!rig||rig!==bodyRig;
 menu.closest('label').hidden=!rig;box.replaceChildren();advanced.replaceChildren();
 if(!rig){if(kind==='glb')renderImportedShape(box,advanced);return;}
 function syncPreset(){
  menu.value=rig.elasticity||rig.muscleLayer||Object.keys(rig.detailValues).length?'Custom':Object.keys(bodyPresets).find(name=>bodyPresets[name].every((v,i)=>v===rig.values[i]))||'Custom';
 }
 menu.replaceChildren(...[...Object.keys(bodyPresets),'Custom'].map(name=>new Option(name,name)));
 menu.lastChild.disabled=true;
 syncPreset();
 menu.onchange=()=>{rig.elasticity=0;rig.muscleLayer=0;rig.detailValues={};editShape(bodyPresets[menu.value]);renderShape();};
 shapeFields.forEach((field,i)=>commonShapeField(box,field,rig.values[i],value=>{
  const values=rig.values.slice();values[i]=value;editShape(values);syncPreset();
 }));
 if(!experimental.hidden&&musclePack){
  commonShapeField(experimental,['muscle-layer','Muscle layer (experimental)','Off','Sculpted'],rig.muscleLayer||0,value=>{
   rig.muscleLayer=value;editShape(rig.values);syncPreset();
  });
  experimental.firstChild.title='On Female muscle 13442 and Male muscle 13290 this only corrects the shoulder transition.';
 }
 if(!experimental.hidden){
  commonShapeField(experimental,['elasticity','Skin elasticity (experimental)','Off','Smooth'],rig.elasticity||0,value=>{
   rig.elasticity=value;editShape(rig.values);syncPreset();
  });
 }
 function addField(container,f){
  const field=document.createElement('div');
  slider(field,f.label,rig.detailValues[f.id]||0,f.min,100,1,value=>{
   if(value)rig.detailValues[f.id]=value;else delete rig.detailValues[f.id];
   editShape(rig.values);syncPreset();
  });
  const input=field.querySelector('input');
  input.dataset.detail=f.id;
  input.setAttribute('aria-description',f.ends.join(' to '));
  const ends=document.createElement('div');ends.className='shape-ends';
  for(const label of f.ends){const span=document.createElement('span');span.textContent=label;ends.append(span);}
  field.append(ends);container.append(field);
 }
 for(const section of rig.details.sections){
  const details=shapeSubsection(advanced,section.name);
  for(const f of section.primary)addField(details,f);
  if(section.separate.length){
   const corrections=shapeSubsection(details,'Left / right corrections');
   for(const f of section.separate)addField(corrections,f);
  }
 }
 const reset=document.createElement('button');
 reset.className='wide';reset.textContent='Reset detailed adjustments';
 reset.onclick=()=>{rig.detailValues={};editShape(rig.values);renderShape();};
 advanced.append(reset);
 if(registeredShape&&!extraction)renderImportedShape(box,advanced);
}

const validColor=x=>typeof x==='string'&&/^#[0-9a-f]{6}$/i.test(x);
let skinCatalog=[],skinRequest=0;
function applyAppearance(){
 if(!bodyRig)return;
 clearDetailPreview();
 bodyRig.mesh.material=!bodyRig.appearance.clay&&bodyRig.skinMaterials?bodyRig.skinMaterials:clay;
 if(bodyRig.topologyMesh)bodyRig.topologyMesh.material=bodyRig.mesh.material;
}
// Keep imported materials and texture coordinates on the editable rig.
function releaseGLBMaterials(){
 const materials=new Set(),textures=new Set(glbMaterialEditor.originalTextures());
 for(const {original,neutral,detailOriginal,detailNeutral} of glbMaterials.values()){
  for(const value of [original,neutral,detailOriginal,detailNeutral])for(const m of Array.isArray(value)?value:[value]){
   if(!m||materials.has(m))continue;materials.add(m);
   for(const t of Object.values(m))if(t?.isTexture)textures.add(t);
  }
 }
 for(const m of materials)m.dispose();for(const t of textures)t.dispose();
 glbMaterials=new Map();glbHeightCache=new WeakMap();glbMaterialEditor=createImportedMaterialEditor();
}
function setupGLBMaterials(mesh){
 const original=mesh.material;
 const map=(value,fn)=>Array.isArray(value)?value.map(fn):fn(value);
 const neutral=map(original,m=>new T.MeshStandardMaterial({
  color:clay.color,roughness:.75,side:m.side,normalMap:m.normalMap||null,
  normalMapType:m.normalMapType??T.TangentSpaceNormalMap,normalScale:m.normalScale?.clone()||new T.Vector2(1,1),
  bumpMap:m.bumpMap||null,bumpScale:m.bumpScale??1
 }));
 const physical=m=>{const clone=m.clone();clone.normalMap=null;clone.bumpMap=null;return clone;};
 const detailOriginal=map(original,physical);
 glbMaterials.set(mesh,{original,neutral,detailOriginal,detailNeutral:map(neutral,physical)});
 const originals=Array.isArray(original)?original:[original],details=Array.isArray(detailOriginal)?detailOriginal:[detailOriginal];
 originals.forEach((m,i)=>glbMaterialEditor.add(m,details[i]));
}
function renderGLBAppearance(){
 $('glb-appearance').hidden=kind!=='glb';
 const supported=[...glbMaterials].some(([mesh,m])=>supportsRelief(mesh,m.original));
 $('glb-relief-control').hidden=!supported;
 $('quality').options[1].textContent=supported?'Smooth (adaptive)':'Smooth (1 subdivision)';
 $('quality').options[2].textContent=supported?'Fine (adaptive)':'Fine (2 subdivisions)';
 $('glb-clay').checked=glbAppearance.clay;$('glb-relief').value=glbAppearance.relief;
 $('glb-relief-value').textContent=glbAppearance.relief.toFixed(2);
 for(const [mesh,m] of glbMaterials)mesh.material=glbAppearance.clay?m.neutral:m.original;
 if(extraction)refreshReferenceMaterials();
}
$('glb-clay').onchange=()=>{glbAppearance.clay=$('glb-clay').checked;clearDetailPreview();renderGLBAppearance();};
$('glb-relief').oninput=()=>{glbAppearance.relief=num('glb-relief');clearDetailPreview();$('glb-relief-value').textContent=glbAppearance.relief.toFixed(2);};
async function renderAppearance(){
 const panel=$('appearance'),rig=bodyRig;panel.hidden=!rig?.skinSupported;
 if(panel.hidden)return;
 try{skinCatalog=await loadSkins();}catch(e){panel.hidden=true;console.warn(e.message);return;}
 if(rig!==bodyRig)return;
 const a=rig.appearance,menu=$('skin-select');
 menu.replaceChildren(new Option('Clay (untextured)',''));
 for(const name of new Set(skinCatalog.map(s=>s.pack))){
  const group=document.createElement('optgroup');group.label=name;
  for(const spec of skinCatalog.filter(s=>s.pack===name))group.append(new Option(spec.name,spec.id));
  menu.append(group);
 }
 menu.value=a.skin;$('clay-view').checked=a.clay;renderEyePicker();$('hair-color').value=a.hair;
 skinThumbnail(a.skin);
 for(const kind of facialHairKinds)renderFacialHairPicker(kind);
 refreshFacialHairColors(rig);
}
function skinThumbnail(id){
 const spec=skinCatalog.find(s=>s.id===id);
 $('skin-preview').hidden=!spec;$('skin-select').title=spec?.name||'Clay (untextured)';
 if(spec){$('skin-thumb').src=spec.thumbnail;$('skin-thumb').alt=spec.name;$('skin-credit').textContent=spec.author+' · '+spec.license;}
}
function renderEyePicker(){
 const rig=bodyRig,box=$('eye-picker');
 box.replaceChildren();
 if(!rig)return;
 const presets=eyePresets.slice();
 if(validColor(rig.appearance.eye))presets.push([rig.appearance.eye,'Saved custom colour']);
 for(const [id,label] of presets){
  const button=document.createElement('button');button.type='button';button.dataset.eye=id;
  button.setAttribute('aria-pressed',String(rig.appearance.eye===id));
  button.title=label;
  if(validColor(id)){
   const swatch=document.createElement('span');swatch.className='legacy-eye';swatch.style.backgroundColor=id;button.append(swatch);
  }else{
   const image=document.createElement('img');image.src=eyeThumbnail(id);image.alt='';image.loading='lazy';button.append(image);
  }
  const name=document.createElement('span');name.textContent=label;button.append(name);
  button.onclick=()=>chooseSkin($('skin-select').value,id);box.append(button);
 }
}
function refreshFacialHairColors(rig){
 for(const kind of facialHairKinds){
  const color=facialHairColor(kind,rig.appearance);
  $(kind+'-color').value=color;
  $(kind+'-color-auto').disabled=!validColor(rig.appearance[facialHairColorKeys[kind]]);
  rig.facialHair[kind]?.material.color.set(color);
 }
}
function setHairColor(rig,color){
 rig.appearance.hair=color;
 $('hair-color').value=color;
 refreshFacialHairColors(rig);
}
for(const kind of facialHairKinds){
 $(kind+'-color').oninput=()=>{
  if(!bodyRig)return;
  bodyRig.appearance[facialHairColorKeys[kind]]=$(kind+'-color').value;
  refreshFacialHairColors(bodyRig);clearDetailPreview();
 };
 $(kind+'-color-auto').onclick=()=>{
  if(!bodyRig)return;
  bodyRig.appearance[facialHairColorKeys[kind]]=null;
  refreshFacialHairColors(bodyRig);clearDetailPreview();
 };
}
function renderFacialHairPicker(kind){
 const rig=bodyRig,box=$(kind+'-picker');
 box.replaceChildren();
 if(!rig)return;
 for(const [id,label] of facialHairPresets[kind]){
  const button=document.createElement('button');button.type='button';button.dataset.style=id;
  button.title=id?label+' · Mindfront · CC0':label;
  button.setAttribute('aria-pressed',String(rig.appearance[kind]===id));
  if(id){
   const image=document.createElement('img');image.src=facialHairThumbnail(id);image.alt='';image.loading='lazy';button.append(image);
  }
  const name=document.createElement('span');name.textContent=label;button.append(name);
  button.onclick=()=>chooseFacialHair(kind,id);box.append(button);
 }
}
async function chooseFacialHair(kind,id){
 const rig=bodyRig;
 if(!rig?.skinSupported||!validFacialHair(kind,id))return;
 const request=rig.facialHairRequests[kind]=(rig.facialHairRequests[kind]||0)+1;
 if(rig.appearance[kind]===id)return;
 let next;
 try{
  if(id){
   const data=await loadFacialHair(kind,id);
   if(rig!==bodyRig||request!==rig.facialHairRequests[kind])return;
   next=createFacialHair(rig,data,id);
  }
  disposeFacialHair(rig.facialHair[kind]);delete rig.facialHair[kind];
  if(next){rig.mesh.add(next);rig.facialHair[kind]=next;refreshFacialHairColors(rig);}
  rig.appearance[kind]=id;renderFacialHairPicker(kind);align();
  msg(id?facialHairPresets[kind].find(([key])=>key===id)[1]:kind+' removed');
 }catch(e){disposeFacialHair(next);if(rig===bodyRig&&request===rig.facialHairRequests[kind])msg(e.message);console.error(e);}
}
async function chooseSkin(id,eye=bodyRig?.appearance.eye){
 const rig=bodyRig,request=++skinRequest,spec=skinCatalog.find(s=>s.id===id);
 if(!rig?.skinSupported)return;
 let materials;
 try{
  if(!validEye(eye))eye=defaultEye;
  if(spec){
   msg('Loading '+spec.name+'…');materials=[await skinMaterial(spec)];
   try{materials.push(await eyeMaterial(eye));}
   catch(e){throw Error('Eye texture unavailable: '+eye+'. Run ./build-eyes to install stock eye textures.');}
  }
  if(rig!==bodyRig||request!==skinRequest){releaseSkin(materials);return;}
  clearDetailPreview();releaseSkin(rig.skinMaterials);rig.skinMaterials=materials;
  rig.appearance.skin=spec?.id||'';rig.appearance.eye=eye;renderEyePicker();applyAppearance();$('skin-select').value=rig.appearance.skin;skinThumbnail(rig.appearance.skin);
  msg(spec?'Skin: '+spec.name:'Clay view');
 }catch(e){releaseSkin(materials);if(rig===bodyRig&&request===skinRequest){$('skin-select').value=rig.appearance.skin;msg(e.message);}console.error(e);}
}
$('skin-select').onchange=()=>chooseSkin($('skin-select').value);
$('clay-view').onchange=()=>{if(bodyRig){bodyRig.appearance.clay=$('clay-view').checked;applyAppearance();}};
$('hair-color').onchange=()=>{
 if(!bodyRig)return;const color=$('hair-color').value;setHairColor(bodyRig,color);
 for(const a of accessories.filter(a=>catalog[a.source?.asset]?.hair))setEquipmentColor(a,parseInt(color.slice(1),16));
 align();
};

// All GLB entry points use the decoder shipped with our pinned local Three.js.
function gltfLoader(){return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);}

async function changeModel(type,data=null,adapterMode='auto',topology=defaultTopology,muscleLayer=defaultMuscleLayer){
 if(loading)return;finishDrag();loading=true;msg('Loading character…');
 const controls=[$('load'),$('save-server-project'),$('import-glb'),$('import-blender'),$('frame'),$('export-glb'),...document.querySelectorAll('[data-model]')];
 controls.forEach(b=>b.disabled=true);
 try{
  let next;
  if(type==='cesium'||type==='makehuman'||type==='glb'){
   const loader=gltfLoader();
   const gltf=type==='glb'?await loader.parseAsync(data,''):await loader.loadAsync(type==='makehuman'?'vendor/bundled/MakeHuman.glb':'vendor/CesiumMan.glb');
   next=gltf.scene;let count=0;next.traverse(o=>{if(o.isBone)count++;});
   if(!count)throw Error('This GLB has no skeleton. Import a rigged GLB or attach an STL component.');
  }else next=new ({male:Male,female:Female,child:Child}[type])();
  const adapter=type==='glb'&&adapterMode!=='native-v1'?detectRigAdapter(next):null;
  if(adapterMode!=='auto'&&adapterMode!=='native-v1'&&adapter?.id!==adapterMode)throw Error('Saved anatomical rig mapping is unavailable for this GLB.');
  const rig=type==='makehuman'?await loadShapeRig(next):null;
  if(rig)try{await loadMuscleLayer(rig.count);rig.muscleLayer=muscleLayer;}catch(e){console.warn(e.message);}
  modelInspector.setModel(null);
  if(model){stopExtraction();clearDetailPreview();registeredShape?.dispose();registeredShape=null;releaseSkin(bodyRig?.skinMaterials);for(const mesh of Object.values(bodyRig?.facialHair||{}))disposeFacialHair(mesh);for(const a of accessories)disposeHairSurface(a.mesh);root.remove(model);disposable(model);releaseGLBMaterials();}
  root.clear();model=next;kind=type;glbData=data;accessories=[];selected=null;currentProjectName=currentProjectFolder='';
  glbAppearance={clay:false,relief:.15};
  root.add(model);model.traverse(o=>{if(o.isMesh){if(kind==='glb')setupGLBMaterials(o);else o.material=clay;o.frustumCulled=false;}});
  renderGLBAppearance();
  root.position.set(0,0,0);setWholeRotation();root.updateMatrixWorld(true);
  const bounds=new T.Box3().setFromObject(model,true),sz=bounds.getSize(new T.Vector3()),center=bounds.getCenter(new T.Vector3());
  if(!Number.isFinite(sz.y)||sz.y<=0)throw Error('Invalid character dimensions.');
  const scale=1.7/sz.y;model.scale.multiplyScalar(scale);model.position.sub(center.multiplyScalar(scale));
  bodyRig=rig;importedShapes=createImportedShapes(kind==='glb'?model:null);modelInspector.setModel(kind==='glb'?model:null);setupJoints(adapter);$('reference-extraction').hidden=!adapter;renderShape();renderTopology();await renderAppearance();if(rig&&topology)await chooseTopology(topology);if(rig&&!rig.topologyMesh)shapeBody(rig.values);align();frame();
  $('figure-name').textContent=names[kind];document.querySelectorAll('[data-model]').forEach(b=>b.classList.toggle('active',b.dataset.model===kind));
  renderPoseLibrary();
  renderAccessories();msg((kind==='glb'?viewJoints().length+' of '+joints.length:joints.length)+' pose controls'+(rigAdapter?' · '+rigAdapter.label+' anatomical mapping':'')+(kind==='glb'&&![...glbMaterials.keys()].some(o=>o.isSkinnedMesh)?' · No skinned meshes; open Model Inspector':''));
 }catch(e){console.error(e);msg(e.message);throw e;}finally{loading=false;controls.forEach(b=>b.disabled=false);}
}
// Restore whole-figure Euler controls from a saved project, pose, or legacy
// HM08 bind-local root quaternion. Use the group for every rig, not a joint.
function setWholeRotation(angles,legacy){
 const valid=Array.isArray(angles)&&angles.length===3&&angles.every(Number.isFinite);
 wholeControl.values=valid?angles.map(v=>T.MathUtils.clamp(v,-180,180)):
  legacy?new T.Euler().setFromQuaternion(legacy,'XYZ').toArray().slice(0,3).map(v=>T.MathUtils.radToDeg(v)||0):[0,0,0];
 apply(wholeControl);
}
// Auxiliary HM08 bones (twists, toes, etc.) are normally neutral in the
// editor. Imported poses can drive them and retain those rotations in JSON.
const poseBoneName=p=>p.bone.userData.name||p.bone.name;
function additionalBones(){const ids=new Set(joints.map(j=>j.id));return bodyRig?.pivots.filter(p=>poseBoneName(p)!=='root'&&!ids.has(poseBoneName(p)))||[];}
function extraPose(){
 const result=poseRootRecord(root.quaternion,canonicalPoseFrames);
 for(const p of additionalBones()){
  const q=p.rotation.clone().invert().multiply(p.bone.quaternion).normalize();
  if(q.angleTo(new T.Quaternion())>1e-7)result[poseBoneName(p)]=q.toArray();
 }
 return result;
}
function applyExtraPose(record={},angles){
 setWholeRotation(angles,canUseStockPoses()?poseRootRotation(record,canonicalPoseFrames):null);
 for(const p of additionalBones()){
  const q=record?.[poseBoneName(p)];p.bone.quaternion.copy(p.rotation);
  if(Array.isArray(q)&&q.length===4&&q.every(Number.isFinite)&&Math.hypot(...q)>.001)
   p.bone.quaternion.multiply(new T.Quaternion(...q).normalize());
 }
}
function gripSides(){return new Set(accessories.filter(a=>a.savedGrip||a.catalog&&catalog[a.catalog]?.hands||rigAdapter&&/^wrist\.[LR]$/.test(a.joint)).map(a=>a.joint.split('.').at(-1)));}
function keepGrip(id,held){return id.startsWith('finger')&&held.has(id.split('.').at(-1));}
let stockPoses=null,stockPoseRequest=0;
const canUseStockPoses=()=>!!bodyRig||rigAdapter?.id==='genesis9-v1';
const stockFrames=()=>{const frames=bodyRig?.frames||canonicalPoseFrames;if(!frames)throw Error('Load the MakeHuman reference before applying a shared BVH pose.');return frames;};
function showStockPose(){
 const id=$('stock-pose').value,choice=canUseStockPoses()&&stockPoses?.find(p=>p.id===id);
 $('pose-thumb').hidden=!choice;
 $('stock-pose').disabled=!!extraction;
 $('apply-stock-pose').disabled=!!extraction||(!choice&&id!=='neutral');
 if(choice){$('stock-pose-thumb').src='data:image/png;base64,'+choice.thumbnail;$('stock-pose-thumb').alt=choice.name;}
}
async function renderPoseLibrary(){
 const current=model;
 $('pose-library').hidden=false;
 $('pose-file-actions').hidden=!canUseStockPoses();
 const resetOptions=()=>[new Option('Choose pose…',''),new Option('Neutral (reset)','neutral')];
 $('stock-pose').replaceChildren(...resetOptions());
 showStockPose();
 if(!canUseStockPoses())return;
 try{
  stockPoses ||= await readGzipJSON('./vendor/bundled/poses/stock.json.gz');
  if(model!==current||!canUseStockPoses())return;
  const id=$('stock-pose').value;
  $('stock-pose').replaceChildren(...resetOptions(),...stockPoses.map(p=>new Option(p.name,p.id)));
  $('stock-pose').value=id;
  showStockPose();
 }catch(e){console.error(e);msg(e.message);}
}
$('stock-pose').onchange=showStockPose;
// XYZ Euler angles can have two equivalent encodings; choose the one that
// best fits the existing anatomical constraints before clamping.
function poseAngles(j,q){
 const e=new T.Euler().setFromQuaternion(q,'XYZ'),wrap=a=>((a+180)%360+360)%360-180;
 const a=[e.x,e.y,e.z].map(T.MathUtils.radToDeg);
 const candidates=[a,[a[0]+180,180-a[1],a[2]+180].map(wrap)];
 return candidates.sort((a,b)=>score(a)-score(b))[0];
 function score(v){return v.reduce((sum,x,i)=>sum+(x-angleLimit(j,i,x))**2,0);}
}
function applyImportedPose(record,name,quaternions=false,stockId){
 if(!canUseStockPoses()||loading||extraction)throw Error('Pose import requires a supported anatomical figure.');
 if(!record||typeof record!=='object'||Array.isArray(record))throw Error('Invalid pose.');
 const held=gripSides(),extra=quaternions?record:record.extras,values=quaternions?record:record.pose;
 if(!values||typeof values!=='object'||Array.isArray(values))throw Error('Invalid pose joint values.');
 const planned=new Map();let clamped=0;
 for(const j of joints){
  if(keepGrip(j.id,held)||!bodyRig&&!j.adapterFrame)continue;
  const input=values[j.id];let v=[0,0,0];
  if(input!==undefined){
   if(!Array.isArray(input)||input.length!==(quaternions?4:3)||!input.every(Number.isFinite)||(quaternions&&Math.hypot(...input)<.001))throw Error('Invalid rotation: '+j.id);
   v=quaternions?poseAngles(j,new T.Quaternion(...input).normalize()):input;
  }
  // The stock T-pose needs straight elbows in anatomical control space.
  if(stockId==='tpose'&&/^lowerarm01\.[LR]$/.test(j.id))v=[v[0],v[1],0];
  const limited=v.map((x,i)=>angleLimit(j,i,x));
  if(limited.some((x,i)=>Math.abs(x-v[i])>.01))clamped++;
  planned.set(j,limited);
 }
 // HM08 has three branches directly below root: spine05 and pelvis.L/R.
 // Genesis hip instead parents *both* the spine and legs. Mapping spine05
 // to it duplicates trunk rotation in the lower body. Keep the manual hip
 // control, but for a reference pose put the lower-spine delta on spine1
 // (Waist) and preserve each source pelvis delta on its own thigh.
 const fromReference=!bodyRig&&rigAdapter?.id==='genesis9-v1'&&(quaternions||record.poseSpace==='makehuman');
 let reference;
 if(fromReference){
  reference={...extra};
  const toQ=v=>new T.Quaternion().setFromEuler(new T.Euler(...v.map(rad),'XYZ'));
  for(const [j,v] of planned)reference[j.id]=toQ(v).toArray();
  const find=id=>[...planned.keys()].find(j=>j.id===id);
  const branch=(j,ids)=>j&&referenceBranchDelta(canonicalPoseFrames,reference,ids,rigAdapter.byBone.get(j.object)?.poseFrame);
  function setDelta(j,q){
   const angles=poseAngles(j,q),limited=angles.map((x,i)=>angleLimit(j,i,x));
   if(limited.some((x,i)=>Math.abs(x-angles[i])>.01))clamped++;
   planned.set(j,limited);
  }
  const hip=find('spine05'),waist=find('spine03');
  const trunk=branch(waist,['spine05','spine04','spine03']);
  if(hip&&trunk){planned.set(hip,[0,0,0]);setDelta(waist,trunk);}
  for(const side of ['L','R']){
   const thigh=find('upperleg01.'+side),pelvis=branch(thigh,['pelvis.'+side]);
   if(pelvis&&pelvis.angleTo(new T.Quaternion())>1e-7)setDelta(thigh,pelvis.multiply(toQ(planned.get(thigh))).normalize());
  }
 }
 finishDrag();
 // The BVH already specifies shoulder-girdle rotations; do not layer a
 // second automatic correction on those bones. Users may turn it back on.
 if(shoulderAssist)$('shoulder-assist').checked=quaternions?false:record.shoulderAssist!==false;
 for(const [j,v] of planned)j.values=v;
 for(const j of planned.keys())apply(j);
 // Shared BVH rotations describe the MakeHuman skeleton, including twist
 // bones missing from the mapped Genesis controls. Retarget the palm frame
 // after the target arm is posed, rather than copying wrist Euler angles.
 if(fromReference){
  for(const side of ['L','R']){
   const joint=id=>joints.find(j=>j.id===id+'.'+side&&j.adapterFrame);
   const wrist=joint('wrist'),elbow=joint('lowerarm01');
   if(!wrist||!elbow||!['finger2-1','finger3-1','finger5-1'].every(joint))continue;
   const hand=referenceHandPose(canonicalPoseFrames,reference,side);
   if(!hand)continue;
   const toQ=v=>new T.Quaternion().setFromEuler(new T.Euler(...v.map(rad),'XYZ'));
   const bounded=(j,v)=>v.map((x,i)=>angleLimit(j,i,x));
   // If the desired palm exceeds the wrist limits, share axial roll with
   // the forearm. Postmultiply around its longitudinal axis so the elbow
   // bend and wrist position stay fixed. Respect all existing joint limits.
   const original=elbow.values.slice(),base=toQ(original);
   const before=wrist.object.getWorldPosition(new T.Vector3());
   const length=before.distanceTo(elbow.object.getWorldPosition(new T.Vector3()));
   let best=null;
   function trial(turn){
    const q=base.clone().multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),rad(turn)));
    const e=turn?bounded(elbow,poseAngles(elbow,q)):original;
    if(turn&&toQ(e).angleTo(q)>1e-5)return; // would change elbow bend
    elbow.values=e;apply(elbow);
    // An imported rig may have intermediate offsets or manually posed
    // auxiliary bones: do not let the axial correction move its wrist.
    if(turn&&wrist.object.getWorldPosition(new T.Vector3()).distanceTo(before)>Math.max(1e-7,length*1e-4))return;
    const delta=retargetHandDelta(hand,elbow,wrist,root);
    if(!delta)return;
    const w=bounded(wrist,poseAngles(wrist,delta)),error=toQ(w).angleTo(delta);
    const score=error+Math.abs(turn)*1e-5; // prefer the smallest necessary roll
    if(!best||score<best.score)best={e,w,error,score};
   }
   trial(0);
   if(best?.error>1e-5&&stockId!=='tpose'){
    for(let turn=10;turn<=180;turn+=10){trial(turn);trial(-turn);}
   }
   elbow.values=best?.e||original;apply(elbow);
   if(!best)continue;
   if(best.error>1e-5)clamped++;
   wrist.values=best.w;apply(wrist);
  }
 }
 applyExtraPose(extra,quaternions?undefined:record.figureRotation);shoulderAssist?.applyAll($('shoulder-assist').checked);
 align();renderSliders();msg(name+' applied'+(clamped?' · '+clamped+' joint(s) limited':''));
}
$('apply-stock-pose').onclick=()=>{
 try{const id=$('stock-pose').value;if(id==='neutral'){resetPose();return;}const choice=canUseStockPoses()&&stockPoses?.find(p=>p.id===id);if(choice)applyImportedPose(bindPoseBVH(choice.bvh,stockFrames()).pose,choice.name,true,choice.id);}
 catch(e){msg(e.message);console.error(e);}
};
$('import-pose').onclick=()=>$('pose-file').click();
$('pose-file').onchange=async e=>{
 const f=e.target.files[0],current=model,request=++stockPoseRequest;e.target.value='';if(!f)return;
 try{
  if(f.size>20*1024*1024)throw Error('Pose file is too large.');
  const text=await f.text();if(current!==model||request!==stockPoseRequest)return;
  if(/\.bvh$/i.test(f.name)){
   const result=bindPoseBVH(text,stockFrames());
   applyImportedPose(result.pose,f.name+(result.frameCount>1?' (first frame)':''),true);
  }else{
   const record=JSON.parse(text);
   if(record.version!==1||record.kind!=='makehuman-pose')throw Error('Unsupported pose file.');
   applyImportedPose(record,f.name);
  }
 }catch(err){msg(err.message);console.error(err);}
};
$('save-pose').onclick=()=>{
 if(!canUseStockPoses()||loading)return;
 download(JSON.stringify({version:1,kind:'makehuman-pose',poseSpace:bodyRig?'makehuman':rigAdapter?.id,pose:Object.fromEntries(joints.filter(j=>bodyRig||j.adapterFrame).map(j=>[j.id,j.values])),extras:extraPose(),figureRotation:wholeControl.values.slice(),shoulderAssist:$('shoulder-assist').checked}),'poser-pose.json','application/json');
};
function resetPose(){
 if(loading||!model)return;
 if(extraction){msg('Close reference fitting before changing the source pose.');return;}
 finishDrag();
 applyExtraPose();
 for(const j of joints)resetJoint(j);
 joints.forEach(syncJoint);align();renderSliders();
 msg('Pose reset');
}
// Screen-space single-joint dragging. Follow the actual point the pointer grabbed,
// using the weighted/barycentric surface point on a skinned mesh.
const ray=new T.Raycaster(), canvas=renderer.domElement;
function pointerPixel(e){const r=canvas.getBoundingClientRect();return new T.Vector2(e.clientX-r.left,e.clientY-r.top);}
function projectPoint(p){const r=canvas.getBoundingClientRect();p.project(camera);return new T.Vector2((p.x+1)*r.width/2,(1-p.y)*r.height/2);}
function jointAncestor(node,mappedOnly=false){
 for(let o=node;o&&o!==root;o=o.parent){
  const j=joints.find(j=>j.object===o);
  if(j&&(!mappedOnly||j.adapterFrame))return j;
  // Mannequin fingers have a proxy for the grouped curl control.
  if(joints[0]?.mannequin)for(const side of ['l','r'])for(let i=0;i<5;i++){
   if(o===model[side+'_finger_'+i])return joints.find(j=>j.id===side+'_fingers');
  }
 }
 return null;
}
function anatomicalGenesis(){return rigAdapter?.id==='genesis9-v1'&&$('pose-bone-filter').value==='anatomical';}
function skinGrab(hit){
 const mesh=hit.object,idx=[hit.face.a,hit.face.b,hit.face.c];
 const vertex=i=>mesh.getVertexPosition(i,new T.Vector3()).applyMatrix4(mesh.matrixWorld);
 const verts=idx.map(vertex),bary=new T.Vector3();
 new T.Triangle(...verts).getBarycoord(hit.point,bary);
 if(!Number.isFinite(bary.x))return null;
 const coeff=bary.toArray(),weights=new Map(),si=mesh.geometry.attributes.skinIndex,sw=mesh.geometry.attributes.skinWeight;
 if(si&&sw)idx.forEach((i,k)=>{for(let a=0;a<4;a++){
  const weight=sw.getComponent(i,a)*coeff[k];
  if(!Number.isFinite(weight)||weight<=0)continue;
  const bone=mesh.skeleton.bones[si.getComponent(i,a)],j=jointAncestor(bone,anatomicalGenesis());
  if(j)weights.set(j,(weights.get(j)||0)+weight);
 }});
 // The triangle follows its three animated vertices, even across a joint.
 const point=()=>idx.reduce((p,i,k)=>p.addScaledVector(vertex(i),coeff[k]),new T.Vector3());
 return {joint:[...weights.entries()].sort((a,b)=>b[1]-a[1])[0]?.[0],point};
}
function pickGrab(e){
 root.updateMatrixWorld(true);camera.updateMatrixWorld(true);
 const rect=canvas.getBoundingClientRect(),p=pointerPixel(e);
 ray.setFromCamera(new T.Vector2(2*p.x/rect.width-1,1-2*p.y/rect.height),camera);
 // A visible segment handle explicitly identifies its part. Else pick the
 // sculpted surface, as the upstream mannequin posture editor does.
 if(handles.visible){
  const h=ray.intersectObjects(handles.children.filter(p=>p.visible))[0];
  if(h){const j=h.object.userData.joint;return {joint:j,point:()=>segmentPoint(j),marker:true};}
 }
 // Recompute skinned bounds at the current pose, not at the rest pose.
 const meshes=[];root.traverseVisible(o=>{if(o.isMesh&&!hiddenBody(o)){if(o.isSkinnedMesh){o.boundingSphere=null;o.boundingBox=null;}meshes.push(o);}});
 for(const h of ray.intersectObjects(meshes,false)){
  if(h.object.isSkinnedMesh&&h.face){const grab=skinGrab(h);if(grab?.joint)return grab;}
  else{const j=jointAncestor(h.object,anatomicalGenesis());if(j){const local=h.object.worldToLocal(h.point.clone());return {joint:j,point:()=>h.object.localToWorld(local.clone())};}}
 }
 return null;
}
function axisFor(j,i){
 if(!j.mannequin)return ['x','y','z'][i];
 const axis=j.axes[i];
 if(axis==='turn')return 'y';
 if(axis==='straddle')return 'x';
 if(axis==='tilt')return j.id.endsWith('wrist')?'z':'x';
 if(axis==='bend'&&j.id.endsWith('wrist'))return 'x';
 return 'z';
}
function dragAxes(j,axis){return j.axes.map((_,i)=>i).filter(i=>axis==='auto'||axisFor(j,i)===axis);}
function syncAxisOptions(){
 const menu=$('drag-axis'),j=selected;if(!j)return;
 for(const opt of menu.options){
  if(opt.value==='auto')continue;
  const i=dragAxes(j,opt.value)[0];opt.disabled=i===undefined;
  const axis=opt.value.toUpperCase();
  opt.textContent=i===undefined?axis+' (locked)':j.mannequin?axis+' · '+j.axes[i]:axis+' axis';
 }
 if(menu.selectedOptions[0]?.disabled)menu.value=j.axes.length===1?axisFor(j,0):'auto';
 if(j.whole){$('axis-hint').textContent='Rotate the entire figure using the sliders. Dragging a limb still poses that limb.';return;}
 if(isHip(j)){$('axis-hint').textContent='All three axes ±'+angleRange(j,0)[1]+'°';return;}
 const limits=j.axes.flatMap(axis=>{
  const range=namedRange(j,axis);if(!range)return [];
  const [min,max]=range,name=axis[0].toUpperCase()+axis.slice(1);
  return [name+' '+(min===-max?'±'+max+'°':min+'° to '+(max>0?'+':'')+max+'°')];
 });
 $('axis-hint').textContent=j.axes.length===1?'Hinge joint: '+j.axes[0]+' ('+axisFor(j,0).toUpperCase()+').':limits.join(' · ');
}
// Mannequin.js ankle rotation limits and Arm.biologicallyImpossibleLevel()
 // both use symmetric local Y limits. The named turn property accounts for
 // the left/right sign, so the same bounds apply to either side.
function isHip(j){return /^(Hips|Left hip|Right hip)$/.test(j.label);}
function namedRange(j,axis){
 if(j.whole)return [-180,180];
 if(j.label==='Hips')return [-45,45];
 if(isHip(j))return [-90,90];
 if(j.id.startsWith('shoulder01.')&&kind==='makehuman')return [-45,45];
 if(/^(Left|Right) shoulder$/.test(j.label))return axisFor(j,j.axes.indexOf(axis))==='x'?[-45,45]:[-90,90];
 if(j.label==='Waist'||j.label==='Chest'||j.label==='Head')return [-45,45];
 if(j.label==='Neck')return axis==='X rotation'?[-70,70]:[-90,90];
 if(/^(Left|Right) wrist$/.test(j.label))return [-90,90];
 if(!j.mannequin&&/^(Left|Right) elbow$/.test(j.label)){
  if(axis==='Y rotation')return [-90,90];
  if(axis==='Z rotation')return [-110,45];
 }
 if(!j.mannequin&&/^(Left|Right) knee$/.test(j.label))return axis==='Z rotation'?[-135,0]:[-45,45];
 if(!j.mannequin)return null;
 if(axis==='turn'&&j.id.endsWith('_ankle'))return [-30,30];
 return null;
}
function angleRange(j,i){
 const range=namedRange(j,j.axes[i]);
 if(range)return range;
 if(j.mannequin&&['elbow','knee'].some(s=>j.id.endsWith(s)))return [0,150];
 if(j.mannequin&&j.id.endsWith('fingers'))return [-20,120];
 return [-180,180];
}
function angleLimit(j,i,val){return T.MathUtils.clamp(val,...angleRange(j,i));}
function constrainMannequinAngles(j){
 if(!j.mannequin)return true;
 // The upstream setters reorder Euler rotations, so changing one angle can
 // change another reported angle. Recheck all limited axes after a correction.
 const limitedAxes=j.axes.filter(axis=>namedRange(j,axis));
 for(let pass=0;pass<8;pass++){
  let changed=false;
  for(const axis of limitedAxes){
   const [min,max]=namedRange(j,axis),angle=mannequinAngle(j,axis);
   const limited=T.MathUtils.clamp(angle,min,max);
   if(Math.abs(angle-limited)>1e-6){j.object[axis]=limited;changed=true;}
  }
  if(!changed)return true;
 }
 return limitedAxes.every(axis=>{const [min,max]=namedRange(j,axis),angle=mannequinAngle(j,axis);return angle>=min-1e-6&&angle<=max+1e-6;});
}
function setDragAngle(j,i,val){
 val=angleLimit(j,i,val);
 if(j.mannequin){
  const limited=j.axes.some(axis=>namedRange(j,axis)),prior=limited?snapshot(j):null;
  j.object[j.axes[i]]=val;
  if(limited&&!constrainMannequinAngles(j))restore(prior);
 }
 else{j.values[i]=val;apply(j);}
}
function score(d){root.updateMatrixWorld(true);return projectPoint(d.point()).distanceToSquared(d.target);}
function solveDrag(){
 const d=drag;if(!d||!d.moved||d.direct||d.stalled)return;
 let error=score(d);const initialError=error;
 if(error<2){d.stalled=true;return;}
 // Coordinate descent, testing both directions and retaining only improvements.
 // Try broad movements first and finish with fine adjustments on the selected joint.
 for(const step of [9,4,1.5,.5,.2]){
  for(const j of d.chain){
   for(const i of dragAxes(j,d.axis)){
    const prior=snapshot(j),old=j.mannequin?mannequinAngle(j,j.axes[i]):j.values[i];
    let best=old,bestError=error,bestState=null;
    for(const direction of [-1,1]){
     restore(prior);if(!j.mannequin)j.values[i]=old;
     const next=angleLimit(j,i,old+direction*step);if(next===old)continue;
     setDragAngle(j,i,next);const trial=score(d);
     if(trial<bestError-.001){bestError=trial;best=next;bestState=snapshot(j);}
    }
    restore(bestState||prior);if(!j.mannequin)j.values[i]=best;
    error=bestError;
   }
   if(error<2)break;
  }
  if(error<2)break;
 }
 d.stalled=initialError-error<.001||error<2;
 root.updateMatrixWorld(true);refreshShoulderSurface();for(const j of d.chain)syncJoint(j);updateHandles();refreshSliders();
}
// Explicit axes act on the chosen part only. Use the projected tangent of its
// grabbed point for directional dragging. If a rotation is almost edge-on, a
// simple mouse gesture still allows it to be adjusted.
function rotationTangent(d,i){
 const j=d.joint,prior=snapshot(j),old=j.mannequin?mannequinAngle(j,j.axes[i]):j.values[i];
 const origin=projectPoint(d.point()),step=angleLimit(j,i,old+1)===old?-1:1;
 setDragAngle(j,i,old+step);root.updateMatrixWorld(true);
 const tangent=projectPoint(d.point()).sub(origin).multiplyScalar(1/step);
 restore(prior);if(!j.mannequin)j.values[i]=old;root.updateMatrixWorld(true);
 return tangent;
}
function rotatePart(d,delta){
 const j=d.joint,indices=dragAxes(j,d.axis);
 for(const i of indices){
  const old=j.mannequin?mannequinAngle(j,j.axes[i]):j.values[i],tangent=d.tangent;
  const length=tangent.length(),axis=axisFor(j,i);
  const fallback=(axis==='x'?-delta.y:axis==='y'?delta.x:delta.x-delta.y)*.65;
  const amount=length>.2?delta.dot(tangent)/Math.max(length*length,.3):fallback;
  setDragAngle(j,i,old+amount);
 }
 root.updateMatrixWorld(true);refreshShoulderSurface();syncJoint(j);updateHandles();refreshSliders();
}
function configureDrag(d,axis){
 if(!dragAxes(d.joint,axis).length)return false;
 d.axis=axis;d.chain=[d.joint];
 const single=d.chain.length===1&&dragAxes(d.joint,axis).length===1;
 d.tangent=single?rotationTangent(d,dragAxes(d.joint,axis)[0]):null;
 // Normally follow the point on the limb (including a bone's midpoint).
 // If the point lies on the rotation axis, or that axis is edge-on, the
 // projected point barely moves; use a direct rotation gesture instead.
 d.direct=single&&d.tangent.length()<.2;
 d.stalled=false;
 return true;
}
function finishDrag(e){
 if(!drag||(e&&e.pointerId!==drag.pointer))return;
 const d=drag;drag=null;orbit.enabled=true;canvas.style.cursor='';
 if(canvas.hasPointerCapture(d.pointer))canvas.releasePointerCapture(d.pointer);
 if(d.moved){align();renderSliders();msg('Pose updated');}
}
canvas.addEventListener('pointerdown',e=>{
 if(!$('markers').checked||loading||!model||extraction||detailPreview||previewPending||drag||![0,1,2].includes(e.button)||e.altKey)return;
 const grab=pickGrab(e);if(!grab)return;
 e.preventDefault();e.stopImmediatePropagation();orbit.enabled=false;
 if(kind==='glb'&&!jointInView(grab.joint))$('pose-bone-filter').value=importedInfluencingBones.has(grab.joint.object)?'influencing':'all';
 select(grab.joint);
 const p=pointerPixel(e),choice=$('drag-axis').value,axis=choice==='auto'&&e.button!==0?(e.button===2?'x':'y'):choice;
 drag={...grab,pointer:e.pointerId,start:p.clone(),last:p.clone(),target:projectPoint(grab.point()),offset:projectPoint(grab.point()).sub(p),moved:false};
 if(!configureDrag(drag,axis)){
  // A locked axis must never redirect a hinge rotation to its parent.
  drag=null;orbit.enabled=true;msg(partName(grab.joint)+' cannot rotate around '+axis.toUpperCase());return;
 }
 canvas.setPointerCapture(e.pointerId);canvas.style.cursor='grabbing';
},true);
canvas.addEventListener('pointermove',e=>{
 if(!drag||drag.pointer!==e.pointerId)return;
 e.preventDefault();e.stopImmediatePropagation();
 const d=drag,p=pointerPixel(e);
 if(!d.moved&&p.distanceTo(d.start)<3)return;
 d.moved=true;if(!p.equals(d.last))d.stalled=false;d.target.copy(p).add(d.offset);
 if(d.direct)rotatePart(d,p.clone().sub(d.last));else solveDrag();
 d.last.copy(p);msg('Dragging '+partName(d.joint));
},true);
canvas.addEventListener('pointerup',e=>{if(drag?.pointer===e.pointerId){e.stopImmediatePropagation();finishDrag(e);}},true);
canvas.addEventListener('pointercancel',finishDrag,true);
canvas.addEventListener('lostpointercapture',finishDrag);
window.addEventListener('blur',()=>finishDrag());
window.addEventListener('keydown',e=>{
 if(e.target instanceof HTMLInputElement||e.target instanceof HTMLSelectElement||e.ctrlKey||e.metaKey||e.altKey)return;
 const axis=e.key.toLowerCase();if(['x','y','z','a'].includes(axis)){
  const value=axis==='a'?'auto':axis;
  if(selected&&!dragAxes(selected,value).length){msg(partName(selected)+' cannot rotate around '+axis.toUpperCase());return;}
  $('drag-axis').value=value;if(drag)configureDrag(drag,value);
 }
});
const validDimensions=value=>Array.isArray(value)&&value.length===3&&value.every(Number.isFinite)?value.map(n=>T.MathUtils.clamp(n,.25,3)):[1,1,1];
// The bundled HM08 is in a stable bind-space coordinate system. Remove
// triangles above the upper neck, not just vertices weighted to the head:
// that also removes the eyes, teeth and other separately weighted surfaces.
// Use original positions so shaping and posing never change the cut topology.
function refreshBodyMasks(){
 const rig=bodyRig;if(!rig)return;
 shoulderSurface?.restore(rig.mesh);
 restoreGarmentMask(rig);
 updateHeadMask();
 const masked=accessories.filter(a=>a.source?.bodyMask&&a.source.hideBody!==false);
 if(!masked.length)return;
 try{applyGarmentMask(rig,masked.map(a=>a.source.bodyMask));}
 catch(err){
  // A bad crop must not leave the user with missing or uncapped anatomy.
  for(const a of masked)a.source={...a.source,hideBody:false};
  msg('Body masking disabled: '+err.message);console.warn(err);
 }
}
function updateHeadMask(){
 const rig=bodyRig;if(!rig)return;
 shoulderSurface?.restore(rig.mesh);
 const g=rig.mesh.geometry,head=accessories.find(a=>a.replacement==='Head');
 const length=head?(Number.isFinite(head.neckExtension)?head.neckExtension:90):0;
 if(!head&&!rig.headMask)return;
 if(head&&rig.headMask&&!!length===!!rig.headMask.length){
  if(rig.headMask.length===length)return;
  rig.headMask.length=length;updateNeckExtension(rig);smoothSkinNormals(g);
  rig.mesh.boundingBox=null;rig.mesh.boundingSphere=null;return;
 }
 if(rig.headMask){
  const {index,groups,originalCount}=rig.headMask;
  if(g.attributes.position.count!==originalCount){
   g.dispose();
   for(const [name,a] of Object.entries(g.attributes))
    g.setAttribute(name,new T.BufferAttribute(a.array.slice(0,originalCount*a.itemSize),a.itemSize,a.normalized));
  }
  g.setIndex(index);g.groups=groups;rig.headMask=null;
 }
 if(head){
  const index=g.index,groups=g.groups.map(gr=>({...gr})),kept=[],newGroups=[],edges=new Map(),removed=new Set();
  const ids=rig.indices,original=rig.original;
  const key=(a,b)=>ids[a]<ids[b]?ids[a]+':'+ids[b]:ids[b]+':'+ids[a];
  let gi=0;
  for(let i=0;i<index.count;i+=3){
   const tri=[index.getX(i),index.getX(i+1),index.getX(i+2)];
   const drop=tri.some(v=>original[3*v+1]>.61);
   for(let k=0;k<3;k++){
    const a=tri[k],b=tri[(k+1)%3],edge=key(a,b);
    if(drop)removed.add(edge);else edges.set(edge,[a,b]);
   }
   if(drop)continue;
   while(gi+1<groups.length&&i>=groups[gi].start+groups[gi].count)gi++;
   const materialIndex=groups[gi]?.materialIndex||0;
   if(newGroups.at(-1)?.materialIndex!==materialIndex)newGroups.push({start:kept.length,count:0,materialIndex});
   kept.push(...tri);newGroups.at(-1).count+=3;
  }
  // Seal the neck opening. Weld UV seam copies by original HM08 ID when
  // following the cut boundary; reverse the retained-face edge winding.
  const boundary=[...edges].filter(([k])=>removed.has(k)).map(([,pair])=>pair);
  const next=new Map(boundary.map(pair=>[ids[pair[1]],pair[0]]));
  // The same unique HM08 vertices define the anatomical attachment
  // landmark in every body shape, regardless of texture seam duplicates.
  const rim=[...new Set(boundary.flatMap(pair=>pair.map(v=>ids[v])))];
  const start=kept.length,originalCount=g.attributes.position.count,extension=[],newSources=[];
  while(next.size){
   const first=next.keys().next().value,loop=[];let id=first;
   do{
    const vertex=next.get(id);if(vertex===undefined)break;
    next.delete(id);loop.push(vertex);id=ids[vertex];
   }while(id!==first);
   if(id!==first||loop.length<3)continue;
   if(length>0){
    // Extend the welded contour as a single, connected, tapered surface.
    // Two intermediate rings preserve the rounded shoulder/neck transition.
    let lower=loop;
    const rings=[];
    for(const [t,radius] of [[.35,.78],[.72,.38]]){
     const upper=loop.map(source=>{const id=originalCount+newSources.length;newSources.push(source);return id;});
     for(let i=0;i<loop.length;i++){
      const j=(i+1)%loop.length;kept.push(lower[i],lower[j],upper[j],lower[i],upper[j],upper[i]);
     }
     rings.push({ids:upper,t,radius});lower=upper;
    }
    const tip=originalCount+newSources.length;newSources.push(loop[0]);
    for(let i=0;i<loop.length;i++)kept.push(lower[i],lower[(i+1)%loop.length],tip);
    extension.push({loop,rings,tip});continue;
   }
   // The projected neck contour may admit several triangulations.
   // Avoid diagonals already used by retained skin faces: duplicating such
   // an edge creates four incident triangles (a non-manifold neck cap).
   // Try each cyclic earcut start, selecting the first valid triangulation.
   let cap=null;
   for(let shift=0;shift<loop.length&&!cap;shift++){
    const ring=loop.slice(shift).concat(loop.slice(0,shift));
    const contour=ring.map(v=>new T.Vector2(original[3*v],original[3*v+2]));
    const tris=T.ShapeUtils.triangulateShape(contour,[]),area=T.ShapeUtils.area(contour);
    if(tris.length!==ring.length-2||tris.some(tri=>tri.some((i,k)=>{
     const edge=key(ring[i],ring[tri[(k+1)%3]]);
     return edges.has(edge)&&!removed.has(edge);
    })))continue;
    cap=tris.flatMap(tri=>{
     const a=contour[tri[0]],b=contour[tri[1]],c=contour[tri[2]];
     const positive=(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x)>0;
     if(positive!==(area>0))tri.reverse();
     return tri.map(i=>ring[i]);
    });
   }
   if(!cap)throw Error('Could not triangulate a closed neck cap.');
   kept.push(...cap);
  }
  if(kept.length>start)newGroups.push({start,count:kept.length-start,materialIndex:0});
  if(newSources.length){
   // Append only temporary vertices. Original skin IDs, morph targets,
   // UV seam references and anatomical landmarks retain their indices.
   g.dispose();
   for(const [name,a] of Object.entries(g.attributes)){
    const data=new a.array.constructor((originalCount+newSources.length)*a.itemSize);data.set(a.array);
    newSources.forEach((source,i)=>data.set(a.array.subarray(source*a.itemSize,(source+1)*a.itemSize),(originalCount+i)*a.itemSize));
    g.setAttribute(name,new T.BufferAttribute(data,a.itemSize,a.normalized));
   }
  }
  rig.headMask={index,groups,used:new Set(kept),rim,originalCount,extension,length};
  g.setIndex(kept);g.groups=newGroups;
  updateNeckExtension(rig);
 }
 smoothSkinNormals(g);rig.mesh.boundingBox=null;rig.mesh.boundingSphere=null;
}
// Rebuild the temporary neck from the *morphed* rim. The base shares the
// retained body's exact vertices/weights. The tip is fully head-weighted.
function updateNeckExtension(rig){
 const mask=rig.headMask;if(!mask?.extension.length)return;
 const {mesh}=rig,g=mesh.geometry,p=g.attributes.position,si=g.attributes.skinIndex,sw=g.attributes.skinWeight;
 const head=mesh.skeleton.bones.findIndex(b=>(b.userData.name||b.name)==='head');
 const height=mask.length/1000;
 function weights(id,source,t){
  const w=new Map([[head,t]]);
  for(let j=0;j<4;j++){
   const bone=si.getComponent(source,j),value=sw.getComponent(source,j)*(1-t);
   if(value>0)w.set(bone,(w.get(bone)||0)+value);
  }
  const top=[...w].sort((a,b)=>b[1]-a[1]).slice(0,4),sum=top.reduce((n,e)=>n+e[1],0);
  while(top.length<4)top.push([head,0]);
  si.setXYZW(id,...top.map(e=>e[0]));sw.setXYZW(id,...top.map(e=>e[1]/sum));
 }
 for(const {loop,rings,tip} of mask.extension){
  const box=new T.Box3(),q=new T.Vector3();
  for(const id of loop)box.expandByPoint(q.fromBufferAttribute(p,id));
  const c=box.getCenter(new T.Vector3());
  // Slight posterior bias puts the tapered tip inside the head, behind
  // the jaw rather than extending toward the face.
  for(const {ids,t,radius} of rings)ids.forEach((id,i)=>{
   const source=loop[i];q.fromBufferAttribute(p,source).sub(c).multiplyScalar(radius).add(c);
   q.y+=height*t;q.z-=height*.13*t;p.setXYZ(id,q.x,q.y,q.z);
   weights(id,source,t);
  });
  p.setXYZ(tip,c.x,c.y+height,c.z-height*.13);weights(tip,loop[0],1);
 }
 p.needsUpdate=true;si.needsUpdate=true;sw.needsUpdate=true;
}
// Preserve the user's offset relative to the actual neck opening, not
// to the morphed head pivot (which moves forward as the face changes).
// The neutral reference is deliberately zero-correction for compatibility
// with earlier head records aligned against a neutral MakeHuman figure.
function headFitCorrection(rig){
 const rim=rig.headMask?.rim;
 if(!rim?.length)return new T.Vector3();
 function center(points,frame){
  const c=new T.Vector3(),p=new T.Vector3();
  for(const id of rim)c.add(p.fromArray(points,id*3));
  return c.divideScalar(rim.length).applyMatrix4(frame.clone().invert());
 }
 return center(rig.points,rig.frames.get('head')).sub(center(rig.base,rig.neutralHeadFrame));
}
function fitReplacementHead(a){
 const rig=bodyRig,box=new T.Box3(),pos=rig.mesh.geometry.attributes.position;
 for(let i=0;i<pos.count;i++)if(rig.original[3*i+1]>.61)box.expandByPoint(new T.Vector3().fromBufferAttribute(pos,i));
 const frame=rig.frames.get('head').clone().invert(),scale=a.mesh.parent.getWorldScale(new T.Vector3()).x;
 const center=box.getCenter(new T.Vector3()).applyMatrix4(frame).sub(headFitCorrection(rig));
 a.position=center.multiplyScalar(scale).toArray();
 const size=box.getSize(new T.Vector3()).multiply(rig.mesh.getWorldScale(new T.Vector3()));
 const imported=a.mesh.geometry.boundingBox.getSize(new T.Vector3());
 a.scale=Math.max(size.x,size.y,size.z)/Math.max(imported.x,imported.y,imported.z)/scale;
 // STL convention is Z up. Start in the neutral anatomical frame, so
 // importing while posed does not produce an incorrectly oriented head.
 const orientation=new T.Quaternion().setFromRotationMatrix(frame).multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1,0,0),/\.stl$/i.test(a.name)?-Math.PI/2:0));
 setAccessoryRotation(a,orientation);
}
function addAccessory(data,name,j,transform=null,replacement=null){
 if(!j)throw Error('Select a joint first.');
 replacement=transform?.replacement??replacement;
 if(replacement&&(replacement!=='Head'||!bodyRig||j.id!=='head'))throw Error('Head replacements require the MakeHuman head joint.');
 const geometry=new STLLoader().parse(data);geometry.computeBoundingBox();const box=geometry.boundingBox,sz=box.getSize(new T.Vector3());const largest=Math.max(sz.x,sz.y,sz.z);if(!Number.isFinite(largest)||largest<=0)throw Error('Invalid STL dimensions.');
 geometry.center();if(transform?.mirrored===true)reflectGeometry(geometry,new T.Matrix4().makeScale(-1,1,1));const mesh=new T.Mesh(geometry,clay);j.target.add(mesh);
 const worldScale=j.target.getWorldScale(new T.Vector3()).x;
 const a={name,data,slot,joint:j.id,mesh,scale:.3/largeOrOne(largest)/worldScale,position:[0,0,0],rotation:[0,0,0],factor:1};
 if(transform){
  Object.assign(a,transform,{mesh,data,slot:Object.hasOwn(slots,transform.slot)?transform.slot:slotFor(j)});
  slot=a.slot;$('anchor').value=j.id;
 }
 if(replacement){
  a.replacement=replacement;a.slot=slot='Head';$('anchor').value=j.id;
  a.neckExtension=Number.isFinite(a.neckExtension)?T.MathUtils.clamp(Math.round(a.neckExtension/5)*5,0,150):90;
  a.neckBlend=Number.isFinite(a.neckBlend)?T.MathUtils.clamp(Math.round(a.neckBlend*20)/20,0,4):0;
  a.headRepair=Number.isFinite(a.headRepair)?T.MathUtils.clamp(Math.round(a.headRepair*50)/50,0,.2):0;
 }
 if(Number.isInteger(a.color))setEquipmentColor(a,a.color);a.dimensions=validDimensions(a.dimensions);
 if(replacement)for(const previous of accessories.filter(item=>item.replacement===replacement)){
  previous.mesh.removeFromParent();previous.mesh.geometry.dispose();if(previous.mesh.userData.equipmentColor)previous.mesh.material.dispose();
  accessories=accessories.filter(item=>item!==previous);
 }
 accessories.push(a);activeAccessory=a;refreshBodyMasks();if(replacement&&!transform)fitReplacementHead(a);initAccessoryRotation(a);updateAccessory(a);renderAccessories();renderAccessory();align();
}
function largeOrOne(x){return x||1;}
// Quaternions store the accumulated rigid item orientation. Keep an Euler
// fallback in project JSON so older clients can still load that orientation.
function setAccessoryRotation(a,q){
 q.normalize();
 a.rotationQuat=q.toArray();
 const e=new T.Euler().setFromQuaternion(q,'XYZ');
 a.rotation=[e.x,e.y,e.z].map(T.MathUtils.radToDeg);
}
function initAccessoryRotation(a){
 const values=a.rotationQuat,q=new T.Quaternion();
 if(Array.isArray(values)&&values.length===4&&values.every(Number.isFinite)&&Math.hypot(...values)>1e-8){
  q.fromArray(values);
 }else{
  const angles=Array.isArray(a.rotation)&&a.rotation.length===3&&a.rotation.every(Number.isFinite)?a.rotation:[0,0,0];
  q.setFromEuler(new T.Euler(...angles.map(rad),'XYZ'));
 }
 setAccessoryRotation(a,q);
 const saved=a.figureStretch;
 const m=Array.isArray(saved)&&saved.length===16&&saved.every(Number.isFinite)?new T.Matrix4().fromArray(saved):new T.Matrix4();
 // Stretch is a linear transform only. Reject invalid or degenerate saved matrices.
 if(!Number.isFinite(m.determinant())||m.determinant()<=1e-12||[3,7,11,12,13,14].some(i=>m.elements[i]!==0)||m.elements[15]!==1)m.identity();
 a.figureStretch=m.toArray();
}
// The figure frame is the root's coordinate system, independent of both
// camera and attachment bone orientation. Matrices below have no translation.
function figureFrame(a){
 const parent=a.mesh.parent;parent.updateWorldMatrix(true,false);root.updateWorldMatrix(true,false);
 return root.matrixWorld.clone().invert().multiply(parent.matrixWorld).setPosition(0,0,0);
}
function figureOperation(a,operation,frame=figureFrame(a)){
 return frame.clone().invert().multiply(operation).multiply(frame);
}
const stretchOf=a=>new T.Matrix4().fromArray(a.figureStretch);
function storeStretch(a,m){
 m.setPosition(0,0,0);
 const e=m.elements;e[3]=e[7]=e[11]=0;e[15]=1;
 a.figureStretch=m.toArray();
}
function rotateAccessory(a,i,degrees){
 const axis=new T.Vector3().setComponent(i,1),frame=figureFrame(a);
 const turn=new T.Quaternion().setFromAxisAngle(axis,rad(degrees));
 const parentQ=new T.Quaternion();frame.decompose(new T.Vector3(),parentQ,new T.Vector3());parentQ.normalize();
 const old=new T.Quaternion().fromArray(a.rotationQuat);
 const next=parentQ.clone().invert().multiply(turn).multiply(parentQ).multiply(old).normalize();
 // Pre-rotate the complete linear transform in figure space. Conjugating
 // the stretch preserves prior nonuniform dimension edits when rotating.
 const correction=new T.Matrix4().makeRotationFromQuaternion(old).multiply(new T.Matrix4().makeRotationFromQuaternion(next.clone().invert()));
 storeStretch(a,figureOperation(a,new T.Matrix4().makeRotationFromQuaternion(turn),frame).multiply(stretchOf(a)).multiply(correction));
 setAccessoryRotation(a,next);updateAccessory(a);align();
}
function scaleAccessory(a,i,factor){
 const scale=new T.Vector3(1,1,1).setComponent(i,factor);
 storeStretch(a,figureOperation(a,new T.Matrix4().makeScale(...scale.toArray())).multiply(stretchOf(a)));
 updateAccessory(a);align();
}
function resetAccessoryRotation(a){
 const old=new T.Quaternion().fromArray(a.rotationQuat),r=new T.Matrix4().makeRotationFromQuaternion(old);
 storeStretch(a,r.clone().invert().multiply(stretchOf(a)).multiply(r));
 setAccessoryRotation(a,new T.Quaternion());updateAccessory(a);align();
}
function relativeSlider(box,label,neutral,min,max,step,applyDelta){
 let previous=neutral;
 const {el,out}=slider(box,label,neutral,min,max,step,value=>{
  applyDelta(value,previous);previous=value;
 });
 el.title='Relative adjustment along the figure’s axis; returns to '+neutral+' when released.';
 const recenter=()=>{previous=neutral;el.value=neutral;out.textContent=neutral.toFixed(step<1?2:0);};
 el.onchange=recenter;el.onblur=recenter;el.onpointercancel=recenter;
}
function figureOffset(a){
 const frame=figureFrame(a),f=a.mesh.parent.getWorldScale(new T.Vector3()).x;
 return new T.Vector3().fromArray(a.position).multiplyScalar(1/f).applyMatrix4(frame);
}
function setFigureOffset(a,i,value){
 const offset=figureOffset(a).setComponent(i,value);
 const f=a.mesh.parent.getWorldScale(new T.Vector3()).x;
 a.position=offset.applyMatrix4(figureFrame(a).invert()).multiplyScalar(f).toArray();
 updateAccessory(a);align();
}
function refreshAccessoryOffsets(){
 const a=activeAccessory;
 if(!a||a.source)return;
 const controls=$('accessory-edit').querySelectorAll('[data-figure-offset]');
 if(!controls.length)return;
 const values=figureOffset(a).toArray(),range=Math.max(1,Math.ceil(Math.max(...values.map(Math.abs))));
 for(const el of controls){
  const n=values[Number(el.dataset.figureOffset)];
  el.min=-range;el.max=range;el.value=n;
  el.previousElementSibling.querySelector('output').textContent=Number(n).toFixed(2);
 }
}
function updateAccessory(a){
 const j=joints.find(j=>j.id===a.joint),f=j.target.getWorldScale(new T.Vector3()).x;
 a.mesh.position.fromArray(a.position.map(x=>x/f));
 if(a.catalog)a.mesh.position.add(a.mesh.userData.fitPosition);
 else if(a.replacement==='Head'&&bodyRig)a.mesh.position.add(headFitCorrection(bodyRig));
 a.mesh.quaternion.fromArray(a.rotationQuat);
 const size=a.scale*a.factor;
 a.mesh.scale.fromArray((a.catalog?[1,1,1]:a.dimensions).map(n=>n*size));
 // A figure-axis stretch on an already rotated object need not be a
 // diagonal scale in bone space. Preserve the exact affine transform,
 // including its pivot position, and let the bone carry it with the pose.
 a.mesh.matrixAutoUpdate=false;
 a.mesh.matrix.compose(a.mesh.position,a.mesh.quaternion,a.mesh.scale).premultiply(stretchOf(a)).setPosition(a.mesh.position);
 a.mesh.matrixWorldNeedsUpdate=true;
}
const catalogMaterials=new Map();
function refitItem(a){
 const from=a.mirrored?oppositeBone(a.joint):a.joint;
 const fitted=buildItem(bodyRig,a.catalog,from,a.slot,a.dimensions);
 if(a.mirrored){
  const c=mirrorFrame(bodyRig,from,a.joint);
  reflectGeometry(fitted.geometry,c);fitted.position.applyMatrix4(c);fitted.basis.premultiply(c);
 }
 a.mesh.geometry.dispose();a.mesh.geometry=fitted.geometry;a.mesh.userData.fitPosition=fitted.position;a.mesh.userData.fitBasis=fitted.basis;
 updateAccessory(a);
}
const handSide=a=>a.joint.endsWith('.L')?'L':a.joint.endsWith('.R')?'R':a.slot==='Left hand'?'L':'R';
// 0 = open, 50 = the original equipment grip, 100 = closed fist.
// Thumb opposition mirrors across the body; local Z flexion does not.
function handPoseAngles(side,f,n,curl,adapted=false){
 const mirror=side==='L'?1:-1;
 const grip=adapted&&f===1?[[0,-10*mirror,-5],[0,0,-25],[0,0,-25]]:f===1?[[5*mirror,30*mirror,-5],[0,0,-35],[0,0,-40]]:
  [[0,0,-(f===5?50:60)],[0,0,-80],[0,0,-45]];
 const fist=adapted&&f===1?[[10*mirror,-20*mirror,-10],[0,0,-35],[0,0,-35]]:f===1?[[10*mirror,45*mirror,-15],[0,0,-55],[0,0,-60]]:
  [[0,0,-85],[0,0,-100],[0,0,-75]];
 const t=Math.max(0,Math.min(100,curl))/50;
 return grip[n-1].map((v,i)=>t<=1?v*t:v+(fist[n-1][i]-v)*(t-1));
}
function handJoints(side){
 const result=[];
 for(let f=1;f<=5;f++)for(let n=1;n<=3;n++){
  const j=joints.find(j=>j.id==='finger'+f+'-'+n+'.'+side);
  if(j)result.push({j,f,n});
 }
 return result;
}
function setHandCurl(side,curl){
 for(const {j,f,n} of handJoints(side)){
  j.values=handPoseAngles(side,f,n,curl,!!j.adapterFrame&&rigAdapter?.id==='biped-v1').map((v,i)=>angleLimit(j,i,v));apply(j);
 }
}
function gripHand(a){setHandCurl(handSide(a),50);}
// Project manually edited or saved joint angles onto the two curl segments.
// This is display-only: opening the panel never changes the actual pose.
function currentHandCurl(side,records=handJoints(side)){
 let best={curl:0,error:Infinity};
 for(const start of [0,50]){
  let dot=0,length=0;
  const vectors=records.flatMap(({j,f,n})=>{
   const a=handPoseAngles(side,f,n,start,!!j.adapterFrame&&rigAdapter?.id==='biped-v1'),b=handPoseAngles(side,f,n,start+50,!!j.adapterFrame&&rigAdapter?.id==='biped-v1');
   return j.values.map((v,i)=>[v-a[i],b[i]-a[i]]);
  });
  for(const [v,d] of vectors){dot+=v*d;length+=d*d;}
  const t=length?Math.max(0,Math.min(1,dot/length)):0;
  const error=vectors.reduce((sum,[v,d])=>sum+(v-t*d)**2,0);
  if(error<best.error)best={curl:start+50*t,error};
 }
 return best;
}
function selectedHandSide(){
 if(!bodyRig&&!joints.some(j=>j.adapterFrame))return null;
 return slot==='Left hand'?'L':slot==='Right hand'?'R':null;
}
function refreshHandControls(){
 const side=selectedHandSide(),box=$('hand-controls');
 const records=side?handJoints(side):[];
 box.hidden=records.length!==15;
 if(box.hidden)return;
 const {curl,error}=currentHandCurl(side,records),value=Math.round(curl);
 $('hand-curl').value=value;$('hand-curl-value').textContent=value+'%';
 box.querySelectorAll('[data-hand-curl]').forEach(b=>{
  const active=error<1e-6&&Math.abs(curl-Number(b.dataset.handCurl))<1e-6;
  b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));
 });
}
function changeHandCurl(curl){
 const side=selectedHandSide();
 if(!side||handJoints(side).length!==15||loading)return;
 setHandCurl(side,curl);refreshSliders();align();
}
// Upgrade only complete untouched grips from earlier catalog versions.
// Custom finger poses remain exactly as saved.
function migrateGrip(a){
 const side=handSide(a);
 const records=[];
 for(let f=1;f<=5;f++)for(let n=1;n<=3;n++){
  const j=joints.find(j=>j.id==='finger'+f+'-'+n+'.'+side);
  if(!j)return;
  records.push({f,n,v:j.values});
 }
 const oldPresets=[[[15,22,18],[42,68,48]],[[20,28,22],[50,80,60]]];
 if(oldPresets.some(p=>records.every(({f,n,v})=>v[0]===0&&v[1]===0&&v[2]===-p[f===1?0:1][n-1])))gripHand(a);
}
function addCatalog(id,location=slot,transform=null){
 const spec=catalog[id];
 if(!bodyRig||!spec||!(spec.slots?.includes(location)||(spec.hands&&location.endsWith(' hand'))) || (spec.retired&&!transform))throw Error('This item requires a compatible MakeHuman equipment slot.');
 if(spec.asset)throw Error('Use Equip selected item to load this fitted asset.');
 if(spec.cut){
  addClothing({name:spec.name,slot:location,source:{cut:spec.cut},clearance:spec.clearance,thickness:spec.thickness});return;
 }
 const anchor=joints.find(j=>j.id===(transform?.joint||$('anchor').value));
 // Catalog parts use named anatomical anchors; the ordinary STL importer
 // still accepts arbitrary joints.
 const allowed=slots[location],j=anchor&&allowed.includes(anchor.label)?anchor:joints.find(j=>j.label===allowed[0]);
 if(!j)throw Error('This item requires '+allowed[0]+'.');
 if(!catalogMaterials.has(id))catalogMaterials.set(id,new T.MeshStandardMaterial({color:spec.color,roughness:.7}));
 const mesh=new T.Mesh(new T.BufferGeometry(),catalogMaterials.get(id));mesh.userData.catalog=id;j.target.add(mesh);
 const a={name:spec.name,catalog:id,slot:location,joint:j.id,mesh,scale:1,position:[0,0,0],rotation:[0,0,0],factor:1};
 if(transform)Object.assign(a,transform,{mesh,catalog:id,joint:j.id,slot:location});
 if(Number.isInteger(a.color))setEquipmentColor(a,a.color);a.dimensions=validDimensions(a.dimensions);initAccessoryRotation(a);
 refitItem(a);
 if(spec.hands&&!transform)gripHand(a);
 accessories.push(a);slot=location;activeAccessory=a;$('anchor').value=j.id;
 renderAccessories();renderAccessory();refreshSliders();align();
}
const slots={
 Head:['Head'],Torso:['Chest','Torso','Spine'],Legs:['Left hip','Right hip','Hips'],
 Feet:['Left ankle','Right ankle'],Shoulders:['Left shoulder','Right shoulder','Left shoulder girdle','Right shoulder girdle'],
 Back:['Chest','Torso','Spine'],'Left hand':['Left wrist'],'Right hand':['Right wrist']
};
let slot='Head';
function slotFor(j){
 return Object.keys(slots).find(s=>slots[s].includes(j.label))||'Torso';
}
function chooseSlot(s,joint=null){
 slot=s;activeAccessory=null;
 const anchor=$('anchor');
 anchor.replaceChildren(...joints.map(j=>new Option(partName(j),j.id)));
 const target=joint||slots[s].map(label=>joints.find(j=>j.label===label)).find(Boolean)||(selected&&!selected.whole?selected:null);
 if(target)anchor.value=target.id;
 renderAccessories();renderAccessory();
}
function renderAccessories(){
 refreshHandControls();
 $('item-count').textContent=accessories.length+' equipped';
 $('slots').replaceChildren(...Object.keys(slots).map(s=>{
  const button=document.createElement('button'),count=document.createElement('small');
  button.textContent=s;button.setAttribute('aria-label',s+' equipment');button.dataset.slot=s;button.classList.toggle('active',s===slot);
  button.setAttribute('aria-pressed',String(s===slot));
  const items=accessories.filter(a=>a.slot===s);
  count.textContent=items.length||'';button.append(count);
  button.title=items.map(a=>a.name).join(', ')||s;
  button.onclick=()=>chooseSlot(s);return button;
 }));
 const choices=bodyRig?itemsFor(slot):[],menu=$('catalog-items'),prior=menu.value;
 $('catalog-controls').hidden=!choices.length;
 menu.replaceChildren(...choices.map(([id,spec])=>new Option(spec.name,id)));
 if(choices.some(([id])=>id===prior))menu.value=prior;
 showHairThumb();renderLibrary();
 $('replace-head').hidden=!bodyRig||slot!=='Head';
 $('clothing').hidden=!bodyRig;$('clothing-hint').hidden=!!bodyRig;
 $('cuts').replaceChildren();
 if(bodyRig)for(const [location,cut] of Object.entries({Torso:'Shirt',Legs:'Trousers',Feet:'Boots'})){
  const item=accessories.find(a=>a.source?.cut===cut);
  const button=document.createElement('button');
  button.dataset.cut=cut;
  button.textContent=(item?'✓ ':'+ ')+cut;
  button.title=item?'Edit '+cut:'Equip '+cut;
  button.classList.toggle('active',!!item);
  button.onclick=()=>{
   chooseSlot(location);
   if(item){
    activeAccessory=item;renderAccessories();renderAccessory();
   }else addClothing({name:cut,slot:location,source:{cut},clearance:cut==='Trousers' ? .009 : .019});
  };
  $('cuts').append(button);
 }
 $('accessories').replaceChildren(...accessories.filter(a=>a.slot===slot).map(a=>{
  const x=document.createElement('button');
  x.textContent=a.name+' · '+(a.replacement?'Replacement head':a.source?'Fitted':partName(joints.find(j=>j.id===a.joint)));
  x.classList.toggle('active',activeAccessory===a);
  x.onclick=()=>{activeAccessory=a;if(a.joint)$('anchor').value=a.joint;renderAccessories();renderAccessory();};
  return x;
 }));
}
function addClothing({name,slot:location,source,clearance=.012,thickness,folds,hairRelief,libraryName,libraryFolder}){
 if(!bodyRig||!Object.hasOwn(slots,location))throw Error('Fitted clothing requires MakeHuman and a valid slot.');
 const mesh=garment(bodyRig,source);
 const spec=source.asset?catalog[source.asset]:Object.values(catalog).find(d=>d.cut&&d.cut===source.cut);
 // Older projects only stored clearance. Migrate untouched catalog defaults
 // while preserving explicit custom clearances and ordinary imported clothing.
 if(thickness===undefined&&spec?.oldClearance!==undefined&&clearance===spec.oldClearance)clearance=spec.clearance;
 thickness=Number.isFinite(thickness)?T.MathUtils.clamp(thickness,.002,.06):spec?.thickness??.022;
 clearance=Number.isFinite(clearance)?T.MathUtils.clamp(clearance,0,.06):.012;
 mesh.userData.fit(clearance,thickness);
 // Only one catalog hairstyle at a time; preserve hats, helmets and
 // imported accessories. Replace only after the new mesh has fitted.
 if(spec?.hair){
  for(const previous of accessories.filter(a=>a.slot===location&&catalog[a.source?.asset]?.hair)){
   previous.mesh.removeFromParent();previous.mesh.geometry.dispose();if(!disposeHairSurface(previous.mesh))previous.mesh.material.dispose();
   accessories=accessories.filter(a=>a!==previous);
  }
 }
 bodyRig.mesh.add(mesh);
 slot=location;activeAccessory={name,slot,source,clearance,thickness,mesh,libraryName,libraryFolder};
 if(spec?.hair){mesh.userData.equipmentColor=true;activeAccessory.hairRelief=Number.isFinite(hairRelief)?T.MathUtils.clamp(hairRelief,0,.3):defaultHairRelief;}
 if(spec?.hair)setHairColor(bodyRig,"#"+mesh.material.color.getHexString());
 if(hasFolds(source.cut))activeAccessory.folds=foldSettings(folds);
 const a=activeAccessory;
 accessories.push(a);refreshBodyMasks();renderAccessories();renderAccessory();align();
 if(spec?.hair&&!spec.retired){
  a.hairMaterialReady=(async()=>{
   let loaded;
   try{
    loaded=await loadHairMaterial(source.asset);
    if(!accessories.includes(a)){
     for(const t of Object.values(loaded.material))if(t?.isTexture)t.dispose();
     loaded.material.dispose();return;
    }
    shoulderSurface?.restore(mesh);
    installHairSurface(mesh,loaded.data,loaded.material);align();
   }catch(error){
    if(loaded&&!mesh.userData.printHairGeometry){
     for(const t of Object.values(loaded.material))if(t?.isTexture)t.dispose();
     loaded.material.dispose();
    }
    console.warn('Hair material:',error.message);
    a.hairMaterialError=error.message;
   }
  })();
 }
 return a;
}
$('clothes-file').onchange=async e=>{
 const files=[...e.target.files],rig=bodyRig,location=slot;
 e.target.value='';
 const map=files.find(f=>/\.mhclo$/i.test(f.name)),obj=files.find(f=>/\.obj$/i.test(f.name));
 if(!map||!obj||files.length!==2)return msg('Select one .mhclo and its .obj together.');
 try{
  const [mapping,data]=await Promise.all([map.text(),obj.text()]);
  if(rig!==bodyRig)return;
  const expected=mapping.match(/^\s*obj_file[ \t]+([^\r\n#]+)/m)?.[1].trim().split(/[\\/]/).pop();
  if(expected&&expected.toLowerCase()!==obj.name.toLowerCase())throw Error('Select '+expected+' with this clothing map.');
  addClothing({name:map.name,slot:location,source:{mapping,obj:data}});
  msg('Fitted '+map.name);
 }catch(err){msg(err.message);}
};
$('import-clothes').onclick=()=>$('clothes-file').click();
// Source is parsed as a temporary independent scene; current body, pose and
// other equipment stay in place, and only the resulting mapping is saved.
$('extract-trousers').onclick=()=>$('trousers-file').click();
$('trousers-file').onchange=async e=>{
 const file=e.target.files[0],rig=bodyRig,button=$('extract-trousers');
 e.target.value='';if(!file||!rig)return;
 button.disabled=true;msg('Extracting sculpted trousers…');
 let imported;
 try{
  const waist=$('trousers-waist').valueAsNumber,hem=$('trousers-hem').valueAsNumber;
  imported=(await gltfLoader().parseAsync(await file.arrayBuffer(),'')).scene;
  if(rig!==bodyRig)return;
  const extracted=clippedTrousers(imported,{waist,hem,relief:$('trousers-relief').valueAsNumber}),source=fitTrousers(extracted,rig,{waistAllowance:$('trousers-allowance').valueAsNumber,seatAllowance:$('trousers-seat').valueAsNumber});
  const name=file.name.replace(/\.glb$/i,'').replace(/[^a-zA-Z0-9 _-]+/g,'_').replace(/^[ _-]+/,'').trim().slice(0,105)||'Imported';
  addClothing({name:name+' trousers',slot:'Legs',source,clearance:.001,thickness:.012});
  msg('Extracted '+extracted.triangles.length+' outer triangles'+(extracted.hasRelief?' · texture relief baked':' · geometry only')+(activeAccessory.source.hideBody?' · body masked':' · body mask disabled'));
 }catch(err){msg(err.message);console.error(err);}
 finally{
  if(imported){const materials=new Set(),textures=new Set();imported.traverse(o=>{
   if(o.isMesh){o.geometry.dispose();for(const m of Array.isArray(o.material)?o.material:[o.material])materials.add(m);}
  });for(const m of materials){for(const k of Object.keys(m))if(m[k]?.isTexture)textures.add(m[k]);m.dispose();}for(const t of textures)t.dispose();}
  button.disabled=false;
 }
};

// Independent extraction workspace. The source remains the selected GLB;
// the mannequin and cut lines are strictly viewport helpers, never exportable.
function editShape(values){
 if(!extraction&&registeredShape){
  if(busy||loading)return;
  registeredShape.editor.edit(values);align();return;
 }
 if(!extraction){shapeBody(values);return;}
 deformShape(extraction.rig,values);refreshExtraction(false);
}
function refreshReferenceMaterials(){
 if(!extraction)return;
 for(const m of extraction.materials)m.dispose();
 extraction.materials=[];
 const opacity=num('reference-opacity')/100;
 for(const [mesh,m] of glbMaterials){
  const base=glbAppearance.clay?m.neutral:m.original;
  const clone=material=>{
   const copy=material.clone();copy.opacity=material.opacity*opacity;copy.transparent=opacity<1||material.transparent;
   copy.depthWrite=opacity===1&&material.depthWrite;extraction.materials.push(copy);return copy;
  };
  mesh.material=Array.isArray(base)?base.map(clone):clone(base);
  mesh.renderOrder=opacity<1?2:0;
 }
}
function lockReferencePose(locked){
 for(const el of document.querySelectorAll('#sliders input,#reset-joint,#drag-axis'))el.disabled=locked;
 showStockPose();
}
function stopExtraction(message){
 if(!extraction)return;
 const state=extraction;extraction=null;
 scene.remove(state.group);
 disposable(state.group);state.line.geometry.dispose();state.line.material.dispose();state.proxy.material.dispose();state.marker.material.dispose();
 state.rig.mesh.geometry.dispose();
 for(const m of state.materials)m.dispose();
 for(const [mesh,m] of glbMaterials){mesh.material=glbAppearance.clay?m.neutral:m.original;mesh.renderOrder=state.orders.get(mesh)||0;}
 $('reference-controls').hidden=true;$('start-reference').hidden=false;
 $('preview-detail').disabled=false;lockReferencePose(false);renderShape();updateHandles();if(message)msg(message);
}
function referenceOptions(relief=0){
 return {waist:num('reference-waist'),hem:num('reference-hem'),relief};
}
function refreshExtraction(recut,refit=false){
 const state=extraction;if(!state)return;
 try{
  if(recut||!state.cut){
   state.cut=clippedTrousers(model,referenceOptions());
   const positions=cutSegments(state.cut);
   state.line.geometry.dispose();state.line.geometry=new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute(positions,3));
  }
  const correctTorso=$('reference-torso-correction').checked;
  const alignment=referenceAlignment(model,state.rig,{correctTorso,refit,fitSamples:state.fitSamples,pose:state.pose,jointOffsets:state.jointOffsets,legSource:state.cut,refitLegs:refit&&$('reference-leg-correction').checked,legSamples:state.legSamples,correctLegs:$('reference-leg-correction').checked,legProfile:state.legProfile});
  if(refit&&correctTorso)state.fitSamples=alignment.registration;
  if(refit&&$('reference-leg-correction').checked)state.legSamples=alignment.legRegistration;
  state.alignment=alignment;updateReferenceMarker();
  const fittedSegments=Object.values(alignment.legRegistration).flatMap(Object.values).filter(samples=>samples.length>=4).length;
  $('reference-leg-fit-status').textContent=!$('reference-leg-correction').checked?'Automatic leg fit disabled.':fittedSegments?'Automatic fit: '+fittedSegments+' of 4 leg segments.':'Click Refit to estimate leg alignment.';
  const minimum=num('reference-minimum'),issues=referenceClearance(state.cut,alignment,minimum);
  const geometry=state.proxy.geometry,position=geometry.attributes.position,color=geometry.attributes.color;
  const normalColor=new T.Color(0xc7bba6),bad=new T.Color(0xff3535);
  alignment.positions.forEach((p,i)=>{position.setXYZ(i,p.x,p.y,p.z);const c=issues[i]?bad:normalColor;color.setXYZ(i,c.r,c.g,c.b);});
  position.needsUpdate=color.needsUpdate=true;geometry.computeVertexNormals();geometry.computeBoundingSphere();
  const count=issues.filter(Boolean).length;
  $('reference-fit-status').textContent=count?count+' reference vertices too close to or outside the garment':'Reference clears the selected garment surface.';
  $('save-reference').disabled=false;
 }catch(err){state.cut=null;state.alignment=null;$('reference-fit-status').textContent=err.message;$('save-reference').disabled=true;}
}
async function startExtraction(saved=null){
 if(loading||busy||extraction||!rigAdapter)return;
 const selectedModel=model,button=$('start-reference');button.disabled=true;
 try{
  finishDrag();clearDetailPreview();
  if(root.quaternion.angleTo(new T.Quaternion())>1e-7||joints.some(j=>j.values.some(v=>Math.abs(v)>.001)))resetPose();
  msg('Loading anatomical reference…');
  const gltf=await gltfLoader().loadAsync('vendor/bundled/MakeHuman.glb'),rig=await loadShapeRig(gltf.scene);
  if(model!==selectedModel){disposable(gltf.scene);return;}
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(new Float32Array(rig.indices.length*3),3));
  geometry.setAttribute('color',new T.Float32BufferAttribute(new Float32Array(rig.indices.length*3),3));
  geometry.setIndex(rig.restIndex.clone());
  const proxy=new T.Mesh(geometry,new T.MeshStandardMaterial({vertexColors:true,roughness:.75,side:T.DoubleSide}));
  proxy.frustumCulled=false;
  const line=new T.LineSegments(new T.BufferGeometry(),new T.LineBasicMaterial({color:0xffce48,transparent:true,depthTest:false,depthWrite:false}));
  const marker=new T.Mesh(new T.SphereGeometry(.013,12,8),new T.MeshBasicMaterial({color:0x79e1ff,depthTest:false,depthWrite:false,transparent:true}));
  marker.renderOrder=21;marker.visible=false;
  line.renderOrder=20;const group=new T.Group();group.add(proxy,line,marker);scene.add(group);
  extraction={rig,proxy,line,marker,group,pose:sanitizeReferencePose(saved?.referencePose),jointOffsets:sanitizeReferenceOffsets(saved?.referenceOffsets),fitSamples:Array.isArray(saved?.fitSamples)?saved.fitSamples:null,legSamples:saved?.legSamples||null,legProfile:sanitizeLegProfile(saved?.legProfile),materials:[],orders:new Map([...glbMaterials.keys()].map(m=>[m,m.renderOrder]))};
  if(saved){
   for(const [id,value] of Object.entries(saved.details||{})){
    const field=rig.details.fields.get(id);
    if(field&&Number.isFinite(value))rig.detailValues[id]=T.MathUtils.clamp(Math.round(value),field.min,100);
   }
   for(const id of ['waist','hem','minimum','relief','opacity'])if(Number.isFinite(saved[id])){
    const e=$('reference-'+id);e.value=T.MathUtils.clamp(saved[id],Number(e.min),Number(e.max));
   }
   $('reference-folder').value=typeof saved.folder==='string'?saved.folder.slice(0,200):'';
  }
  $('reference-torso-correction').checked=saved?.correctTorso!==false;
  $('reference-leg-correction').checked=saved?.correctLegs!==false;
  $('reference-leg-side').value=['both','L','R'].includes(saved?.legSide)?saved.legSide:'both';
  $('reference-leg-panel').open=!!saved?.legProfile&&['L','R'].some(side=>['thigh','calf'].some(part=>extraction.legProfile[side][part].offset||extraction.legProfile[side][part].depth!==100));
  const values=rig.values.map((value,i)=>Number.isFinite(saved?.values?.[i])?T.MathUtils.clamp(saved.values[i],0,100):value);
  deformShape(rig,values);
  $('reference-opacity-value').textContent=$('reference-opacity').value+'%';
  $('reference-name').value=typeof saved?.name==='string'?saved.name.slice(0,120):(currentProjectName||'Extracted')+' trousers';
  $('reference-controls').hidden=false;button.hidden=true;$('preview-detail').disabled=true;
  $('reference-pose-joint').replaceChildren(...referenceJoints.map(([id,label])=>new Option(label,id)));
  $('reference-pose-joint').value=referenceJoints.some(([id])=>id===saved?.referenceJoint)?saved.referenceJoint:'upperleg01.L';
  $('reference-pose-panel').open=Object.keys(extraction.pose).length>0||Object.keys(extraction.jointOffsets).length>0;
  refreshReferenceMaterials();renderShape();renderReferencePose();renderLegProfile();updateHandles();lockReferencePose(true);refreshExtraction(true);
  msg('Fit the reference body using the shape controls; yellow lines mark the cuts.');
 }catch(err){stopExtraction();msg(err.message);console.error(err);}
 finally{button.disabled=false;}
}
function updateReferenceMarker(){
 const s=extraction;if(!s)return;
 const p=s.alignment?.referencePositions.get($('reference-pose-joint').value);
 s.marker.visible=$('reference-pose-panel').open&&!!p;
 if(p)s.marker.position.copy(p);
}
function renderReferencePose(){
 const s=extraction;if(!s)return;
 const id=$('reference-pose-joint').value,box=$('reference-pose-sliders'),angles=s.pose[id]||[0,0,0];box.replaceChildren();
 ['X rotation','Y rotation','Z rotation'].forEach((label,i)=>{
  const {el}=slider(box,label,angles[i],-90,90,1,value=>{
   const next=(s.pose[id]||[0,0,0]).slice();next[i]=value;
   if(next.some(v=>v!==0))s.pose[id]=next;else delete s.pose[id];
   refreshExtraction(false);
  });
  el.id='reference-pose-'+['x','y','z'][i];
 });
 const offsets=s.jointOffsets[id]||[0,0,0];
 ['X offset (mm)','Y offset (mm)','Z offset (mm)'].forEach((label,i)=>{
  const {el}=slider(box,label,offsets[i],-referenceOffsetLimit,referenceOffsetLimit,1,value=>{
   const next=(s.jointOffsets[id]||[0,0,0]).slice();next[i]=value;
   if(next.some(v=>v!==0))s.jointOffsets[id]=next;else delete s.jointOffsets[id];
   refreshExtraction(false);
  });
  el.id='reference-offset-'+['x','y','z'][i];
 });
 updateReferenceMarker();
}
$('reference-pose-joint').onchange=renderReferencePose;
$('reference-pose-panel').ontoggle=updateReferenceMarker;
$('reference-reset-joint').onclick=()=>{
 if(!extraction)return;delete extraction.pose[$('reference-pose-joint').value];delete extraction.jointOffsets[$('reference-pose-joint').value];renderReferencePose();refreshExtraction(false);
};
$('reference-reset-pose').onclick=()=>{
 if(!extraction)return;extraction.pose={};extraction.jointOffsets={};renderReferencePose();refreshExtraction(false);msg('Reference pose reset to automatic alignment.');
};
function renderLegProfile(){
 const state=extraction;if(!state)return;
 const box=$('reference-leg-sliders'),side=$('reference-leg-side').value,sides=side==='both'?['L','R']:[side];
 box.replaceChildren();
 for(const part of ['thigh','calf'])for(const key of ['offset','depth']){
  const name=part[0].toUpperCase()+part.slice(1);
  const value=Math.round(sides.reduce((sum,side)=>sum+state.legProfile[side][part][key],0)/sides.length);
  const {el}=slider(box,name+(key==='offset'?' forward/back (mm)':' depth (%)'),value,key==='offset'?-50:50,key==='offset'?50:150,1,v=>{
   for(const side of sides)state.legProfile[side][part][key]=v;
   refreshExtraction(false);
  });
  el.id='reference-leg-'+part+'-'+key;
 }
}
$('reference-leg-side').onchange=renderLegProfile;
$('reference-leg-correction').onchange=()=>refreshExtraction(false);
$('reference-leg-reset').onclick=()=>{
 if(!extraction)return;
 const sides=$('reference-leg-side').value==='both'?['L','R']:[$('reference-leg-side').value];
 const neutral=sanitizeLegProfile(null);
 for(const side of sides)extraction.legProfile[side]=neutral[side];
 renderLegProfile();refreshExtraction(false);
};
$('reference-leg-clear-fit').onclick=()=>{
 if(!extraction)return;extraction.legSamples=null;refreshExtraction(false);msg('Automatic leg profile correction cleared.');
};
$('reference-refit').onclick=()=>{
 if(!extraction)return;
 refreshExtraction(false,true);
 if(extraction.alignment)msg('Refitted alignment to current body shape; manual pose and leg adjustments retained.');
};
$('start-reference').onclick=()=>startExtraction();
$('stop-reference').onclick=()=>stopExtraction('Clothing fitting closed');
$('reference-opacity').oninput=()=>{$('reference-opacity-value').textContent=$('reference-opacity').value+'%';refreshReferenceMaterials();};
for(const id of ['reference-waist','reference-hem'])$(id).oninput=()=>refreshExtraction(true);
$('reference-minimum').oninput=()=>refreshExtraction(false);
$('reference-torso-correction').onchange=()=>refreshExtraction(false);
$('save-reference').onclick=async()=>{
 const state=extraction;if(!state?.alignment)return;
 const name=$('reference-name').value.trim(),folder=$('reference-folder').value.trim();
 if(!name){msg('Enter an equipment name.');return;}
 const button=$('save-reference');button.disabled=true;
 try{
  msg('Extracting the fitted clothing…');
  await new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
  if(state!==extraction)return;
  const cut=clippedTrousers(model,referenceOptions(num('reference-relief')));
  const {source,corrected}=fitReferenceTrousers(cut,state.rig,state.alignment,{minimum:num('reference-minimum')});
  if(corrected>cut.vertices.length*.02&&!confirm(Math.round(100*corrected/cut.vertices.length)+'% of garment vertices need clearance correction. Continue with the adjusted surface, or cancel to refine the reference body?')){msg('Adjust the reference body and retry.');return;}
  const record={version:1,rig:'makehuman',item:{name,slot:'Legs',source,clearance:.001,thickness:Math.max(.002,num('reference-minimum')*.001)},grip:null};
  try{await saveEquipmentRecord(record,true,folder);}
  catch(err){if(err.status!==409||!confirm('Replace saved equipment "'+name+'"?'))throw err;await saveEquipmentRecord(record,false,folder);}
  msg('Saved '+name+' to MakeHuman equipment · '+cut.triangles.length+' outer triangles'+(corrected?' · '+corrected+' vertices adjusted for clearance':''));
 }catch(err){msg(err.message);console.error(err);}
 finally{if(state===extraction)button.disabled=false;}
};

let hairThumbs=null,hairThumbRequest=0;
async function showHairThumb(){
 const id=$('catalog-items').value,req=++hairThumbRequest;
 $('hair-thumb').hidden=true;
 if(!catalog[id]?.stock)return;
 try{
  hairThumbs ||= await readGzipJSON('./vendor/bundled/stock-hair-thumbs.json.gz');
  if(req!==hairThumbRequest)return;
  const entry=hairThumbs.find(a=>a.id===id);
  if(entry){$('stock-hair-thumb').src='data:image/png;base64,'+entry.thumbnail;$('stock-hair-thumb').alt=catalog[id].name;$('hair-thumb').hidden=false;}
 }catch(e){console.warn(e.message);}
}
$('catalog-items').onchange=showHairThumb;
const fittedAssetCache=new Map();
$('equip-catalog').onclick=async()=>{
 const id=$('catalog-items').value,spec=catalog[id],location=slot,rig=bodyRig;
 if(!spec?.asset){try{addCatalog(id);}catch(err){msg(err.message);}return;}
 const button=$('equip-catalog');button.disabled=true;
 try{
  msg('Loading '+spec.name+'…');
  if(!fittedAssetCache.has(id)){
   const response=await fetch('./vendor/bundled/equipment/'+id+'.json.gz');
   if(!response.ok)throw Error('Missing bundled equipment: '+spec.name);
   const stream=response.body.pipeThrough(new DecompressionStream('gzip'));
   fittedAssetCache.set(id,await new Response(stream).json());
  }
  if(rig!==bodyRig)return;
  const equipped=addClothing({name:spec.name,slot:location,source:{...fittedAssetCache.get(id),asset:id,color:spec.hair?parseInt(rig.appearance.hair.slice(1),16):spec.color},clearance:spec.clearance,thickness:spec.thickness});
  await equipped.hairMaterialReady;
  if(accessories.includes(equipped))msg('Equipped '+spec.name+(equipped.hairMaterialError?' · texture unavailable (solid preview)':''));
 }catch(err){msg(err.message);console.error(err);}finally{button.disabled=false;}
};
$('anchor').onchange=()=>{
 const a=activeAccessory;
 if(!a||a.source)return;
 if(a.replacement){$('anchor').value=a.joint;msg('Replacement heads must remain on the head joint');return;}
 const j=joints.find(j=>j.id===$('anchor').value);
 if(a.catalog&&!slots[a.slot].includes(j.label)){$('anchor').value=a.joint;msg('Choose a joint in this equipment slot');return;}
 if(a.joint!==j.id)delete a.savedGrip;
 a.joint=j.id;j.target.add(a.mesh);
 if(a.catalog)refitItem(a);else updateAccessory(a);renderAccessories();renderAccessory();align();
};
function setEquipmentColor(a,color){
 if(!Number.isInteger(color)||color<0||color>0xffffff)return;
 if(!a.mesh.userData.equipmentColor){a.mesh.material=a.mesh.material.clone();a.mesh.userData.equipmentColor=true;}
 a.mesh.material.color.setHex(color);
 a.mesh.userData.printHairMaterial?.color.setHex(color);
 if(a.source){a.source={...a.source,color};}else a.color=color;
}
function reportNeckPreview(text,error=false){
 const status=$('neck-preview-status');if(!status)return;status.textContent=text;status.hidden=!text;status.className=error?'neck-preview-error':'muted';
}
function renderAccessory(){
 const box=$('accessory-edit');box.replaceChildren();const a=activeAccessory;if(!a)return;
 if(a.replacement){
  const hint=document.createElement('p');hint.className='muted';hint.textContent='Original head hidden. Neck extension tapers into the imported head (90 model mm by default, 0 = flat cut). Adjust the replacement to overlap it. Remove this item to restore the original head.';box.append(hint);
  slider(box,'Neck extension (model mm)',a.neckExtension,0,150,5,value=>{
   a.neckExtension=value;refreshBodyMasks();align();
   reportNeckPreview('');if(previewPending)msg('Neck extension changed · preview again after the current operation');
  });
  const {el}=slider(box,'Neck blend (mm)',a.neckBlend,0,4,.05,value=>{
   if(value>0&&a.neckBlend===0)$('repair').checked=false;
   a.neckBlend=value;reportNeckPreview('');if(previewPending){clearDetailPreview();msg('Blend setting changed · preview again after the current operation');}
  });
  el.onchange=()=>{if(detailPreview){clearDetailPreview();previewDetail(true);}};
  slider(box,'Head repair voxel (mm)',a.headRepair,0,.2,.02,value=>{
   a.headRepair=value;clearDetailPreview();reportNeckPreview('');if(previewPending)msg('Repair setting changed · preview again after the current operation');
  });
  const preview=document.createElement('button');preview.id='preview-neck';preview.className='wide';preview.textContent='Preview neck blend';preview.disabled=previewPending;
  preview.onclick=()=>{if(a.neckBlend<=0){reportNeckPreview('Set Neck blend above zero first.');msg('Set Neck blend above zero first');return;}previewDetail(true);};box.append(preview);
  const status=document.createElement('p');status.id='neck-preview-status';status.setAttribute('role','status');status.hidden=true;box.append(status);
  const explanation=document.createElement('p');explanation.className='muted';explanation.textContent='0 = off. Blend only within this distance of the join at print size. Requires overlapping meshes and Blender; simple open head boundaries are capped automatically. Head repair voxel: 0 = automatic local cleanup; try 0.04 mm if it fails. Above zero, remeshes defective heads instead; smaller voxels preserve finer detail. The saved asset is unchanged. Keep whole-figure voxel repair off.';box.append(explanation);
 }
 const colorLabel=document.createElement('label'),colorInput=document.createElement('input');
 colorLabel.textContent='Colour';colorInput.type='color';colorInput.value='#'+a.mesh.material.color.getHexString();
 colorInput.onchange=()=>{setEquipmentColor(a,parseInt(colorInput.value.slice(1),16));if(bodyRig&&catalog[a.source?.asset]?.hair)setHairColor(bodyRig,colorInput.value);align();};
 colorLabel.append(colorInput);box.append(colorLabel);
 if(a.source){
  if(a.source.bodyMask){
   const label=document.createElement('label'),toggle=document.createElement('input');
   label.className='toggle';toggle.type='checkbox';toggle.checked=a.source.hideBody!==false;
   label.append(toggle,' Hide body under garment');box.append(label);
   toggle.onchange=()=>{a.source={...a.source,hideBody:toggle.checked};refreshBodyMasks();align();toggle.checked=a.source.hideBody!==false;};
  }
  slider(box,'Clearance (model mm)',a.clearance*1000,0,60,1,val=>{a.clearance=val/1000;shoulderSurface?.restore(a.mesh);a.mesh.userData.fit(a.clearance,a.thickness);align();});
  slider(box,'Thickness (model mm)',a.thickness*1000,2,60,1,val=>{a.thickness=val/1000;shoulderSurface?.restore(a.mesh);a.mesh.userData.fit(a.clearance,a.thickness);align();});
  if(catalog[a.source.asset]?.hair){
   slider(box,'Hair relief (print mm)',a.hairRelief??defaultHairRelief,0,.3,.01,value=>{a.hairRelief=value;clearDetailPreview();});
   const hint=document.createElement('p');hint.className='muted';hint.textContent='Physical strand detail in Smooth or Fine preview and STL; 0 = off.';box.append(hint);
  }
  if(a.folds){
   const controls=document.createElement('details');controls.open=true;
   const title=document.createElement('summary');title.textContent='Fabric detail';controls.append(title);box.append(controls);
   for(const [key,label,min,max,step] of [['depth','Fold depth (model mm)',0,40,1],['size','Fold size (%)',40,200,5],['density','Fold density',1,8,.5],['texture','Fabric texture (model mm)',0,10,.5],['stiffness','Fabric stiffness (%)',0,100,5]])
    slider(controls,label,a.folds[key],min,max,step,value=>{a.folds[key]=value;align();});
   const hint=document.createElement('p');hint.className='muted';hint.textContent='Visible in Smooth or Fine detail preview and STL export.';controls.append(hint);
  }
 }else{
 slider(box,'Size',a.factor,.1,5,.05,val=>{a.factor=val;updateAccessory(a);align();});
 const hint=document.createElement('p');hint.className='muted';hint.textContent='Figure axes: X left/right, Y up/down, Z forward/back. Dimension and rotation adjustments return to 1 or 0 on release.';box.append(hint);
 ['X width','Y height','Z depth'].forEach((label,i)=>relativeSlider(box,label,1,.25,3,.05,(value,previous)=>scaleAccessory(a,i,value/previous)));
 const resetSize=document.createElement('button');resetSize.className='wide';resetSize.textContent='Reset dimensions';
 resetSize.onclick=()=>{a.dimensions=[1,1,1];storeStretch(a,new T.Matrix4());if(a.catalog)refitItem(a);else updateAccessory(a);align();renderAccessory();};box.append(resetSize);
 const offsets=figureOffset(a).toArray(),range=Math.max(1,Math.ceil(Math.max(...offsets.map(Math.abs))));
 ['X','Y','Z'].forEach((axis,i)=>{
  const {el}=slider(box,axis+' offset',offsets[i],-range,range,.01,value=>setFigureOffset(a,i,value));
  el.dataset.figureOffset=i;
 });
 ['X','Y','Z'].forEach((axis,i)=>relativeSlider(box,axis+' rotation',0,-180,180,1,(value,previous)=>rotateAccessory(a,i,value-previous)));
 const reset=document.createElement('button');reset.className='wide';reset.textContent='Reset rotation';
 reset.onclick=()=>{resetAccessoryRotation(a);renderAccessory();};box.append(reset);
 }
 if(a.savedGrip||a.catalog&&catalog[a.catalog].hands||rigAdapter&&/^wrist\.[LR]$/.test(a.joint)&&handJoints(handSide(a)).length===15){
  const grip=document.createElement('button');grip.className='wide';grip.textContent='Grip item';
  grip.onclick=()=>{if(a.savedGrip)applySavedGrip(a.savedGrip);else{gripHand(a);refreshSliders();align();}};box.append(grip);
 }
 const destination=mirrorDestination(a);
 if(destination){
  const move=document.createElement('button'),copy=document.createElement('button');
  move.className=copy.className='wide';move.textContent='Mirror to '+partName(destination.joint);copy.textContent='Mirror copy to '+partName(destination.joint);
  move.onclick=()=>mirrorActiveEquipment(a,false);copy.onclick=()=>mirrorActiveEquipment(a,true);box.append(move,copy);
 }
 const save=document.createElement('button');save.className='wide';save.textContent='Save to equipment library';save.onclick=()=>openEquipmentSave(a);box.append(save);
 const remove=document.createElement('button');remove.className='wide danger';remove.textContent='Remove item';remove.onclick=()=>{a.mesh.removeFromParent();a.mesh.geometry.dispose();accessories=accessories.filter(x=>x!==a);if(!disposeHairSurface(a.mesh)&&a.mesh.userData.equipmentColor)a.mesh.material.dispose();activeAccessory=null;refreshBodyMasks();align();renderAccessories();renderAccessory();};box.append(remove);
}
// Server-persistent, portable equipment records. The user's current pose is
// never baked into the rigid mesh: keep the attachment transform in bone space.
let libraryItems=[],libraryRequest=0,saveCandidate=null;
function rigKey(){
 if(kind!=='glb')return kind;
 // Imported rigs require matching joint IDs and bind orientations; never
 // silently reinterpret a saved local transform on an unrelated skeleton.
 let hash=2166136261;
 const signature=(rigAdapter?.id||'')+JSON.stringify(joints.map(j=>[j.id,j.object.parent?.name,j.rest?.toArray()]));
 for(let i=0;i<signature.length;i++)hash=Math.imul(hash^signature.charCodeAt(i),16777619);
 return 'glb:'+ (hash>>>0).toString(16);
}
function mirrorDestination(item){
 if(!bodyRig||item.source||item.fitted)return null;
 const id=oppositeBone(item.joint),j=joints.find(j=>j.id===id);
 if(!j||!bodyRig.frames.has(item.joint)||!bodyRig.frames.has(id))return null;
 const location=item.slot==='Left hand'?'Right hand':item.slot==='Right hand'?'Left hand':item.slot;
 return {joint:j,slot:location};
}
function savedPath(entry){return entry.folder?entry.folder+"/"+entry.name:entry.name;}
function renderLibrary(){
 const menu=$('library-items'),prior=menu.value,rig=rigKey(),choices=[];
 for(const e of libraryItems.filter(e=>e.rig===rig)){
  if(e.slot===slot&&(e.fitted?!!bodyRig:joints.some(j=>j.id===e.joint)))choices.push([savedPath(e),e.id]);
  const dest=mirrorDestination(e);
  if(dest?.slot===slot)choices.push([savedPath(e)+' (mirrored to '+partName(dest.joint)+')',e.id+':mirror']);
 }
 menu.replaceChildren(...choices.map(([name,id])=>new Option(name,id)));
 if(!choices.length)menu.append(new Option('No saved items',''));
 if(choices.some(([,id])=>id===prior))menu.value=prior;
 menu.disabled=!choices.length;
 for(const id of ['equip-library','export-library','delete-library'])$(id).disabled=!choices.length;
}
function librarySelection(){
 const [id,mode]=$('library-items').value.split(':');
 return {id,mirror:mode==='mirror'};
}
async function libraryAPI(path='',options={}){
 const r=await fetch('/api/equipment'+path,options);
 if(!r.ok){const error=Error(await r.text()||'Equipment library unavailable.');error.status=r.status;throw error;}
 return r.json();
}
async function refreshLibrary(report=false){
 const request=++libraryRequest;
 try{
  const entries=await libraryAPI();
  if(request!==libraryRequest)return;
  libraryItems=entries;renderLibrary();
  if(report)msg('Equipment library refreshed');
 }catch(e){if(request===libraryRequest&&report)msg(e.message);}
}
function captureGrip(a){
 if(!(bodyRig||rigAdapter)||!/^wrist\.[LR]$/.test(a.joint||'')||handJoints(handSide(a)).length!==15)return null;
 const side=a.joint.at(-1),grip={};
 for(const j of joints)if(/^finger[1-5]-[1-3]\.[LR]$/.test(j.id)&&j.id.endsWith('.'+side)){
  syncJoint(j);grip[j.id]=j.values.slice();
 }
 return Object.keys(grip).length?grip:null;
}
function applySavedGrip(grip){
 for(const [id,values] of Object.entries(grip||{})){
  const j=joints.find(j=>j.id===id);
  if(!j||!Array.isArray(values)||values.length!==j.axes.length||!values.every(Number.isFinite))continue;
  j.values=values.map((v,i)=>angleLimit(j,i,v));apply(j);
 }
 refreshSliders();align();
}
function openEquipmentSave(a){
 saveCandidate={item:a,model};
 const dialog=$('save-equipment-dialog');
 $('equipment-folder').value=typeof a.libraryFolder==='string'?a.libraryFolder:'';
 $('equipment-name').value=(typeof a.libraryName==='string'?a.libraryName:a.name.replace(/\.(stl|obj|glb|mhclo)$/i,'')).slice(0,120);
 const grip=captureGrip(a);
 $('equipment-grip-control').hidden=!grip;$('equipment-grip').checked=!!grip;
 $('equipment-save-error').textContent='';dialog.showModal();$('equipment-name').select();
}
function equipmentRecord(a,name,withGrip){
 const item={name,slot:a.slot};if(Number.isInteger(a.color))item.color=a.color;
 if(a.source)Object.assign(item,{source:a.source,clearance:a.clearance,thickness:a.thickness,folds:a.folds,hairRelief:a.hairRelief});
 else{
  const j=joints.find(j=>j.id===a.joint);
  if(!j)throw Error('Attachment joint no longer exists.');
  Object.assign(item,{joint:a.joint,scale:a.scale,factor:a.factor,position:a.position.slice(),rotation:a.rotation.slice(),rotationQuat:a.rotationQuat.slice(),dimensions:a.dimensions.slice(),figureStretch:a.figureStretch.slice(),boneScale:j.target.getWorldScale(new T.Vector3()).x,mirrored:a.mirrored===true});
  if(a.catalog)item.catalog=a.catalog;else item.data=b64(a.data);if(a.replacement){item.replacement=a.replacement;item.neckExtension=a.neckExtension;item.neckBlend=a.neckBlend;item.headRepair=a.headRepair;}
 }
 return {version:1,rig:rigKey(),item,grip:withGrip?captureGrip(a):null};
}
async function saveEquipmentRecord(record,createOnly=false,folder=''){
 const params=new URLSearchParams({folder});if(createOnly)params.set('create','1');
 const meta=await libraryAPI('?'+params,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(record)});
 await refreshLibrary();
 if(slot===meta.slot&&rigKey()===meta.rig)$('library-items').value=meta.id;
 return meta;
}
$('cancel-equipment').onclick=()=>$('save-equipment-dialog').close();
$('save-equipment-form').onsubmit=async e=>{
 e.preventDefault();const candidate=saveCandidate,button=$('confirm-equipment');
 if(!candidate||candidate.model!==model||!accessories.includes(candidate.item))return $('save-equipment-dialog').close();
 const name=$('equipment-name').value.trim();if(!name)return;
 button.disabled=true;$('equipment-save-error').textContent='';
 try{
  const meta=await saveEquipmentRecord(equipmentRecord(candidate.item,name,$('equipment-grip').checked),false,$('equipment-folder').value.trim());
  candidate.item.libraryName=meta.name;candidate.item.libraryFolder=meta.folder||'';
  $('save-equipment-dialog').close();msg('Saved '+meta.name+' to equipment library');
 }catch(err){$('equipment-save-error').textContent=err.message;}
 finally{button.disabled=false;}
};
$('save-equipment-dialog').onclose=()=>{saveCandidate=null;};
$('refresh-library').onclick=()=>refreshLibrary(true);
function mirroredRecord(record){
 const destination=mirrorDestination(record.item);
 if(!destination)throw Error('This item has no compatible opposite-side joint.');
 return {...record,item:mirrorAttachment(bodyRig,record.item),grip:mirrorGrip(bodyRig,record.grip)};
}
function equipEquipmentRecord(record){
 if(record.rig!==rigKey())throw Error('Item is not compatible with this rig.');
 const a=record.item;
 if(a.source)addClothing(a);
 else{
  const j=joints.find(j=>j.id===a.joint);if(!j)throw Error('Attachment joint is unavailable.');
  // Imported items have a fixed physical size at the normalized figure scale.
  const transform=Object.fromEntries(['name','slot','joint','scale','factor','position','rotation','rotationQuat','dimensions','figureStretch','mirrored','color','replacement','neckExtension','neckBlend','headRepair'].filter(k=>Object.hasOwn(a,k)).map(k=>[k,a[k]]));
  if(a.catalog)addCatalog(a.catalog,a.slot,transform);
  else{
   transform.scale=a.scale*a.boneScale/j.target.getWorldScale(new T.Vector3()).x;
   addAccessory(unb64(a.data),a.name,j,transform);
   if(a.replacement&&a.neckBlend>0)$('repair').checked=false;
  }
  if(record.grip){
   activeAccessory.savedGrip=record.grip;applySavedGrip(record.grip);renderAccessory();
  }
 }
 activeAccessory.libraryName=a.name;
 return activeAccessory;
}
function mirrorActiveEquipment(a,copy){
 if(!accessories.includes(a))return;
 try{
  // When mirroring an equipped wrist item, use the live finger pose. The
  // opposite hand changes only; the user's arm and original grip stay put.
  const record=mirroredRecord(equipmentRecord(a,a.name,true));
  const next=equipEquipmentRecord(record);next.libraryFolder=a.libraryFolder;
  if(!copy){
   a.mesh.removeFromParent();a.mesh.geometry.dispose();accessories=accessories.filter(item=>item!==a);
   activeAccessory=next;renderAccessories();renderAccessory();align();
  }
  msg((copy?'Copied ':'Mirrored ')+a.name+' to '+partName(joints.find(j=>j.id===next.joint)));
 }catch(e){msg(e.message);}
}
$('equip-library').onclick=async()=>{
 const {id,mirror}=librarySelection(),current=model,location=slot;if(!id)return;
 const button=$('equip-library');button.disabled=true;
 try{
  let record=await libraryAPI('/'+encodeURIComponent(id));
  if(model!==current||slot!==location)return;
  if(record.rig!==rigKey())throw Error('Item is not compatible with this rig.');
  if(mirror)record=mirroredRecord(record);
  if(record.item.slot!==location)throw Error('Item is not compatible with this slot.');
  const equipped=equipEquipmentRecord(record);
  await equipped.hairMaterialReady;
  equipped.libraryFolder=libraryItems.find(e=>e.id===id)?.folder||'';
  msg('Equipped '+record.item.name+(mirror?' (mirrored)':''));
 }catch(e){msg(e.message);}finally{renderLibrary();}
};
$('export-library').onclick=async()=>{
 const {id,mirror}=librarySelection();if(!id)return;
 try{
  let record=await libraryAPI('/'+encodeURIComponent(id));if(mirror)record=mirroredRecord(record);
  const name=record.item.name.replace(/[^a-z0-9_-]+/gi,'-').replace(/^-+|-+$/g,'')||'equipment';
  download(JSON.stringify(record),name+'.poser-equipment.json','application/json');
 }catch(e){msg(e.message);}
};
$('delete-library').onclick=async()=>{
 const {id}=librarySelection(),entry=libraryItems.find(e=>e.id===id);
 if(!entry||!confirm('Delete saved equipment "'+savedPath(entry)+'"? Existing projects keep their copies.'))return;
 try{await libraryAPI('/'+encodeURIComponent(id),{method:'DELETE'});await refreshLibrary();msg('Removed '+entry.name+' from equipment library');}
 catch(e){msg(e.message);}
};
$('import-library').onclick=()=>$('library-file').click();
$('library-file').onchange=async e=>{
 const file=e.target.files[0];e.target.value='';if(!file)return;
 try{
  const record=JSON.parse(await file.text());let meta;
  try{meta=await saveEquipmentRecord(record,true);}
  catch(err){
   if(err.status!==409)throw err;
   if(!confirm('Replace saved equipment "'+record.item.name+'"?'))return;
   meta=await saveEquipmentRecord(record);
  }
  msg('Imported '+meta.name+' to equipment library');
 }catch(err){msg(err.message);}
};
function download(data,name,type){const a=document.createElement('a'),url=URL.createObjectURL(new Blob([data],{type}));a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);}
function referenceRecord(){
 if(!extraction)return undefined;
 return {values:extraction.rig.values.slice(),details:{...extraction.rig.detailValues},correctTorso:$('reference-torso-correction').checked,fitSamples:extraction.fitSamples||undefined,correctLegs:$('reference-leg-correction').checked,legSamples:extraction.legSamples||undefined,legProfile:extraction.legProfile,legSide:$('reference-leg-side').value,referencePose:extraction.pose,referenceOffsets:extraction.jointOffsets,referenceJoint:$('reference-pose-joint').value,name:$('reference-name').value,folder:$('reference-folder').value,
  ...Object.fromEntries(['waist','hem','minimum','relief','opacity'].map(id=>[id,num('reference-'+id)]))};
}
function projectRecord(){
 if(!model||loading)throw Error('No project ready to save.');joints.forEach(syncJoint);return {version:1,kind,rigAdapter:kind==='glb'?(rigAdapter?.id||'native-v1'):undefined,shoulderAssist:bodyRig?$('shoulder-assist').checked:undefined,shape:bodyRig?Object.fromEntries(shapeFields.map(([key],i)=>[key,bodyRig.values[i]])):undefined,elasticity:bodyRig?.elasticity||undefined,muscleLayer:bodyRig?.muscleLayer||undefined,detailShape:bodyRig?bodyRig.detailValues:undefined,topology:bodyRig?bodyRig.topologyId||'':undefined,appearance:bodyRig?bodyRig.appearance:undefined,glbAppearance:kind==='glb'?{...glbAppearance}:undefined,glbMaterialOverrides:kind==='glb'?glbMaterialEditor.snapshot():undefined,glbMorphs:kind==='glb'?importedShapes.snapshot():undefined,anatomicalShape:kind==='glb'?registeredShape?.snapshot():undefined,extractionReference:referenceRecord(),mannequinPosture:joints[0]?.mannequin?model.posture:null,glb:glbData?b64(glbData):null,pose:Object.fromEntries(joints.map(j=>[j.id,j.values])),poseExtras:canUseStockPoses()?extraPose():undefined,figureRotation:wholeControl.values.slice(),print:printSettings(),accessories:accessories.map(({mesh,data,hairMaterialReady,hairMaterialError,...a})=>data?{...a,data:b64(data)}:a)};
}
let currentProjectName='',currentProjectFolder='';
function saveProject(){
 if(!model||loading)return;
 download(JSON.stringify(projectRecord()),(currentProjectName||'poser-project')+'.json','application/json');
}
async function projectAPI(path='',options={}){
 const response=await fetch('/api/projects'+path,options);
 if(!response.ok)throw Error(await response.text()||'Project library unavailable.');
 return response.json();
}
$('save-server-project').onclick=()=>{
 if(!model||loading)return;
 $('project-name').value=currentProjectName||'';
 $('project-folder').value=currentProjectFolder;
 $('project-save-error').textContent='';
 $('save-project-dialog').showModal();$('project-name').select();
};
$('cancel-project-save').onclick=()=>$('save-project-dialog').close();
$('save-project-form').onsubmit=async e=>{
 e.preventDefault();const name=$('project-name').value.trim(),button=$('confirm-project-save');
 if(!name)return;
 button.disabled=true;$('project-save-error').textContent='';
 try{
  const meta=await projectAPI('?'+new URLSearchParams({name,folder:$('project-folder').value.trim()}),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(projectRecord())});
  currentProjectName=meta.name;currentProjectFolder=meta.folder||'';$('save-project-dialog').close();msg('Saved project '+meta.name);
 }catch(err){$('project-save-error').textContent=err.message;}
 finally{button.disabled=false;}
};
async function refreshProjects(){
 const select=$('saved-projects'),prior=select.value;
 const entries=await projectAPI();
 select.replaceChildren(...entries.map(e=>new Option(savedPath(e),e.id)));
 if(!entries.length)select.append(new Option('No saved projects',''));
 const current=entries.find(e=>e.name===currentProjectName&&(e.folder||'')===currentProjectFolder);
 if(entries.some(e=>e.id===prior))select.value=prior;else if(current)select.value=current.id;
 select.disabled=!entries.length;
 $('open-saved-project').disabled=$('delete-project').disabled=!entries.length;
}
async function openProjectDialog(){
 $('project-open-error').textContent='';$('saved-projects').replaceChildren(new Option('Loading…',''));
 $('open-saved-project').disabled=$('delete-project').disabled=true;
 $('open-project-dialog').showModal();
 try{await refreshProjects();}catch(err){$('project-open-error').textContent=err.message;}
}
$('cancel-project-open').onclick=()=>$('open-project-dialog').close();
$('import-project').onclick=()=>{$('open-project-dialog').close();$('project-file').click();};
$('open-saved-project').onclick=async()=>{
 const id=$('saved-projects').value,name=$('saved-projects').selectedOptions[0]?.text;
 if(!id)return;
 const button=$('open-saved-project');button.disabled=true;$('project-open-error').textContent='';
 try{const p=await projectAPI('/'+encodeURIComponent(id));await applyProject(p);const parts=id.split('/').slice(1);currentProjectName=parts.pop();currentProjectFolder=parts.join('/');$('open-project-dialog').close();}
 catch(err){$('project-open-error').textContent=err.message;}
 finally{button.disabled=false;}
};
$('delete-project').onclick=async()=>{
 const id=$('saved-projects').value,name=$('saved-projects').selectedOptions[0]?.text;
 if(!id||!confirm('Delete saved project "'+name+'"?'))return;
 try{await projectAPI('/'+encodeURIComponent(id),{method:'DELETE'});if(savedPath({name:currentProjectName,folder:currentProjectFolder})===name)currentProjectName=currentProjectFolder='';await refreshProjects();}
 catch(err){$('project-open-error').textContent=err.message;}
};
async function loadProject(file){
 const p=JSON.parse(await file.text());await applyProject(p);currentProjectName=file.name.replace(/\.json$/i,'');
}
async function applyProject(p){if(p.version!==1||!Object.hasOwn(names,p.kind))throw Error('Unsupported project.');
 // Old projects use raw GLB joint IDs and Euler axes. Do not reinterpret
 // their existing rotations or equipment attachment transforms.
 await changeModel(p.kind,p.glb?unb64(p.glb):null,p.kind==='glb'?(['biped-v1','genesis9-v1'].includes(p.rigAdapter)?p.rigAdapter:'native-v1'):'auto','',0);
 if(kind==='glb'){
  glbAppearance.clay=p.glbAppearance?.clay===true;
  // Old projects retain their original undisplaced STL by default.
  glbAppearance.relief=Number.isFinite(p.glbAppearance?.relief)?T.MathUtils.clamp(p.glbAppearance.relief,0,.5):0;
  glbMaterialEditor.restore(p.glbMaterialOverrides);
  if(p.anatomicalShape)await registerBody(p.anatomicalShape);
  importedShapes.restore(p.glbMorphs);renderShape();
  renderGLBAppearance();
 }
 if(shoulderAssist)$('shoulder-assist').checked=p.shoulderAssist!==false;
 if(bodyRig&&(p.shape||p.detailShape||Number.isFinite(p.muscleLayer))){
  for(const [id,value] of Object.entries(p.detailShape||{})){
   const field=bodyRig.details.fields.get(id);
   if(field&&Number.isFinite(value)){
    const v=T.MathUtils.clamp(Math.round(value),field.min,100);
    if(v)bodyRig.detailValues[id]=v;
   }
  }
  bodyRig.elasticity=Number.isFinite(p.elasticity)?T.MathUtils.clamp(Math.round(p.elasticity),0,100):0;
  bodyRig.muscleLayer=musclePack&&Number.isFinite(p.muscleLayer)?T.MathUtils.clamp(Math.round(p.muscleLayer),0,100):0;
  shapeBody(shapeFields.map(([key],i)=>Number.isFinite(p.shape?.[key])?T.MathUtils.clamp(Math.round(p.shape[key]),0,100):bodyPresets.Human[i]));
  renderShape();
 }
 if(bodyRig&&p.topology&&Object.hasOwn(topologies,p.topology))await chooseTopology(p.topology);
 if(bodyRig&&p.appearance&&bodyRig.skinSupported){
  const a=bodyRig.appearance;
  a.clay=p.appearance.clay===true;
  if(validEye(p.appearance.eye))a.eye=p.appearance.eye;
  if(validColor(p.appearance.hair))a.hair=p.appearance.hair;
  for(const key of Object.values(facialHairColorKeys))a[key]=validColor(p.appearance[key])?p.appearance[key]:null;
  await renderAppearance();
  if(typeof p.appearance.skin==='string'&&skinCatalog.some(s=>s.id===p.appearance.skin))await chooseSkin(p.appearance.skin);
  for(const kind of facialHairKinds)if(validFacialHair(kind,p.appearance[kind]))await chooseFacialHair(kind,p.appearance[kind]);
 }
 if(p.mannequinPosture&&joints[0]?.mannequin){model.posture=p.mannequinPosture;joints.forEach(j=>{if(!constrainMannequinAngles(j))resetJoint(j);syncJoint(j);});}else for(const j of joints){const values=p.pose?.[j.id];if(Array.isArray(values)&&values.length===j.axes.length&&values.every(Number.isFinite)){j.values=values.map((value,i)=>angleLimit(j,i,value));apply(j);}}
 applyExtraPose(p.poseExtras,p.figureRotation);shoulderAssist?.applyAll($('shoulder-assist').checked);
 for(const id of ['height','diameter','thickness','voxel'])if(Number.isFinite(p.print?.[id]))$(id).value=p.print[id];
 for(const id of ['base','repair'])if(typeof p.print?.[id]==='boolean')$(id).checked=p.print[id];
 $('quality').value=[0,1,2].includes(p.print?.quality)?String(p.print.quality):'1';
 for(const a of p.accessories||[]){if(a.catalog){addCatalog(a.catalog,a.slot,a);continue;}if(a.source){await addClothing(a).hairMaterialReady;continue;}const j=joints.find(j=>j.id===a.joint);if(j){const {data,name,...transform}=a;addAccessory(unb64(data),name,j,transform);}}
 for(const a of accessories)if(a.catalog&&!a.savedGrip&&catalog[a.catalog]?.hands)migrateGrip(a);
 align();frame();renderSliders();
 if(p.extractionReference&&rigAdapter)await startExtraction(p.extractionReference);
 msg('Project loaded');
}
function clearDetailPreview(){
 previewRevision++;
 if(!detailPreview)return;
 scene.remove(detailPreview);disposable(detailPreview);detailPreview=null;reportNeckPreview('');
 root.visible=true;handles.visible=$('markers').checked;
 $('preview-detail').textContent='Preview detail';$('preview-detail').setAttribute('aria-pressed','false');
}
// Bake a snapshot in life-size world coordinates. Both the preview and
// STL share this path, and only the body and fitted garments are subdivided;
// imported rigid equipment retains its original hard surfaces.
function bakePose(level,preview=false){
 const group=new T.Group(),pose=Object.fromEntries(joints.map(j=>[j.id,j.values]));
 const sourceBottom=bound().min.y;
 // Cap additional subdivision globally to keep the raw STL below the
 // server's repair limit. Smooth/Fine budgets equal 3/4 uniform levels for low-poly GLBs.
 const reliefStrength=level&&kind==='glb'?glbAppearance.relief*1.7/num('height'):0;
 const sourceTriangles=[...glbMaterials.keys()].reduce((n,o)=>n+(o.geometry.index?.count||o.geometry.attributes.position.count)/3,0);
 const reliefLevel=Math.max(0,Math.min(level+2,Math.floor(Math.log(1200000/Math.max(1,sourceTriangles))/Math.log(4))));
 try{
  root.traverseVisible(o=>{
   if(!o.isMesh||hiddenBody(o))return;
   const printHair=o.userData.printHairGeometry, count=(printHair||o.geometry).attributes.position.count,points=new Float32Array(count*3);
   for(let i=0;i<count;i++){o.getVertexPosition(i,v);v.applyMatrix4(o.matrixWorld).toArray(points,i*3);}
   const a=accessories.find(a=>a.mesh===o&&a.source),glb=glbMaterials.get(o);let g,material=o.userData.printHairMaterial||o.material;
   if(glb&&reliefStrength&&supportsRelief(o,glb.original)){
    g=importedRelief(o,points,reliefLevel,reliefStrength,glb.original,preview&&!glbAppearance.clay,glbHeightCache,glbAppearance.relief/.1);
    material=preview?(glbAppearance.clay?glb.detailNeutral:glb.detailOriginal):clay;
   }else if(preview&&(glb||o.userData.facialHair)){
    g=posedGeometry(o,points);g.computeVertexNormals();g.deleteAttribute('tangent');
   }else if(!level&&preview&&isBodySurface(o)&&Array.isArray(material))g=posedGeometry(o,points);
   else if(level&&isBodySurface(o))g=smoothBody(o,points,level,preview&&Array.isArray(o.material)&&!blendHead(),shoulderSurface?.reference(o));
   else if(level&&a&&!a.source.preserveDetail&&o.userData.detailSurface)g=detailedGarment(o,points,level,a.source.cut,a.folds,pose,o.getWorldScale(new T.Vector3()).x,
    printHair?{strength:(a.hairRelief??defaultHairRelief)*1.7/num('height'),cache:hairReliefCache}:null);
   else{
    g=new T.BufferGeometry();g.setAttribute('position',new T.BufferAttribute(points,3));
    if((printHair||o.geometry).index)g.setIndex((printHair||o.geometry).index.clone());g.computeVertexNormals();
   }
   const baked=new T.Mesh(g,Array.isArray(material)&&(!preview||(o===bodyRig?.mesh&&blendHead()))?clay:material);
   baked.userData.sourceMesh=o;group.add(baked);
  });
  // Subdivision can lift the soles slightly. Retain the original figure /
  // base contact by translating the complete refined snapshot together.
  if(level&&group.children.length){
   const bottom=new T.Box3().setFromObject(group,true).min.y;
   if(Number.isFinite(bottom))for(const o of group.children)o.geometry.translate(0,sourceBottom-bottom,0);
  }
  return group;
 }catch(e){disposable(group);throw e;}
}
function blendHead(){return accessories.find(a=>a.replacement==='Head'&&a.neckBlend>0);}
async function applyNeckBlend(group,settings,head=blendHead(),preview=false){
 if(!head)return;
 const bodyMesh=group.children.find(o=>o.userData.sourceMesh===bodyRig?.mesh);
 const headMesh=group.children.find(o=>o.userData.sourceMesh===head.mesh);
 if(!bodyMesh||!headMesh)throw Error('Replacement head or body missing from baked mesh.');
 const mm=settings.height/1.7,exporter=new STLExporter();
 function raw(mesh){
  // A disposable wrapper scales to real print millimetres, without
  // changing original baked positions or material/texture state.
  const wrapper=new T.Mesh(mesh.geometry);wrapper.scale.setScalar(mm);wrapper.updateMatrixWorld(true);
  const binary=exporter.parse(wrapper,{binary:true});
  return new Uint8Array(binary.buffer,binary.byteOffset,binary.byteLength);
 }
 const body=raw(bodyMesh),hat=raw(headMesh),payload=new Uint8Array(4+body.length+hat.length);
 new DataView(payload.buffer).setUint32(0,body.length,true);payload.set(body,4);payload.set(hat,4+body.length);
 const response=await fetch('/blend-neck?width='+head.neckBlend+'&headRepair='+(head.headRepair||0),{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:payload});
 if(!response.ok){const message=await response.text();throw Error(response.status===404?'Neck blend endpoint unavailable. Update Poser and restart serve.':message);}
 const caps=Number(response.headers.get('X-Poser-Head-Caps'))||0,repair=Number(response.headers.get('X-Poser-Head-Repair'))||0,local=Number(response.headers.get('X-Poser-Head-Local'))||0;
 const geometry=new STLLoader().parse(await response.arrayBuffer());geometry.scale(1/mm,1/mm,1/mm);
 // STL has face normals. Average coincident normals for a smooth clay
 // preview without moving vertices, welding topology or losing detail.
 if(preview){
 const p=geometry.attributes.position,n=geometry.attributes.normal,sums=new Map(),keys=[];
 for(let i=0;i<p.count;i++){
  const key=[p.getX(i),p.getY(i),p.getZ(i)].join(',');keys.push(key);
  if(!sums.has(key))sums.set(key,new T.Vector3());
  sums.get(key).add(new T.Vector3().fromBufferAttribute(n,i));
 }
 for(const normal of sums.values())normal.normalize();
 for(let i=0;i<p.count;i++){const v=sums.get(keys[i]);n.setXYZ(i,v.x,v.y,v.z);}
 n.needsUpdate=true;
 }
 group.remove(bodyMesh,headMesh);bodyMesh.geometry.dispose();headMesh.geometry.dispose();
 group.add(new T.Mesh(geometry,clay));
 return {caps,repair,local};
}
async function previewDetail(force=false){
 if(extraction){msg('Finish reference fitting before opening the print detail preview.');return;}
 if(loading||busy||previewPending||!model)return;
 await Promise.all(accessories.map(a=>a.hairMaterialReady));
 if(loading||busy||previewPending||!model)return;
 if(detailPreview){clearDetailPreview();if(!force){msg('Editing pose');return;}}
 modelInspector.resetView();
 const settings=printSettings(),head=blendHead();
 if(!settings.quality&&!head){msg('Choose Smooth or Fine detail first');return;}
 finishDrag();
 const revision=++previewRevision;
 let group;
 previewPending=true;$('preview-detail').disabled=true;$('export').disabled=$('export-glb').disabled=true;if($('preview-neck'))$('preview-neck').disabled=true;
 msg(head?'Blending neck preview…':'Building detail preview…');if(head)reportNeckPreview('Blending neck…');
 try{
  group=bakePose(settings.quality,true);
  const {caps,repair,local}=head?await applyNeckBlend(group,settings,head,true):{};
  if(revision!==previewRevision)return;
  detailPreview=group;group=null;scene.add(detailPreview);root.visible=false;handles.visible=false;
  $('preview-detail').textContent='Edit pose';$('preview-detail').setAttribute('aria-pressed','true');
  if(head)reportNeckPreview(repair?'Blend complete · head repaired at '+repair+' mm voxel size.':local?'Blend complete · repaired '+local+' defective head triangles locally.':caps?'Blend complete · capped '+caps+' open '+(caps===1?'boundary':'boundaries')+'.':'Blend complete · fused clay preview.');
  msg(head?'Neck blend preview · clay geometry · orbit to inspect':'Detail preview · orbit to inspect, or edit pose');
 }catch(e){if(revision===previewRevision){console.error(e);msg('Preview failed: '+e.message);if(head)reportNeckPreview('Preview failed: '+e.message,true);}}
 finally{if(group)disposable(group);previewPending=false;$('preview-detail').disabled=false;$('export').disabled=$('export-glb').disabled=false;if($('preview-neck'))$('preview-neck').disabled=false;}
}
async function exportModel(){
 if(busy||previewPending||!model||loading)return;busy=true;$('export').disabled=$('export-glb').disabled=true;msg('Baking posed mesh…');
 let group;
 try{
  await Promise.all(accessories.map(a=>a.hairMaterialReady));
  align();const exportKind=kind,s=printSettings(),convert=new T.Matrix4().makeRotationX(Math.PI/2),scale=new T.Matrix4().makeScale(s.height/1.7,s.height/1.7,s.height/1.7);convert.premultiply(scale);
  group=bakePose(s.quality);
  if(s.base){const g=base.geometry.clone();g.applyMatrix4(base.matrixWorld);group.add(new T.Mesh(g));}
  if(blendHead()){msg('Blending neck…');await applyNeckBlend(group,s);}
  for(const o of group.children)o.geometry.applyMatrix4(convert);
  const raw=new STLExporter().parse(group,{binary:true});disposable(group);group=null;
  let result=raw;if(s.repair){msg('Blender is repairing mesh…');const response=await fetch('/repair?voxel='+s.voxel,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:raw});if(!response.ok)throw Error(await response.text());result=await response.arrayBuffer();}
  download(result,'poser-'+exportKind+'-'+s.height+'mm.stl','model/stl');msg('STL exported');
 }catch(e){msg('Export failed: '+e.message);console.error(e);}finally{if(group)disposable(group);busy=false;$('export').disabled=$('export-glb').disabled=false;}
}
// GLB preserves project materials instead of transient clay/selection
// overrides. Use native imported topology and texture detail; print-only
// relief/Boolean/voxel operations are deliberately not applied to GLB.
async function downloadInspectedMeshes(meshes,label){
 if(loading||busy||!model||kind!=='glb'){msg('Wait for the current operation to finish.');return;}
 finishDrag();busy=true;$('export').disabled=$('export-glb').disabled=true;
 let group;
 try{
  clearDetailPreview();const chosen=new Set(meshes);msg('Exporting selected model geometry…');
  group=snapshotGLB(model,null,{include:o=>chosen.has(o),materialFor:o=>glbMaterials.get(o)?.original||o.material});
  const data=await encodeGLB(group);
  download(data,(label.replace(/[^a-zA-Z0-9 _-]+/g,'_').slice(0,100)||'selected-mesh')+'.glb','model/gltf-binary');
  msg('Selected geometry exported as static GLB');
 }catch(e){msg('Selection export failed: '+e.message);console.error(e);}
 finally{if(group)disposeGLBSnapshot(group);busy=false;$('export').disabled=$('export-glb').disabled=false;}
}
async function exportGLB(){
 if(busy||previewPending||!model||loading)return;
 finishDrag();busy=true;$('export').disabled=$('export-glb').disabled=true;msg('Baking GLB…');
 let group;
 try{
  await Promise.all(accessories.map(a=>a.hairMaterialReady));
  const s=printSettings(),pose=Object.fromEntries(joints.map(j=>[j.id,j.values]));
  const bottom=bound().min.y,wasVisible=root.visible;
  // The editable root is hidden only while the orbitable preview is open.
  // Export it without dismissing that preview or changing the viewport.
  root.visible=true;
  try{group=snapshotGLB(root,s.base?base:null,{
   scale:s.height/1700,include:o=>!hiddenBody(o),
   materialFor:o=>glbMaterials.get(o)?.original||
    (isBodySurface(o)&&bodyRig.skinMaterials?bodyRig.skinMaterials:o.material===selectedClay?clay:o.material),
   geometryFor:o=>{
    const points=posedPoints(o),a=accessories.find(a=>a.mesh===o&&a.source);
    if(s.quality&&isBodySurface(o))return smoothBody(o,points,s.quality,!!o.geometry.attributes.uv,shoulderSurface?.reference(o));
    if(o.userData.printHairGeometry)return posedGeometry(o,points);
    if(s.quality&&a&&!a.source.preserveDetail&&o.userData.detailSurface)return detailedGarment(o,points,s.quality,a.source.cut,a.folds,pose,o.getWorldScale(new T.Vector3()).x);
    return posedGeometry(o,points);
   }
  });}finally{root.visible=wasVisible;}
  // Keep the same sole/base contact as the refined print snapshot without
  // moving the base itself. All snapshot positions are in world coordinates.
  if(s.quality){
   const box=new T.Box3();
   for(const o of group.children)if(o.name!=='Print base'){o.geometry.computeBoundingBox();box.union(o.geometry.boundingBox);}
   if(Number.isFinite(box.min.y))for(const o of group.children)if(o.name!=='Print base')o.geometry.translate(0,bottom-box.min.y,0);
  }
  const data=await encodeGLB(group);
  download(data,(currentProjectName||'poser-'+kind)+'.glb','model/gltf-binary');msg('GLB exported');
 }catch(e){msg('GLB export failed: '+e.message);console.error(e);}
 finally{if(group)disposeGLBSnapshot(group);busy=false;$('export').disabled=$('export-glb').disabled=false;}
}
document.querySelectorAll('[data-model]').forEach(b=>b.onclick=()=>changeModel(b.dataset.model).catch(()=>{}));
document.querySelectorAll('[data-hand-curl]').forEach(b=>b.onclick=()=>changeHandCurl(Number(b.dataset.handCurl)));
$('hand-curl').oninput=e=>changeHandCurl(Number(e.target.value));
$('shoulder-assist').onchange=()=>{finishDrag();shoulderAssist?.applyAll($('shoulder-assist').checked);align();renderSliders();};
$('frame').onclick=frame;$('preview-detail').onclick=()=>previewDetail();$('quality').onchange=()=>{clearDetailPreview();msg('Detail quality updated');};$('markers').onchange=()=>{if(!$('markers').checked)finishDrag();updateHandles();};$('reset-joint').onclick=()=>{if(selected){resetJoint(selected);align();renderSliders();}};
for(const id of ['height','diameter','thickness','base'])$(id).onchange=align;
$('replace-head').onclick=()=>$('head-file').click();
$('import-glb').onclick=()=>$('glb-file').click();$('import-stl').onclick=()=>{if(joints.some(j=>j.id===$('anchor').value))$('stl-file').click();else msg('Choose a joint first');};
$('load').onclick=openProjectDialog;$('save').onclick=saveProject;$('export').onclick=exportModel;$('export-glb').onclick=exportGLB;
function fileInput(id,fn){$(id).onchange=async e=>{const f=e.target.files[0];e.target.value='';if(f)try{await fn(f);}catch(err){msg(err.message);console.error(err);}};}
fileInput('glb-file',async f=>changeModel('glb',await f.arrayBuffer()));
setupBlenderImport(data=>changeModel('glb',data));
// Bake rigid equipment formats to the existing STL representation. This
// preserves geometry and saved project compatibility without attaching
// a second, incompatible skeleton to the character.
async function importRigid(f,replacement=null){
 const j=joints.find(j=>j.id===(replacement?'head':$('anchor').value)),current=model;
 if(!j)throw Error('Select a joint first.');
 const ext=f.name.split('.').at(-1).toLowerCase();
 let data;
 if(ext==='stl')data=await f.arrayBuffer();
 else if(ext==='obj'||ext==='glb'){
  const imported=ext==='obj'?new OBJLoader().parse(await f.text()):(await gltfLoader().parseAsync(await f.arrayBuffer(),'')).scene;
  const group=new T.Group();
  try{
   imported.updateMatrixWorld(true);
   imported.traverse(o=>{
    if(!o.isMesh||!o.geometry?.attributes.position)return;
    if(o.isSkinnedMesh)o.skeleton.update();
    const pos=o.geometry.attributes.position,points=new Float32Array(pos.count*3),p=new T.Vector3();
    for(let i=0;i<pos.count;i++)o.getVertexPosition(i,p).applyMatrix4(o.matrixWorld).toArray(points,i*3);
    if(!points.every(Number.isFinite))throw Error('Invalid equipment vertices.');
    const g=new T.BufferGeometry();g.setAttribute('position',new T.BufferAttribute(points,3));
    if(o.geometry.index)g.setIndex(o.geometry.index.clone());
    group.add(new T.Mesh(g,clay));
   });
   if(!group.children.length)throw Error('No mesh geometry in equipment file.');
   const raw=new STLExporter().parse(group,{binary:true});data=raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength);
  }finally{for(const o of group.children)o.geometry.dispose();disposable(imported);}
 }else throw Error('Choose an STL, OBJ or GLB equipment file.');
 if(current!==model||!joints.includes(j))return;
 addAccessory(data,f.name,j,null,replacement);
}
fileInput('stl-file',f=>importRigid(f));
fileInput('head-file',f=>importRigid(f,'Head'));
fileInput('project-file',loadProject);
changeModel('makehuman').then(()=>refreshLibrary()).catch(()=>{});


