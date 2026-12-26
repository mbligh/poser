// Original, stylized miniature accessories. Dimensions are in the HM08
// reference body coordinate system; they are scaled to the selected print size.
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const catalog={
 helmet:{name:'Helmet',slots:['Head'],color:0x8794a0},
 hat:{name:'Wide-brim hat',slots:['Head'],color:0x92745a},
 hood:{name:'Hood',slots:['Head'],color:0x776b7f},
 breastplate:{name:'Breastplate',slots:['Torso'],cut:'Breastplate',clearance:.035},
 leather:{name:'Leather armour',slots:['Torso'],cut:'Leather armour',clearance:.024},
 pauldron:{name:'Pauldron',slots:['Shoulders'],color:0x8794a0},
 backpack:{name:'Backpack',slots:['Back'],color:0x91765a},
 quiver:{name:'Quiver',slots:['Back'],color:0x92745a},
 cloak:{name:'Cloak',slots:['Back'],cut:'Cloak',clearance:.012},
 sword:{name:'Sword',hands:true,color:0x9ba4b2},
 dagger:{name:'Dagger',hands:true,color:0x9ba4b2},
 axe:{name:'Axe',hands:true,color:0x9ba4b2},
 bow:{name:'Bow',hands:true,color:0xa48762},
 spear:{name:'Spear',hands:true,color:0xa5adae},
 staff:{name:'Staff',hands:true,color:0x91765a},
 shield:{name:'Shield',hands:true,color:0x9d8565}
};
export function itemsFor(slot){return Object.entries(catalog).filter(([,d])=>d.slots?.includes(slot)||(d.hands&&slot.endsWith(' hand')));}
const V=(x=0,y=0,z=0)=>new T.Vector3(x,y,z),Y=V(0,1,0);
function parts(){
 const pieces=[];
 function add(g,at=V(),rotation=null){
  if(rotation)g.applyQuaternion(rotation);
  g.translate(at.x,at.y,at.z);
  if(g.index){const original=g;g=g.toNonIndexed();original.dispose();}
  for(const key of Object.keys(g.attributes))if(key!=='position'&&key!=='normal')g.deleteAttribute(key);
  pieces.push(g);
 }
 function ellipsoid(x,y,z,at=V()){
  const g=new T.SphereGeometry(1,24,16);g.scale(x,y,z);add(g,at);
 }
 function box(x,y,z,at=V(),q=null){add(new T.BoxGeometry(x,y,z),at,q);}
 function rod(a,b,r=.025,r2=r){
  const delta=b.clone().sub(a),q=new T.Quaternion().setFromUnitVectors(Y,delta.clone().normalize());
  add(new T.CylinderGeometry(r2,r,delta.length(),16),a.clone().lerp(b,.5),q);
 }
 function tube(points,r=.019){
  const path=new T.CatmullRomCurve3(points);
  add(new T.TubeGeometry(path,Math.max(16,points.length*4),r,10,false));
  ellipsoid(r,r,r,points[0]);ellipsoid(r,r,r,points.at(-1));
 }
 function relief(points,depth,at=V()){
  const s=new T.Shape();points.forEach(([x,y],i)=>i?s.lineTo(x,y):s.moveTo(x,y));s.closePath();
  const g=new T.ExtrudeGeometry(s,{depth,bevelEnabled:true,bevelThickness:.008,bevelSize:.008,bevelSegments:2,steps:1});
  g.translate(0,0,-depth/2);add(g,at);
 }
 // Lathed profile in Y, scale separately for oval skull/shoulder shapes.
 function lathe(profile,sx=1,sz=1,at=V()){
  const g=new T.LatheGeometry(profile.map(([r,y])=>new T.Vector2(r,y)),40);
  g.scale(sx,1,sz);add(g,at);
 }
 function finish(){const g=mergeGeometries(pieces);pieces.forEach(p=>p.dispose());g.computeBoundingBox();g.computeBoundingSphere();return g;}
 return {add,ellipsoid,box,rod,tube,relief,lathe,finish};
}
function bounds(rig,predicate){
 const b=new T.Box3(),p=V();
 for(const index of Object.keys(rig.skinIndex).map(Number)){
  const i=index*3;
  if(predicate(rig.base[i],rig.base[i+1],rig.base[i+2]))b.expandByPoint(p.fromArray(rig.points,i));
 }
 return b;
}
function handGeometry(id){
 const p=parts(),{rod,tube,relief,ellipsoid,box}=p;
 const grip=()=>{rod(V(0,-.088),V(0,.085),.022);for(let i=-3;i<=3;i++)rod(V(0,i*.021-.005),V(0,i*.021+.005),.025);};
 switch(id){
 case 'sword': case 'dagger':{
  const length=id==='sword'?.76:.31,width=id==='sword'?.052:.043;
  grip();ellipsoid(.035,.038,.035,V(0,-.103));
  rod(V(-.105,.087),V(.105,.087),.021);ellipsoid(.028,.028,.028,V(-.105,.087));ellipsoid(.028,.028,.028,V(.105,.087));
  relief([[-width,.086],[width,.086],[width*.83,length-.11],[0,length],[-width*.83,length-.11]],.023);
  rod(V(0,.105,.013),V(0,length-.095,.013),.009);
  break;}
 case 'axe':
  grip();rod(V(0,-.24),V(0,.41),.025);
  relief([[-.018,.19],[.10,.18],[.21,.12],[.24,.22],[.23,.38],[.16,.45],[.08,.37],[-.018,.34]],.046);
  ellipsoid(.042,.068,.040,V(0,.27));break;
 case 'bow':{
  grip();
  const points=[V(.17,-.67),V(.03,-.54),V(-.07,-.36),V(-.045,-.16),V(0,0),V(-.045,.16),V(-.07,.36),V(.03,.54),V(.17,.67)];
  tube(points,.027);
  rod(points[0],points.at(-1),.014);
  ellipsoid(.032,.038,.032,points[0]);ellipsoid(.032,.038,.032,points.at(-1));break;}
 case 'spear':
  rod(V(0,-.83),V(0,.78),.025);grip();
  relief([[0,.99],[.064,.80],[.025,.72],[-.025,.72],[-.064,.80]],.035);
  rod(V(0,.69),V(0,.80),.034);break;
 case 'staff':
  tube([V(0,-.76),V(.025,-.4),V(0,0),V(-.018,.36),V(0,.78)],.026);
  grip();ellipsoid(.073,.083,.073,V(0,.82));rod(V(0,.68),V(0,.79),.042);break;
 case 'shield':{
  grip();
  // A sturdy heater shield, with rim, boss and a raised longitudinal rib.
  const shape=[[-.235,.29],[.235,.29],[.22,-.085],[.14,-.23],[0,-.36],[-.14,-.23],[-.22,-.085]];
  relief(shape,.048,V(0,0,.075));
  const rim=shape.map(([x,y])=>V(x,y,.105));tube([...rim,rim[0]],.018);
  ellipsoid(.075,.075,.046,V(0,.06,.115));rod(V(0,-.25,.11),V(0,.23,.11),.021);
  for(const x of [-.125,.125])for(const y of [-.04,.17])ellipsoid(.027,.027,.028,V(x,y,.11));
  rod(V(0,-.068),V(0,-.068,.068),.031);rod(V(0,.068),V(0,.068,.068),.031);break;}
 }
 return p.finish();
}
export function restFrames(rig){
 const inverse=rig.mesh.matrixWorld.clone().invert();
 rig.frames=new Map(rig.pivots.map(({bone})=>[bone.userData.name||bone.name,inverse.clone().multiply(bone.matrixWorld)]));
}
const centerOf=(rig,id)=>new T.Vector3().setFromMatrixPosition(rig.frames.get(id));
function getHand(rig,side){
 const index=centerOf(rig,'finger2-1.'+side),middle=centerOf(rig,'finger3-1.'+side),little=centerOf(rig,'finger5-1.'+side);
 const y=index.clone().sub(little).normalize(),finger=centerOf(rig,'finger3-2.'+side).sub(middle);
 const z=V(1,0,0).transformDirection(rig.frames.get('finger3-1.'+side)).addScaledVector(y,-V(1,0,0).transformDirection(rig.frames.get('finger3-1.'+side)).dot(y)).normalize();
 const x=y.clone().cross(z).normalize();z.copy(x).cross(y).normalize();
 const origin=middle.clone().addScaledVector(z,.024).addScaledVector(finger.normalize(),.009);
 return {origin,basis:new T.Matrix4().makeBasis(x,y,z)};
}
export function buildItem(rig,id,joint,slot){
 const spec=catalog[id];if(!spec||spec.cut||!rig.frames.has(joint))throw Error('Choose a compatible equipment joint.');
 const frame=rig.frames.get(joint).clone().invert(),p=parts();
 let origin,basis=new T.Matrix4(),geometry;
 if(spec.hands){
  const side=joint.endsWith('.L')?'L':joint.endsWith('.R')?'R':slot==='Left hand'?'L':'R';
  ({origin,basis}=getHand(rig,side));geometry=handGeometry(id);
 }else if(spec.slots.includes('Head')){
  const b=bounds(rig,(x,y)=>y>.69),s=b.getSize(V()),c=b.getCenter(V());
  const rx=s.x*.56+.012,rz=s.z*.54+.012;
  origin=V(c.x,b.min.y+s.y*.40,c.z-.006);
  if(id==='helmet'){
   p.lathe([[0,0],[1,0],[1,.025],[.97,.07],[.81,.11],[.49,.15],[0,.16]],rx,rz);
   p.lathe([[.94,-.014],[1.09,-.014],[1.09,.013],[.94,.013],[.94,-.014]],rx,rz);
   for(const x of [-.65,.65])p.ellipsoid(.023,.023,.023,V(rx*x,.012,rz*.75));
  }else if(id==='hat'){
   p.lathe([[0,-.013],[1.57,-.013],[1.57,.013],[.93,.028],[.86,.13],[.66,.17],[0,.17]],rx,rz);
   p.lathe([[.88,.028],[1,.028],[.98,.055],[.88,.055],[.88,.028]],rx,rz);
  }else{
   // Curved hood with an open face; solid overlapping fabric lobes.
   p.ellipsoid(rx,.12,rz*.85,V(0,.055,-rz*.26));
   for(const side of [-1,1])p.ellipsoid(rx*.40,.105,rz*.67,V(side*rx*.76,-.009,0));
   p.ellipsoid(rx*.87,.045,rz*.96,V(0,-.069,-rz*.19));
  }
 }else if(id==='pauldron'){
  const side=joint.endsWith('.R')?'R':'L',shoulder=centerOf(rig,'upperarm01.'+side),elbow=centerOf(rig,'lowerarm01.'+side);
  origin=shoulder.clone().lerp(elbow,.12);
  const y=shoulder.clone().sub(elbow).normalize(),x=V(0,0,1).cross(y).normalize(),z=x.clone().cross(y);
  basis.makeBasis(x,y,z);
  p.lathe([[0,-.08],[.91,-.08],[1,-.047],[.98,.03],[.76,.085],[0,.103]],.104,.125);
  p.lathe([[.91,-.085],[1.03,-.085],[1.05,-.058],[.92,-.058],[.91,-.085]],.104,.125);
  p.ellipsoid(.03,.03,.022,V(0,-.035,.12));
 }else{
  const b=bounds(rig,(x,y)=>Math.abs(x)<.155&&y>.21&&y<.55),s=b.getSize(V()),c=b.getCenter(V());
  origin=V(c.x,c.y,b.min.z-.045);
  if(id==='backpack'){
   p.ellipsoid(s.x*.48,.20,.10,V(0,0,-.045));
   p.ellipsoid(s.x*.48,.07,.103,V(0,.13,-.053));
   p.ellipsoid(.10,.082,.043,V(0,-.07,-.133));
   for(const sign of [-1,1]){
    p.tube([V(sign*.105,.14,-.07),V(sign*.115,.19,.02),V(sign*.115,.15,s.z+.04),V(sign*.105,-.13,s.z+.04),V(sign*.095,-.16,-.045)],.023);
    p.box(.04,.04,.025,V(sign*.115,-.03,s.z+.055));
   }
  }else{
   const q=new T.Quaternion().setFromAxisAngle(V(0,0,1),-.31);
   const a=V(0,-.24,-.03).applyQuaternion(q),b=V(0,.27,-.03).applyQuaternion(q);
   p.rod(a,b,.055,.078);p.ellipsoid(.062,.036,.062,a);
   p.rod(b.clone().addScaledVector(Y,-.03),b,.085);
   for(let i=-1;i<=1;i++){
    const start=V(i*.037,.19,-.03).applyQuaternion(q),end=V(i*.037,.50+Math.abs(i)*.025,-.03).applyQuaternion(q);
    p.rod(start,end,.017);p.ellipsoid(.026,.064,.022,end.clone().lerp(start,.17));
   }
   p.tube([V(-.09,.22,0),V(-.12,.16,s.z+.025),V(.10,-.16,s.z+.025),V(.09,-.22,-.04)],.022);
  }
 }
 geometry ||= p.finish();
 // Rotate dimensions into the chosen bone's rest coordinates, preserving the
 // grip or equipment center as the origin for user adjustments.
 const local=basis.clone().premultiply(frame);local.setPosition(0,0,0);
 geometry.applyMatrix4(local);geometry.computeBoundingBox();geometry.computeBoundingSphere();
 return {geometry,position:origin.applyMatrix4(frame)};
}
