import * as T from 'three';
import { Male, Female, Child, getStage } from 'mannequin';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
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
const clay=new T.MeshStandardMaterial({color:0xc7bba6,roughness:.75});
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
 for(const [id,part] of [['clavicle','clavicle'],['upperarm01','shoulder'],['lowerarm01','elbow'],['wrist','wrist'],['upperleg01','hip'],['lowerleg01','knee'],['foot','ankle']])humanNames[id+'.'+side]=label+' '+part;
 for(let f=1;f<=5;f++)for(let n=1;n<=3;n++)humanNames['finger'+f+'-'+n+'.'+side]=label+' '+['thumb','index','middle','ring','little'][f-1]+' '+n;
}
const cesiumNames={Skeleton_torso_joint_1:'Hips',Skeleton_torso_joint_2:'Spine',torso_joint_3:'Chest',Skeleton_neck_joint_1:'Neck',Skeleton_neck_joint_2:'Head',
 Skeleton_arm_joint_R:'Right shoulder',Skeleton_arm_joint_R__2_:'Right elbow',Skeleton_arm_joint_R__3_:'Right wrist',Skeleton_arm_joint_L__4_:'Left shoulder',Skeleton_arm_joint_L__3_:'Left elbow',Skeleton_arm_joint_L__2_:'Left wrist',
 leg_joint_R_1:'Right hip',leg_joint_R_2:'Right knee',leg_joint_R_3:'Right ankle',leg_joint_R_5:'Right foot',leg_joint_L_1:'Left hip',leg_joint_L_2:'Left knee',leg_joint_L_3:'Left ankle',leg_joint_L_5:'Left foot'};
let model,kind='male',joints=[],selected=null,accessories=[],activeAccessory=null,glbData=null,busy=false,loading=false;
const rad=T.MathUtils.degToRad, v=new T.Vector3();
const msg=x=>$('status').textContent=x;
function disposable(o){o.traverse(n=>{if(n.isMesh)n.geometry.dispose()});}
function bound(){root.updateMatrixWorld(true);return new T.Box3().setFromObject(root,true);}
function num(id){const e=$(id);return Math.max(Number(e.min),Math.min(Number(e.max),Number(e.value)||Number(e.min)));}
function printSettings(){return {height:num('height'),diameter:num('diameter'),thickness:num('thickness'),base:$('base').checked,repair:$('repair').checked,voxel:num('voxel')};}
function align(){
 if(!model)return;
 const s=printSettings(),k=1.7/s.height;
 base.visible=s.base;base.scale.set(s.diameter*k/2,s.thickness*k,s.diameter*k/2);base.position.y=s.thickness*k/2;
 root.position.y=0;const b=bound();root.position.y=(s.base?s.thickness*k-.015:0)-b.min.y;root.updateMatrixWorld(true);
 updateHandles();
}
function frame(){
 const b=bound();if(base.visible)b.expandByObject(base);const center=b.getCenter(new T.Vector3()),size=b.getSize(new T.Vector3());
 orbit.target.copy(center);const d=Math.max(size.y,size.x/Math.max(camera.aspect,.3),size.z,1)*2.5;
 camera.position.copy(center).add(new T.Vector3(d*.45,d*.2,d));orbit.update();
}
new ResizeObserver(()=>{const w=vp.clientWidth,h=vp.clientHeight;if(!w||!h)return;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();}).observe(vp);
renderer.setAnimationLoop(()=>{orbit.update();renderer.render(scene,camera);});
function select(j){selected=j;activeAccessory=null;renderJoints();renderSliders();renderAccessory();updateHandles();}
function renderJoints(){
 $('joints').replaceChildren(...joints.map(j=>{const b=document.createElement('button');b.textContent=j.label;b.classList.toggle('active',j===selected);b.onclick=()=>select(j);return b;}));
}
const handleGeo=new T.SphereGeometry(.025,16,12);
const handleMat=new T.MeshBasicMaterial({color:0xe0b67e,depthTest:false,transparent:true,opacity:.8});
const activeMat=new T.MeshBasicMaterial({color:0x79e1ff,depthTest:false});
function updateHandles(){
 handles.visible=$('markers').checked;
 for(const p of handles.children){p.position.copy(p.userData.joint.target.getWorldPosition(v));p.material=p.userData.joint===selected?activeMat:handleMat;p.visible=kind!=='makehuman'||!p.userData.joint.id.startsWith('finger')||p.userData.joint===selected;}
}
function slider(container,label,value,min,max,step,fn){
 const row=document.createElement('div');row.className='joint-row';const l=document.createElement('span'),out=document.createElement('output');l.textContent=label;out.textContent=Number(value).toFixed(step<1?2:0);row.append(l,out);
 const el=document.createElement('input');el.type='range';el.min=min;el.max=max;el.step=step;el.value=value;el.setAttribute('aria-label',label);
 el.oninput=()=>{out.textContent=el.value;fn(Number(el.value));};container.append(row,el);
}
function renderSliders(){
 const box=$('sliders');box.replaceChildren();$('joint-name').textContent=selected?.label||'';
 if(!selected)return;
 const j=selected;
 j.axes.forEach((axis,i)=>slider(box,axis[0].toUpperCase()+axis.slice(1),j.values[i],-180,180,1,val=>{j.values[i]=val;apply(j);align();}));
}
function apply(j){
 if(j.mannequin)j.axes.forEach((axis,i)=>{j.object[axis]=j.values[i];});
 else j.object.quaternion.copy(j.rest).multiply(new T.Quaternion().setFromEuler(new T.Euler(...j.values.map(rad),'XYZ')));
}
function resetJoint(j){j.values=[...j.initial];apply(j);}
function setupJoints(){
 if(kind==='male'||kind==='female'||kind==='child'){
  joints=mannequinJoints.map(([id,label,axes])=>{let object=model[id];axes=axes.split(' ');const values=axes.map(a=>Number(object[a])||0);return {id,label,object,target:id.endsWith('fingers')?model[id[0]+'_wrist']:object,axes,values,initial:[...values],mannequin:true};});
 }else{
  joints=[];model.traverse(o=>{if(o.isBone&&(kind!=='makehuman'||Object.hasOwn(humanNames,o.userData.name||o.name))){joints.push({id:(kind==='makehuman'?o.userData.name:o.name)||'bone-'+joints.length,label:(kind==='makehuman'?humanNames[o.userData.name||o.name]:cesiumNames[o.name])||o.name||'Bone '+(joints.length+1),object:o,target:o,axes:['X rotation','Y rotation','Z rotation'],values:[0,0,0],initial:[0,0,0],rest:o.quaternion.clone()});}});
 }
 if(kind==='makehuman')joints.sort((a,b)=>Object.values(humanNames).indexOf(a.label)-Object.values(humanNames).indexOf(b.label));
 handles.clear();for(const j of joints){const p=new T.Mesh(handleGeo,handleMat);p.renderOrder=100;p.userData.joint=j;handles.add(p);}
 select(joints.find(j=>j.label==='Hips')||joints[0]||null);
}
function b64(buffer){const bytes=new Uint8Array(buffer);let s='';for(let i=0;i<bytes.length;i+=32768)s+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(s);}
function unb64(str){return Uint8Array.from(atob(str),c=>c.charCodeAt(0)).buffer;}
async function changeModel(type,data=null){
 if(loading)return;loading=true;msg('Loading character…');
 try{
  let next;
  if(type==='cesium'||type==='makehuman'||type==='glb'){
   const loader=new GLTFLoader();
   const gltf=type==='glb'?await loader.parseAsync(data,''):await loader.loadAsync(type==='makehuman'?'vendor/MakeHuman.glb':'vendor/CesiumMan.glb');
   next=gltf.scene;let count=0;next.traverse(o=>{if(o.isBone)count++;});
   if(!count)throw Error('This GLB has no skeleton. Import a rigged GLB or attach an STL component.');
  }else next=new ({male:Male,female:Female,child:Child}[type])();
  if(model){root.remove(model);disposable(model);}
  root.clear();model=next;kind=type;glbData=data;accessories=[];selected=null;
  root.add(model);model.traverse(o=>{if(o.isMesh){o.material=clay;o.frustumCulled=false;}});
  root.position.set(0,0,0);model.updateMatrixWorld(true);
  const bounds=new T.Box3().setFromObject(model,true),sz=bounds.getSize(new T.Vector3()),center=bounds.getCenter(new T.Vector3());
  if(!Number.isFinite(sz.y)||sz.y<=0)throw Error('Invalid character dimensions.');
  const scale=1.7/sz.y;model.scale.multiplyScalar(scale);model.position.sub(center.multiplyScalar(scale));
  setupJoints();align();frame();
  $('figure-name').textContent=names[kind];document.querySelectorAll('[data-model]').forEach(b=>b.classList.toggle('active',b.dataset.model===kind));
  document.querySelectorAll('[data-pose]').forEach(b=>{b.disabled=kind!=='male'&&kind!=='female'&&kind!=='child'&&b.dataset.pose!=='neutral';});
  renderAccessories();msg(joints.length+' pose controls');
 }catch(e){console.error(e);msg(e.message);throw e;}finally{loading=false;}
}
function preset(name){
 if(loading||!model)return;
 joints.forEach(resetJoint);
 if(name!=='neutral'&&joints.every(j=>j.mannequin)){
  const poses={ready:{l_arm:{raise:35,straddle:20},r_arm:{raise:25,straddle:15},l_elbow:{bend:65},r_elbow:{bend:75},l_leg:{raise:12},r_leg:{raise:-12},l_knee:{bend:15}},stride:{l_leg:{raise:30},r_leg:{raise:-25},l_knee:{bend:15},r_knee:{bend:32},l_arm:{raise:-25},r_arm:{raise:30},r_elbow:{bend:30}},wave:{r_arm:{raise:95,straddle:45},r_elbow:{bend:75},head:{turn:15}}};
  for(const [id,axes] of Object.entries(poses[name]||{})){const j=joints.find(x=>x.id===id);for(const [a,val] of Object.entries(axes))j.values[j.axes.indexOf(a)]=val;apply(j);}
 }else if(name!=='neutral'){msg('Presets are currently for mannequins. Use the joint rotation controls for this rig.');}
 align();renderSliders();
}
let down;
renderer.domElement.addEventListener('pointerdown',e=>{down=[e.clientX,e.clientY];});
renderer.domElement.addEventListener('pointerup',e=>{if(!down||Math.hypot(e.clientX-down[0],e.clientY-down[1])>6||!handles.visible)return;const rect=renderer.domElement.getBoundingClientRect(),ray=new T.Raycaster();ray.setFromCamera(new T.Vector2((e.clientX-rect.left)/rect.width*2-1,-(e.clientY-rect.top)/rect.height*2+1),camera);const hit=ray.intersectObjects(handles.children.filter(p=>p.visible))[0];if(hit)select(hit.object.userData.joint);});
function addAccessory(data,name,j,transform=null){
 if(!j)throw Error('Select a joint first.');
 const geometry=new STLLoader().parse(data);geometry.computeBoundingBox();const box=geometry.boundingBox,sz=box.getSize(new T.Vector3());const largest=Math.max(sz.x,sz.y,sz.z);if(!Number.isFinite(largest)||largest<=0)throw Error('Invalid STL dimensions.');
 geometry.center();const mesh=new T.Mesh(geometry,clay);j.target.add(mesh);
 const worldScale=j.target.getWorldScale(new T.Vector3()).x;
 const a={name,data,joint:j.id,mesh,scale:.3/largeOrOne(largest)/worldScale,position:[0,0,0],rotation:[0,0,0],factor:1};
 if(transform)Object.assign(a,transform,{mesh,data});accessories.push(a);activeAccessory=a;updateAccessory(a);renderAccessories();renderAccessory();align();
}
function largeOrOne(x){return x||1;}
function updateAccessory(a){const j=joints.find(j=>j.id===a.joint);const f=j.target.getWorldScale(new T.Vector3()).x;a.mesh.position.fromArray(a.position.map(x=>x/f));a.mesh.rotation.set(...a.rotation.map(rad));a.mesh.scale.setScalar(a.scale*a.factor);}
function renderAccessories(){const b=$('accessories');b.replaceChildren(...accessories.map(a=>{const x=document.createElement('button');x.textContent=a.name+' · '+joints.find(j=>j.id===a.joint).label;x.classList.toggle('active',activeAccessory===a);x.onclick=()=>{activeAccessory=a;renderAccessories();renderAccessory();};return x;}));}
function renderAccessory(){
 const box=$('accessory-edit');box.replaceChildren();const a=activeAccessory;if(!a)return;
 slider(box,'Size',a.factor,.1,5,.05,val=>{a.factor=val;updateAccessory(a);align();});
 ['X','Y','Z'].forEach((axis,i)=>{slider(box,axis+' offset',a.position[i],-1,1,.01,val=>{a.position[i]=val;updateAccessory(a);align();});slider(box,axis+' rotation',a.rotation[i],-180,180,1,val=>{a.rotation[i]=val;updateAccessory(a);align();});});
 const remove=document.createElement('button');remove.className='wide danger';remove.textContent='Remove accessory';remove.onclick=()=>{a.mesh.removeFromParent();a.mesh.geometry.dispose();accessories=accessories.filter(x=>x!==a);activeAccessory=null;align();renderAccessories();renderAccessory();};box.append(remove);
}
function download(data,name,type){const a=document.createElement('a'),url=URL.createObjectURL(new Blob([data],{type}));a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);}
function saveProject(){
 if(!model||loading)return;const project={version:1,kind,glb:glbData?b64(glbData):null,pose:Object.fromEntries(joints.map(j=>[j.id,j.values])),print:printSettings(),accessories:accessories.map(({mesh,data,...a})=>({...a,data:b64(data)}))};
 download(JSON.stringify(project),'poser-project.json','application/json');
}
async function loadProject(file){
 const p=JSON.parse(await file.text());if(p.version!==1||!Object.hasOwn(names,p.kind))throw Error('Unsupported project.');
 await changeModel(p.kind,p.glb?unb64(p.glb):null);
 for(const j of joints){const values=p.pose?.[j.id];if(Array.isArray(values)&&values.length===j.axes.length&&values.every(Number.isFinite)){j.values=values;apply(j);}}
 for(const id of ['height','diameter','thickness','voxel'])if(Number.isFinite(p.print?.[id]))$(id).value=p.print[id];
 for(const id of ['base','repair'])if(typeof p.print?.[id]==='boolean')$(id).checked=p.print[id];
 for(const a of p.accessories||[]){const j=joints.find(j=>j.id===a.joint);if(j){const {data,name,...transform}=a;addAccessory(unb64(data),name,j,transform);}}
 align();frame();renderSliders();msg('Project loaded');
}
async function exportModel(){
 if(busy||!model||loading)return;busy=true;$('export').disabled=true;msg('Baking posed mesh…');
 try{
  align();const s=printSettings(),group=new T.Group(),convert=new T.Matrix4().makeRotationX(Math.PI/2),scale=new T.Matrix4().makeScale(s.height/1.7,s.height/1.7,s.height/1.7);convert.premultiply(scale);
  const bake=o=>{if(!o.isMesh||!o.visible)return;const g=o.geometry.clone(),positions=g.attributes.position;for(let i=0;i<positions.count;i++){o.getVertexPosition(i,v);v.applyMatrix4(o.matrixWorld).applyMatrix4(convert);positions.setXYZ(i,v.x,v.y,v.z);}positions.needsUpdate=true;group.add(new T.Mesh(g));};
  root.traverseVisible(bake);if(s.base)bake(base);const raw=new STLExporter().parse(group,{binary:true});disposable(group);
  let result=raw;if(s.repair){msg('Blender is repairing mesh…');const response=await fetch('/repair?voxel='+s.voxel,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:raw});if(!response.ok)throw Error(await response.text());result=await response.arrayBuffer();}
  download(result,'poser-'+kind+'-'+s.height+'mm.stl','model/stl');msg('STL exported');
 }catch(e){msg('Export failed: '+e.message);console.error(e);}finally{busy=false;$('export').disabled=false;}
}
document.querySelectorAll('[data-model]').forEach(b=>b.onclick=()=>changeModel(b.dataset.model).catch(()=>{}));
document.querySelectorAll('[data-pose]').forEach(b=>b.onclick=()=>preset(b.dataset.pose));
$('frame').onclick=frame;$('markers').onchange=updateHandles;$('reset-joint').onclick=()=>{if(selected){resetJoint(selected);align();renderSliders();}};
for(const id of ['height','diameter','thickness','base'])$(id).onchange=align;
$('import-glb').onclick=()=>$('glb-file').click();$('import-stl').onclick=()=>{if(selected)$('stl-file').click();else msg('Choose a joint first');};
$('load').onclick=()=>$('project-file').click();$('save').onclick=saveProject;$('export').onclick=exportModel;
function fileInput(id,fn){$(id).onchange=async e=>{const f=e.target.files[0];e.target.value='';if(f)try{await fn(f);}catch(err){msg(err.message);console.error(err);}};}
fileInput('glb-file',async f=>changeModel('glb',await f.arrayBuffer()));
fileInput('stl-file',async f=>addAccessory(await f.arrayBuffer(),f.name,selected));
fileInput('project-file',loadProject);
changeModel('male').catch(()=>{});
