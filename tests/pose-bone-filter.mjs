// Test the actual editor's handle and body-part filtering functions without
// requiring a WebGL context, using a real Three.js scene and skin weights.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as T from 'three';
import {inspectModel,influencingBones} from '../model-inspector.js';

const model=new T.Group();
function bone(name,parent=model){const o=new T.Bone();o.name=name;parent.add(o);return o;}
const parent=bone('Root'),weighted=bone('WeightedArm',parent),unused=bone('UnusedLeaf',parent);
const external=bone('DisconnectedControl'),rigid=bone('RigidAnchor');
const geo=new T.BufferGeometry();
geo.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,2,0],3));
geo.setAttribute('skinIndex',new T.Uint16BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0],4));
geo.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0],4));
const mesh=new T.SkinnedMesh(geo,new T.MeshBasicMaterial());
model.add(mesh);model.updateMatrixWorld(true);mesh.bind(new T.Skeleton([parent,weighted,unused]));
rigid.add(new T.Mesh(new T.BoxGeometry(),new T.MeshBasicMaterial()));
const info=inspectModel(model),influences=influencingBones(info);
assert.deepEqual(influences,new Set([parent,weighted,rigid]));
const joints=[parent,weighted,unused,external,rigid].map(object=>({id:object.name,label:object.name,object,target:object,values:[0,0,0],rest:object.quaternion.clone(),handleLocal:new T.Vector3()}));
const handles=new T.Group(),handleGeo=new T.SphereGeometry(.025),handleMat=new T.MeshBasicMaterial(),activeMat=new T.MeshBasicMaterial();
for(const j of joints){const p=new T.Mesh(handleGeo,handleMat);p.userData.joint=j;handles.add(p);}
class Element{
 constructor(){this.children=[];this.classList={toggle(){},add(){}};}
 querySelector(){return null;}
 setAttribute(){}
 append(...children){this.children.push(...children);}
 replaceChildren(...children){this.children=children;}
}
const elements=new Map([['markers',{checked:true}],['pose-bone-filter',{value:'influencing'}]]);
const $=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id);};
const document={createElement:()=>new Element()};
const app=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8');
const slice=(a,b)=>app.slice(app.indexOf(a),app.indexOf(b));
const instance=new Function('$','document','joints','handles','importedInfluencingBones','handleMat','activeMat','T',`
 let selected=joints[0],kind='glb',rigAdapter=null,detailPreview=null,extraction=null;
 const wholeControl={label:"Whole",whole:true};
 const finishDrag=()=>{},partName=j=>j.label;
 const select=j=>{selected=j;renderJoints();updateHandles();};
 ${slice('function jointInView(j){','const handleGeo=')}
 ${slice('function segmentPoint(j){','function setupSegment(j){')}
 ${slice('function updateHandles(){','function slider(')}
 return {viewJoints,select,renderJoints,updateHandles,selected:()=>selected,
         mapped(){rigAdapter={};joints[0].adapterFrame={};}};
`)($,document,joints,handles,influences,handleMat,activeMat,T);
const shown=()=>handles.children.filter(p=>p.visible).map(p=>p.userData.joint.label);
instance.renderJoints();instance.updateHandles();
assert.deepEqual(shown(),['Root','WeightedArm','RigidAnchor']);
assert.equal($('joints').children.length,4);
assert.equal($('joints').children[0].textContent,"Whole");
assert.match($('pose-bone-count').textContent,/3 of 5/);
const filter=$('pose-bone-filter');
filter.value='all';filter.onchange();
assert.equal(shown().length,5);assert.equal($('joints').children.length,6);
instance.select(joints[3]);joints[3].values[2]=20;external.rotation.z=.3;
filter.value='influencing';filter.onchange();
assert.deepEqual(shown(),['Root','WeightedArm','RigidAnchor']);
assert.notEqual(instance.selected(),joints[3]);
assert.equal(joints[3].values[2],20);assert.equal(external.rotation.z,.3);
assert.equal(joints.length,5);assert.equal(model.children.includes(external),true);
instance.select(joints[1]);
const before=mesh.getVertexPosition(1,new T.Vector3());
weighted.rotation.z=.6;model.updateMatrixWorld(true);
assert.ok(mesh.getVertexPosition(1,new T.Vector3()).distanceTo(before)>.1);
instance.mapped();filter.value='anatomical';filter.onchange();
assert.deepEqual(shown(),['Root']);assert.equal($('joints').children.length,2);
$('joints').children[0].onclick();
filter.value='all';filter.onchange();assert.equal(shown().length,5);
assert.equal(instance.selected().label,'Whole');
$('markers').checked=false;instance.updateHandles();assert.equal(handles.visible,false);
console.log('Pose bone filter: unused control rig, weighted ancestors, rigid anchors, mapped anatomy, reversible handle/list filtering and intact poses passed.');
