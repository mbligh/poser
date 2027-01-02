// Original, stylized miniature accessories. Dimensions are in the HM08
// reference body coordinate system; they are scaled to the selected print size.
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const catalog={
 helmet:{retired:true,name:'Helmet',slots:['Head'],color:0x8794a0},
 hat:{name:'Wide-brim hat',slots:['Head'],color:0x92745a},
 hood:{retired:true,name:'Hood',slots:['Head'],color:0x776b7f},
 breastplate:{name:'Breastplate',slots:['Torso'],cut:'Breastplate',clearance:.017,thickness:.011,oldClearance:.035},
 leather:{name:'Leather armour',slots:['Torso'],cut:'Leather armour',clearance:.012,thickness:.011,oldClearance:.024},
 pauldron:{name:'Pauldron',slots:['Shoulders'],color:0x8794a0},
 backpack:{name:'Backpack',slots:['Back'],color:0x91765a},
 quiver:{name:'Quiver',slots:['Back'],color:0x92745a},
 cloak:{name:'Cloak',slots:['Back'],cut:'Cloak',clearance:.006,thickness:.011,oldClearance:.012},
 sword:{name:'Sword',hands:true,color:0x9ba4b2},
 dagger:{name:'Dagger',hands:true,color:0x9ba4b2},
 axe:{name:'Axe',hands:true,color:0x9ba4b2},
 bow:{name:'Bow',hands:true,color:0xa48762},
 spear:{name:'Spear',hands:true,color:0xa5adae},
 staff:{name:'Staff',hands:true,color:0x91765a},
 shield:{name:'Shield',hands:true,color:0x9d8565},
 // Original MakeHuman community clothing (CC0 asset packs).
 'viking-tunic':{name:'Viking tunic',slots:['Torso'],asset:true,color:0x8d7658,clearance:0,thickness:.012},
 'viking-pants':{name:'Viking trousers',slots:['Legs'],asset:true,color:0x777467,clearance:0,thickness:.012},
 'viking-boots':{name:'Viking boots',slots:['Feet'],asset:true,color:0x695342,clearance:0,thickness:.012},
 'monk-robe':{name:'Monk robe',slots:['Torso'],asset:true,color:0x7b6352,clearance:0,thickness:.012},
 'monk-hood':{name:'Monk hood (up)',slots:['Head'],asset:true,color:0x7b6352,clearance:0,thickness:.012},
 'monk-hood-off':{name:'Monk hood (lowered)',slots:['Back'],asset:true,color:0x7b6352,clearance:0,thickness:.012},
 'warrior-helmet':{name:'Warrior helmet (sculpted)',slots:['Head'],asset:true,color:0x8e9cae,clearance:0,thickness:.012},
 // Hair uses fitted mesh geometry and printable lining rather than textures.
 ...Object.fromEntries([
  ['hair-short','Short cropped'],['hair-swept','Side swept'],['hair-tousled','Tousled'],
  ['hair-quiff','Quiff'],['hair-afro','Short afro'],['hair-inverted-bob','Inverted bob'],
  ['hair-bangs','Bob with bangs'],['hair-long','Long straight'],
  ['hair-updo','1950s updo'],['hair-braided-bun','Braided bun']
 ].map(([id,name])=>[id,{name:'Hair · '+name,slots:['Head'],asset:true,hair:true,color:0x594536,clearance:0,thickness:.009,retired:!['hair-short','hair-long'].includes(id)}])),
 ...Object.fromEntries([
  ['elvs_double_mh_braid','Double braid'],
  ['elvs_french_braid_variation','French braid'],
  ['elvs_unkempt_french_braid','Unkempt French braid'],
  ['rehmanpolanski_hair_bun_brown','Hair bun'],
  ['toigo_blunt_bob','Blunt bob'],
  ['toigo_curled_under_bob','Curled-under bob'],
  ['elvs_adrienne_hair','Adrienne'],
  ['elvs_hazel_hair','Hazel'],
  ['elvs_keylth_hair','Keylth'],
  ['elvs_lara_hair','Lara braid'],
  ['elvs_that_80s_babe_hair','That 80s babe'],
  ['elvs_short_daisy_hair','Short Daisy'],
  ['punkduck_alpha7_curly','Alpha 7 curly'],
  ['punkduck_alpha7_long','Alpha 7 long']
 ].map(([id,name])=>['hair-'+id,{name:'Hair · '+name,slots:['Head'],asset:true,hair:true,color:0x594536,clearance:0,thickness:.009}])),
 ...Object.fromEntries([
  ['afro01','Afro 01'],['bob01','Bob 01'],['bob02','Bob 02'],['braid01','Braid 01'],
  ['long01','Long 01'],['ponytail01','Ponytail 01'],['short01','Short 01'],['short02','Short 02'],
  ['short03','Short 03'],['short04','Short 04']
 ].map(([id,name])=>['hair-mh-'+id,{name:'Hair · '+name,slots:['Head'],asset:true,hair:true,color:0x594536,clearance:0,thickness:.009,stock:true}]))
};
export function itemsFor(slot){return Object.entries(catalog).filter(([,d])=>!d.retired&&(d.slots?.includes(slot)||(d.hands&&slot.endsWith(' hand'))));}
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
 function rod(a,b,r=.0125,r2=r){
  const delta=b.clone().sub(a),q=new T.Quaternion().setFromUnitVectors(Y,delta.clone().normalize());
  add(new T.CylinderGeometry(r2,r,delta.length(),16),a.clone().lerp(b,.5),q);
 }
 function tube(points,r=.0095){
  const path=new T.CatmullRomCurve3(points);
  add(new T.TubeGeometry(path,Math.max(16,points.length*4),r,10,false));
  ellipsoid(r,r,r,points[0]);ellipsoid(r,r,r,points.at(-1));
 }
 function relief(points,depth,at=V()){
  const s=new T.Shape();points.forEach(([x,y],i)=>i?s.lineTo(x,y):s.moveTo(x,y));s.closePath();
  const g=new T.ExtrudeGeometry(s,{depth,bevelEnabled:true,bevelThickness:.004,bevelSize:.004,bevelSegments:2,steps:1});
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
 const grip=()=>{rod(V(0,-.088),V(0,.085),.011);for(let i=-3;i<=3;i++)rod(V(0,i*.021-.005),V(0,i*.021+.005),.013);};
 switch(id){
 case 'sword': case 'dagger':{
  const length=id==='sword'?.76:.31,width=id==='sword'?.035:.028;
  grip();ellipsoid(.021,.038,.021,V(0,-.103));
  rod(V(-.105,.087),V(.105,.087),.011);ellipsoid(.015,.015,.015,V(-.105,.087));ellipsoid(.015,.015,.015,V(.105,.087));
  relief([[-width,.086],[width,.086],[width*.83,length-.11],[0,length],[-width*.83,length-.11]],.0115);
  rod(V(0,.105,.006),V(0,length-.095,.006),.005);
  break;}
 case 'axe':
  grip();rod(V(0,-.24),V(0,.41),.0125);
  relief([[-.018,.19],[.10,.18],[.21,.12],[.24,.22],[.23,.38],[.16,.45],[.08,.37],[-.018,.34]],.023);
  ellipsoid(.024,.068,.021,V(0,.27));break;
 case 'bow':{
  grip();
  const points=[V(.17,-.67),V(.03,-.54),V(-.07,-.36),V(-.045,-.16),V(0,0),V(-.045,.16),V(-.07,.36),V(.03,.54),V(.17,.67)];
  tube(points,.0135);
  rod(points[0],points.at(-1),.007);
  ellipsoid(.016,.024,.016,points[0]);ellipsoid(.016,.024,.016,points.at(-1));break;}
 case 'spear':
  rod(V(0,-.83),V(0,.78),.0125);grip();
  relief([[0,.99],[.038,.80],[.018,.72],[-.018,.72],[-.038,.80]],.0175);
  rod(V(0,.69),V(0,.80),.017);break;
 case 'staff':
  tube([V(0,-.76),V(.025,-.4),V(0,0),V(-.018,.36),V(0,.78)],.013);
  grip();ellipsoid(.040,.083,.040,V(0,.82));rod(V(0,.68),V(0,.79),.022);break;
 case 'shield':{
  grip();
  // A sturdy heater shield, with rim, boss and a raised longitudinal rib.
  const shape=[[-.235,.29],[.235,.29],[.22,-.085],[.14,-.23],[0,-.36],[-.14,-.23],[-.22,-.085]];
  relief(shape,.024,V(0,0,.044));
  const rim=shape.map(([x,y])=>V(x,y,.057));tube([...rim,rim[0]],.009);
  ellipsoid(.075,.075,.023,V(0,.06,.059));rod(V(0,-.25,.058),V(0,.23,.058),.0105);
  for(const x of [-.125,.125])for(const y of [-.04,.17])ellipsoid(.014,.014,.014,V(x,y,.058));
  rod(V(0,-.068),V(0,-.068,.044),.016);rod(V(0,.068),V(0,.068,.044),.016);break;}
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
 const y=index.clone().sub(little).normalize(),wrist=centerOf(rig,'wrist.'+side);
 const z=V(1,0,0).transformDirection(rig.frames.get('finger3-1.'+side)).addScaledVector(y,-V(1,0,0).transformDirection(rig.frames.get('finger3-1.'+side)).dot(y)).normalize();
 const x=y.clone().cross(z).normalize();z.copy(x).cross(y).normalize();
 // Use the wrist-to-knuckle distance projected across the grip axis so
 // offsets scale with the actual hand, including mirrored and morphed hands.
 // The shaft crosses the palm behind the base knuckles, not the proximal
 // finger segments. The flexion normal points toward the palmar surface.
 const palm=middle.clone().sub(wrist).projectOnVector(x);
 const length=palm.length();
 const origin=index.clone().lerp(little,.5)
  .addScaledVector(palm,-.11)
  .addScaledVector(z,length*.24);
 return {origin,basis:new T.Matrix4().makeBasis(x,y,z)};
}
export function buildItem(rig,id,joint,slot,dimensions=[1,1,1]){
 const spec=catalog[id];if(!spec||(spec.cut||spec.asset)||!rig.frames.has(joint))throw Error('Choose a compatible equipment joint.');
 const frame=rig.frames.get(joint).clone().invert(),p=parts();
 let origin,basis=new T.Matrix4(),geometry;
 if(spec.hands){
  const side=joint.endsWith('.L')?'L':joint.endsWith('.R')?'R':slot==='Left hand'?'L':'R';
  ({origin,basis}=getHand(rig,side));geometry=handGeometry(id);
 }else if(spec.slots.includes('Head')){
  const b=bounds(rig,(x,y)=>y>.69),s=b.getSize(V()),c=b.getCenter(V());
  const rx=s.x*.56+.006,rz=s.z*.54+.006;
  origin=V(c.x,b.min.y+s.y*.40,c.z-.006);
  if(id==='helmet'){
   p.lathe([[0,0],[1,0],[1,.025],[.97,.07],[.81,.11],[.49,.15],[0,.16]],rx,rz);
   p.lathe([[.97,-.007],[1.045,-.007],[1.045,.007],[.97,.007],[.97,-.007]],rx,rz);
   for(const x of [-.65,.65])p.ellipsoid(.013,.013,.013,V(rx*x,.012,rz*.75));
  }else if(id==='hat'){
   p.lathe([[0,-.0065],[1.57,-.0065],[1.57,.0065],[.93,.028],[.86,.13],[.66,.17],[0,.17]],rx,rz);
   p.lathe([[.91,.028],[.97,.028],[.95,.045],[.91,.045],[.91,.028]],rx,rz);
  }else{
   // Curved hood with an open face; solid overlapping fabric lobes.
   p.ellipsoid(rx,.12,rz*.85,V(0,.055,-rz*.26));
   for(const side of [-1,1])p.ellipsoid(rx*.33,.105,rz*.63,V(side*rx*.76,-.009,0));
   p.ellipsoid(rx*.87,.035,rz*.92,V(0,-.069,-rz*.19));
  }
 }else if(id==='pauldron'){
  const side=joint.endsWith('.R')?'R':'L',shoulder=centerOf(rig,'upperarm01.'+side),elbow=centerOf(rig,'lowerarm01.'+side);
  origin=shoulder.clone().lerp(elbow,.12);
  const y=shoulder.clone().sub(elbow).normalize(),x=V(0,0,1).cross(y).normalize(),z=x.clone().cross(y);
  basis.makeBasis(x,y,z);
  p.lathe([[0,-.08],[.91,-.08],[1,-.047],[.98,.03],[.76,.085],[0,.103]],.094,.112);
  p.lathe([[.94,-.082],[1.025,-.082],[1.035,-.068],[.94,-.068],[.94,-.082]],.094,.112);
  p.ellipsoid(.018,.018,.012,V(0,-.035,.109));
 }else{
  const b=bounds(rig,(x,y)=>Math.abs(x)<.155&&y>.21&&y<.55),s=b.getSize(V()),c=b.getCenter(V());
  origin=V(c.x,c.y,b.min.z-.025);
  if(id==='backpack'){
   p.ellipsoid(s.x*.46,.20,.055,V(0,0,-.023));
   p.ellipsoid(s.x*.46,.07,.057,V(0,.13,-.028));
   p.ellipsoid(.10,.082,.024,V(0,-.07,-.066));
   for(const sign of [-1,1]){
    p.tube([V(sign*.105,.14,-.045),V(sign*.115,.19,.02),V(sign*.115,.15,s.z+.04),V(sign*.105,-.13,s.z+.04),V(sign*.095,-.16,-.025)],.012);
    p.box(.035,.04,.013,V(sign*.115,-.03,s.z+.05));
   }
  }else{
   const q=new T.Quaternion().setFromAxisAngle(V(0,0,1),-.31);
   const a=V(0,-.24,-.03).applyQuaternion(q),b=V(0,.27,-.03).applyQuaternion(q);
   p.rod(a,b,.038,.055);p.ellipsoid(.044,.036,.044,a);
   p.rod(b.clone().addScaledVector(Y,-.03),b,.060);
   for(let i=-1;i<=1;i++){
    const start=V(i*.025,.19,-.03).applyQuaternion(q),end=V(i*.025,.50+Math.abs(i)*.025,-.03).applyQuaternion(q);
    p.rod(start,end,.0085);p.ellipsoid(.015,.064,.012,end.clone().lerp(start,.17));
   }
   p.tube([V(-.09,.22,0),V(-.12,.16,s.z+.025),V(.10,-.16,s.z+.025),V(.09,-.22,-.04)],.011);
  }
 }
 geometry ||= p.finish();
 // Rotate dimensions into the chosen bone's rest coordinates, preserving the
 // grip or equipment center as the origin for user adjustments.
 const local=basis.clone().premultiply(frame);local.setPosition(0,0,0);
 geometry.scale(...dimensions);geometry.applyMatrix4(local);geometry.computeBoundingBox();geometry.computeBoundingSphere();
 return {geometry,position:origin.applyMatrix4(frame),basis:local};
}

// A sagittal reflection in the unposed figure, expressed between two
// anatomical bone-local coordinate frames. Strip scale and translation;
// each attachment retains its own size and offset relative to its anchor.
export const oppositeBone=id=>typeof id==='string'&&/\.[LR]$/.test(id)?id.slice(0,-1)+(id.endsWith('.L')?'R':'L'):null;
export function mirrorFrame(rig,from,to=oppositeBone(from)){
 const a=rig.frames.get(from),b=rig.frames.get(to);
 if(!a||!b)throw Error('No corresponding opposite-side attachment joint.');
 return new T.Matrix4().extractRotation(b).invert()
  .multiply(new T.Matrix4().makeScale(-1,1,1))
  .multiply(new T.Matrix4().extractRotation(a));
}

// A reflection reverses handedness: reverse triangle winding as well as
// transforming vertices and normals, so printed surfaces still face out.
export function reflectGeometry(g,m){
 g.applyMatrix4(m);
 if(g.index){
  for(let i=0;i<g.index.count;i+=3){
   const a=g.index.getX(i+1);g.index.setX(i+1,g.index.getX(i+2));g.index.setX(i+2,a);
  }
  g.index.needsUpdate=true;
 }else for(const attr of Object.values(g.attributes)){
  for(let i=0;i<attr.count;i+=3)for(let k=0;k<attr.itemSize;k++){
   const a=attr.getComponent(i+1,k);attr.setComponent(i+1,k,attr.getComponent(i+2,k));attr.setComponent(i+2,k,a);
  }
  attr.needsUpdate=true;
 }
 g.computeBoundingBox();g.computeBoundingSphere();
 return g;
}

// Raw props use a fixed X-reflected copy of their original geometry; the
// remaining transform must stay right-handed. Catalog props instead use a
// mirrored anatomical fit from the opposite bone, so conjugate both edits.
export function mirrorAttachment(rig,item){
 const joint=oppositeBone(item.joint),c=mirrorFrame(rig,item.joint,joint),ci=c.clone().invert();
 const q=new T.Matrix4().makeRotationFromQuaternion(new T.Quaternion().fromArray(item.rotationQuat));
 const correction=item.catalog?ci:new T.Matrix4().makeScale(-1,1,1);
 const rotation=new T.Quaternion().setFromRotationMatrix(c.clone().multiply(q).multiply(correction)).normalize();
 const euler=new T.Euler().setFromQuaternion(rotation,'XYZ');
 const stretch=c.clone().multiply(new T.Matrix4().fromArray(item.figureStretch)).multiply(ci);
 // Keep exactly affine: avoid rounding differences in the persisted matrix.
 stretch.setPosition(0,0,0);stretch.elements[3]=stretch.elements[7]=stretch.elements[11]=0;stretch.elements[15]=1;
 const slot=item.slot==='Left hand'?'Right hand':item.slot==='Right hand'?'Left hand':item.slot;
 return {...item,joint,slot,mirrored:!item.mirrored,rotationQuat:rotation.toArray(),
  rotation:[euler.x,euler.y,euler.z].map(T.MathUtils.radToDeg),
  position:new T.Vector3().fromArray(item.position).applyMatrix4(c).toArray(),
  figureStretch:stretch.toArray()};
}

export function mirrorGrip(rig,grip){
 if(!grip)return null;
 return Object.fromEntries(Object.entries(grip).map(([id,values])=>{
  const opposite=oppositeBone(id),c=mirrorFrame(rig,id,opposite);
  const rotation=new T.Matrix4().makeRotationFromEuler(new T.Euler(...values.map(T.MathUtils.degToRad),'XYZ'));
  const e=new T.Euler().setFromRotationMatrix(c.clone().multiply(rotation).multiply(c.clone().invert()),'XYZ');
  return [opposite,[e.x,e.y,e.z].map(T.MathUtils.radToDeg)];
 }));
}
