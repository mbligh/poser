import {shoulderOffsets} from './skin-elasticity.js';
// Coordinate the stock HM08 shoulder girdle without replacing the rig.
// The user's three joint rotations remain the source of truth. Automatic
// offsets are derived, not accumulated or serialized as manual rotations.
import * as T from './vendor/three/build/three.module.js';

const radians=T.MathUtils.degToRad;
function manual(j){
 return j.rest.clone().multiply(new T.Quaternion().setFromEuler(new T.Euler(...j.values.map(radians),'XYZ')));
}

export function createShoulderAssist(rig,joints){
 const chains=[],byJoint=new Map();
 const frame=rig.frames.get('spine01');
 if(!frame)return null;
 // Body-space vertical and lateral axes expressed in the chest's rest frame.
 // These follow the posed chest, not the camera or world vertical.
 const inverse=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().extractRotation(frame)).invert();
 const up=new T.Vector3(0,1,0).applyQuaternion(inverse).normalize();
 for(const side of ['L','R']){
  const [clavicle,shoulder,arm]=['clavicle','shoulder01','upperarm01'].map(id=>joints.find(j=>j.id===id+'.'+side));
  if(!clavicle||!shoulder||!arm||arm.object.parent!==shoulder.object||shoulder.object.parent!==clavicle.object)continue;
  const outward=new T.Vector3(side==='L'?1:-1,0,0).applyQuaternion(inverse);
  const axis=outward.cross(up).normalize();
  const chain={clavicle,shoulder,arm,axis};
  chains.push(chain);
  for(const j of [clavicle,shoulder,arm])byJoint.set(j,chain);
 }
 if(!chains.length)return null;
 function update({clavicle,shoulder,arm,axis},enabled){
  const c=manual(clavicle),s=manual(shoulder),a=manual(arm);
  // Measure the actual requested arm direction relative to the chest.
  // Local Y is the long axis of the original MakeHuman upper-arm bone.
  const requested=c.clone().multiply(s).multiply(a);
  const elevation=Math.asin(T.MathUtils.clamp(new T.Vector3(0,1,0).applyQuaternion(requested).dot(up),-1,1));
  // Start gently at 55 degrees from arm-down. Reach full assistance at
  // 125 degrees. Neutral and normal low arm poses are entirely unchanged.
  const amount=enabled?T.MathUtils.smoothstep(elevation,radians(-35),radians(35)):0;
  if(!amount){
   clavicle.object.quaternion.copy(c);shoulder.object.quaternion.copy(s);arm.object.quaternion.copy(a);
   return;
  }
  const elevate=degrees=>new T.Quaternion().setFromAxisAngle(axis,radians(degrees)*amount);
  const correctedC=elevate(12).multiply(c);
  const correctedParent=elevate(16).multiply(correctedC).multiply(s);
  clavicle.object.quaternion.copy(correctedC);
  shoulder.object.quaternion.copy(correctedC.clone().invert().multiply(correctedParent));
  // Preserve the requested upper-arm orientation while raising its pivot.
  // Elbow, grip and rigid attachments keep their relative orientations.
  arm.object.quaternion.copy(correctedParent.clone().invert().multiply(requested).normalize());
 }
 return {
  apply(j,enabled){
   const chain=byJoint.get(j);if(!chain)return false;
   update(chain,enabled);return true;
  },
  applyAll(enabled){for(const chain of chains)update(chain,enabled);},
  affected(j){
   const chain=byJoint.get(j);
   return chain?[chain.clavicle.object,chain.shoulder.object,chain.arm.object]:null;
  }
 };
}

// A second, independent correction restores the upper shoulder contour.
// It measures the actual linearly skinned surface (including body morphs),
// not the arm's Euler angles or a hard-coded neutral-mesh sculpt. Work in
// the chest's anatomical frame so torso rotation and camera are irrelevant.
const PROFILE_START=.42,PROFILE_END=1.20,PROFILE_COUNT=65,BRIDGE_START=.48,BRIDGE_END=1.12;
const step=(PROFILE_END-PROFILE_START)/(PROFILE_COUNT-1);
const smooth=T.MathUtils.smoothstep;
function sample(a,x){
 const i=T.MathUtils.clamp((x-PROFILE_START)/step,0,a.length-1),j=Math.floor(i);
 return T.MathUtils.lerp(a[j],a[Math.min(j+1,a.length-1)],i-j);
}
function addEdge(profile,a,b,width,sign){
 let x=sign*a.x/width,X=sign*b.x/width,y=a.y,Y=b.y;
 if(x>X){[x,X]=[X,x];[y,Y]=[Y,y];}
 if(X-x<1e-8)return;
 const first=Math.max(0,Math.ceil((x-PROFILE_START)/step)),last=Math.min(profile.length-1,Math.floor((X-PROFILE_START)/step));
 for(let i=first;i<=last;i++){
  const t=(PROFILE_START+i*step-x)/(X-x);
  profile[i]=Math.max(profile[i],T.MathUtils.lerp(y,Y,t));
 }
}

// Return a smoothly tapered vertical lift field in the local shoulder band.
// The bridge joins the medial trapezius to the lateral deltoid, filling only
// concavities. It will not add a fixed hump to an already rounded shoulder.
function shoulderProfile(mesh,frame,pivot,sign,amount,elasticity){
 const width=Math.abs(pivot.x),g=mesh.geometry,pos=g.attributes.position;
 if(width<.04||!g.index)return null;
 const projected=new Map(),p=new T.Vector3();
 for(let i=0;i<pos.count;i++){
  const x=sign*pos.getX(i)/width,y=(pos.getY(i)-pivot.y)/width;
  if(x<=.18||x>=1.7||y<=-.6||y>=.85)continue;
  projected.set(i,mesh.getVertexPosition(i,p).applyMatrix4(frame).clone());
 }
 const profile=new Float64Array(PROFILE_COUNT).fill(-Infinity),indices=g.index.array;
 for(let i=0;i<indices.length;i+=3){
  const a=projected.get(indices[i]),b=projected.get(indices[i+1]),c=projected.get(indices[i+2]);
  if(!a||!b||!c)continue;
  addEdge(profile,a,b,width,sign);addEdge(profile,b,c,width,sign);addEdge(profile,c,a,width,sign);
 }
 // No invented surface if an extreme cross-body pose leaves the band empty.
 if(!profile.every(Number.isFinite))return null;
 const medial=sample(profile,BRIDGE_START),lateral=sample(profile,BRIDGE_END);
 const raw=Array.from(profile,(height,i)=>{
  const x=PROFILE_START+i*step,t=T.MathUtils.clamp((x-BRIDGE_START)/(BRIDGE_END-BRIDGE_START),0,1);
  const gap=T.MathUtils.lerp(medial,lateral,t)-height;
  const taper=smooth(x,BRIDGE_START,BRIDGE_START+.09)*(1-smooth(x,BRIDGE_END-.09,BRIDGE_END));
  return Math.min(width*.23,Math.max(0,gap)*taper);
 });
 // Smooth the sampled correction, not the sculpt itself.
 const lift=raw.map((_,i)=>[1,2,3,2,1].reduce((sum,w,k)=>sum+w*raw[T.MathUtils.clamp(i+k-2,0,raw.length-1)],0)/9);
 if(Math.max(...lift)<.0005){
  if(!elasticity)return null;
  lift.fill(0);
 }
 return {pivot,width,sign,amount,profile,lift,projected};
}

function weightAt(pos,i,field,point){
 const {pivot,width,sign,amount,profile,lift}=field;
 const x=sign*pos.getX(i)/width,y=(pos.getY(i)-pivot.y)/width;
 const vx=sign*point.x/width;
 if(vx<PROFILE_START||vx>PROFILE_END)return 0;
 const depth=(sample(profile,vx)-point.y)/width;
 const mask=smooth(x,.25,.40)*(1-smooth(x,1.25,1.55))*smooth(y,-.45,-.12)*(1-smooth(y,.63,.83))*(1-smooth(depth,.05,.42));
 return amount*sample(lift,vx)*mask;
}

export function createShoulderSurface(rig,smoothBodyNormals=g=>g.computeVertexNormals()){
 const body=rig.mesh,bones=new Map(body.skeleton.bones.map(b=>[b.userData.name||b.name,b]));
 const chest=bones.get('spine01'),states=new WeakMap();
 if(!chest)return null;
 function restore(mesh){
  const state=states.get(mesh);if(!state)return;
  states.delete(mesh);
  const g=mesh.geometry,pos=g.attributes.position,normal=g.attributes.normal;
  if(g!==state.geometry||pos!==state.position)return;
  pos.array.set(state.positions);pos.needsUpdate=true;
  if(normal===state.normal){normal.array.set(state.normals);normal.needsUpdate=true;}
  mesh.boundingBox=null;mesh.boundingSphere=null;
 }
 function update(meshes,enabled){
  // Geometry positions are normally immutable morphed bind-space coordinates.
  // Never accumulate corrections, and restore before fitting/shaping/topology
  // edits. The GPU and getVertexPosition then use the identical corrected
  // positions, including in the detail preview and the STL exporter.
  for(const mesh of meshes)restore(mesh);
  const restChest=rig.frames.get('spine01');
  if(!enabled||!restChest)return;
  const worldToChest=restChest.clone().multiply(chest.matrixWorld.clone().invert());
  const chestToWorld=worldToChest.clone().invert();
  const bodyFrame=worldToChest.clone().multiply(body.matrixWorld);
  const fields=[];
  for(const side of ['L','R']){
   const arm=bones.get('upperarm01.'+side),rest=rig.frames.get('upperarm01.'+side),sign=side==='L'?1:-1;
   if(!arm||!rest)continue;
   const direction=new T.Vector3(0,1,0).transformDirection(worldToChest.clone().multiply(arm.matrixWorld));
   // A sideways, elevated arm is the condition in which this contour is
   // meaningful. Avoid altering ordinary low poses or cross-body reaches.
   const amount=smooth(direction.y,Math.sin(radians(-35)),0)*Math.max(smooth(sign*direction.x,.15,.55),smooth(direction.y,.8,.98));
   if(!amount)continue;
   const field=shoulderProfile(body,bodyFrame,new T.Vector3().setFromMatrixPosition(rest),sign,amount,rig.elasticity);
   if(field)fields.push(field);
  }
  if(!fields.length)return;
  const p=new T.Vector3(),delta=new T.Vector3(),blend=new T.Matrix3();
  for(const mesh of meshes){
   const g=mesh.geometry,pos=g.attributes.position,normal=g.attributes.normal,si=g.attributes.skinIndex,sw=g.attributes.skinWeight;
   if(!mesh.isSkinnedMesh||!si||!sw||!normal)continue;
   const frame=worldToChest.clone().multiply(mesh.matrixWorld);
   // Transform a chest-space vertical displacement into post-skin mesh
   // space, then invert that vertex's weighted linear skin matrix. This
   // pre-distorts bind vertices by exactly the needed posed displacement.
   const vertical=new T.Vector3(0,1,0).applyMatrix3(new T.Matrix3().setFromMatrix4(mesh.matrixWorld.clone().invert().multiply(chestToWorld)));
   const matrices=new Map(),offsets=new Map(),outside=mesh.userData.detailSurface?.n;
   function matrix(id){
    if(!matrices.has(id)){
     const m=mesh.bindMatrixInverse.clone().multiply(mesh.skeleton.bones[id].matrixWorld).multiply(mesh.skeleton.boneInverses[id]).multiply(mesh.bindMatrix);
     matrices.set(id,new T.Matrix3().setFromMatrix4(m).elements);
    }
    return matrices.get(id);
   }
   // Use the same displacement for the garment's outer and inner shell
   // vertices. Their inherited skin weights are already identical.
   const samples=outside||pos.count,lifts=new Float64Array(samples);
   for(let i=0;i<samples;i++){
    for(const field of fields){
     const x=field.sign*pos.getX(i)/field.width,y=(pos.getY(i)-field.pivot.y)/field.width;
     if(x<=.25||x>=1.55||y<=-.45||y>=.83)continue;
     const point=(mesh===body?field.projected.get(i):null)||mesh.getVertexPosition(i,p).applyMatrix4(frame);
     lifts[i]+=weightAt(pos,i,field,point);
    }
   }
   const relax=shoulderOffsets(mesh,fields,frame,lifts,rig.elasticity,p);
   const toMesh=new T.Matrix3().setFromMatrix4(frame.clone().invert());
   for(let i=0;i<pos.count;i++){
    const ref=(g.userData.hairRefs?.[i]??i)%samples;
    const lift=lifts[ref];
    if(relax){
     relax(ref,delta).applyMatrix3(toMesh).addScaledVector(vertical,lift);
     if(delta.lengthSq()<1e-12)continue;
    }else{
     if(lift<1e-6)continue;
     delta.copy(vertical).multiplyScalar(lift);
    }
    const a=blend.elements;a.fill(0);
    for(let k=0;k<4;k++){
     const w=sw.getComponent(i,k);if(!w)continue;
     const b=matrix(si.getComponent(i,k));
     for(let n=0;n<9;n++)a[n]+=w*b[n];
    }
    // Very extreme linear-blend twists can be nearly singular. Limit the
    // inverse correction rather than creating a spike or nonfinite vertex.
    if(Math.abs(blend.determinant())<.05)continue;
    const limit=(relax?delta.length():lift)*3;
    delta.applyMatrix3(blend.invert());
    if(delta.lengthSq()>limit*limit)delta.setLength(limit);
    if(delta.toArray().every(Number.isFinite))offsets.set(i,delta.clone());
   }
   if(!offsets.size)continue;
   const state={geometry:g,position:pos,normal,positions:pos.array.slice(),normals:normal.array.slice()};states.set(mesh,state);
   for(const [i,d] of offsets)pos.setXYZ(i,pos.getX(i)+d.x,pos.getY(i)+d.y,pos.getZ(i)+d.z);
   pos.needsUpdate=true;
   if(mesh===body||g.userData.skinRefs)smoothBodyNormals(g);else g.computeVertexNormals();
   // Preserve original lighting outside the affected patch and its one-ring.
   const touched=new Set(offsets.keys()),idx=g.index?.array;
   if(idx)for(let i=0;i<idx.length;i+=3){
    if(offsets.has(idx[i])||offsets.has(idx[i+1])||offsets.has(idx[i+2])){
     touched.add(idx[i]);touched.add(idx[i+1]);touched.add(idx[i+2]);
    }
   }
   // UV seam copies share the same normal even if only one has a changed
   // incident face. The original HM08 vertex IDs identify those copies.
   const refs=g.userData.skinRefs;
   if(refs){
    const changedRefs=new Set([...touched].map(i=>refs[i]).filter(i=>i!==undefined));
    for(let i=0;i<refs.length;i++)if(changedRefs.has(refs[i]))touched.add(i);
   }
   for(let i=0;i<normal.count;i++)if(!touched.has(i))normal.setXYZ(i,state.normals[3*i],state.normals[3*i+1],state.normals[3*i+2]);
   normal.needsUpdate=true;mesh.boundingBox=null;mesh.boundingSphere=null;
  }
 }
 return {restore,update,reference(mesh){
  const state=states.get(mesh);
  return state?new T.BufferAttribute(state.positions,3):mesh.geometry.attributes.position;
 }};
}
