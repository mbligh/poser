// Experimental extraction of sculpted trousers from a neutral Biped GLB.
// The output is a regular HM08 vertex mapping + OBJ, not a second skeleton.
// Source geometry stays in the browser; no model or texture is bundled.
import * as T from 'three';
import {detectRigAdapter} from './rig-adapter.js';
import {normalTexture,refineReliefUV,surfaceHeights} from './surface-detail.js';

const lerp=T.MathUtils.lerp, clamp=T.MathUtils.clamp;
function average(a,b){return a.clone().add(b).multiplyScalar(.5);}
function atY(a,b,y){return a.clone().lerp(b,clamp((y-a.y)/(b.y-a.y),0,1));}
function section(leg,y){return y<=leg.knee.y?atY(leg.ankle,leg.knee,y):atY(leg.knee,leg.hip,y);}
function piecewise(x,source,output){
 let k=0;while(k<source.length-2&&x>source[k+1])k++;
 return lerp(output[k],output[k+1],(x-source[k])/(source[k+1]-source[k]));
}
function legs(points){
 return Object.fromEntries(['L','R'].map(side=>[side,{
  hip:points('upperleg01.'+side),knee:points('lowerleg01.'+side),ankle:points('foot.'+side)
 }]));
}
function mid(l,key){return average(l.L[key],l.R[key]);}

// A joint pivot is not necessarily the same internal anatomical point in
// two rigs. Estimate the sagittal registration bias from central torso
// cross-sections of the source and immutable neutral reference. Only the
// section's center is used: no garment width, thickness or folds are copied.
const torsoRegistrationCache=new WeakMap();
function sagittalIndex(positions,indices,lo,hi,width,centerX){
 const cell=(hi-lo)/24,bins=new Map();
 for(let i=0;i<indices.length;i+=3){
  const a=positions[indices[i]],b=positions[indices[i+1]],c=positions[indices[i+2]];
  if(!a||!b||!c)continue;
  const min=Math.min(a.y,b.y,c.y),max=Math.max(a.y,b.y,c.y);
  if(max<lo||min>hi||Math.min(a.x,b.x,c.x)>centerX+width||Math.max(a.x,b.x,c.x)<centerX-width)continue;
  const face={tri:new T.Triangle(a,b,c),min,max};
  for(let k=Math.floor((min-lo)/cell);k<=Math.floor((max-lo)/cell);k++){
   if(!bins.has(k))bins.set(k,[]);bins.get(k).push(face);
  }
 }
 const ray=new T.Ray(new T.Vector3(),new T.Vector3(0,0,1)),q=new T.Vector3();
 return (x,y)=>{
  const list=bins.get(Math.floor((y-lo)/cell))||[];
  let front=-Infinity,back=Infinity;
  ray.origin.set(x,y,-1e4);
  for(const {tri,min,max} of list){
   if(y<min||y>max||!ray.intersectTriangle(tri.a,tri.b,tri.c,false,q))continue;
   front=Math.max(front,q.z);back=Math.min(back,q.z);
  }
  return front-back>1e-6?{front,back,center:(front+back)/2}:null;
 };
}
function median(values){const a=values.slice().sort((a,b)=>a-b),i=Math.floor(a.length/2);return a.length%2?a[i]:(a[i-1]+a[i])/2;}
function torsoRegistration(model,rig,sourceMap,neutralMap,scale,sourceBones,refit=false,bodyMeshes=null){
 const ids=new Map([...sourceBones].map(([id,b])=>[b,id]));
 const srcHip=average(sourceMap.get('upperleg01.L'),sourceMap.get('upperleg01.R'));
 const refHip=average(neutralMap.get('upperleg01.L'),neutralMap.get('upperleg01.R'));
 const srcNeck=sourceMap.get('neck01'),refNeck=neutralMap.get('neck01');
 const srcChest=sourceMap.get('spine01'),refChest=neutralMap.get('spine01');
 const span=srcNeck.y-srcHip.y,refSpan=refNeck.y-refHip.y;
 if(!(span>0&&refSpan>0))return [];
 // The model's translation in Y can change when print settings change;
 // registration samples use normalized anatomical height and relative Z.
 const signature=[scale,...srcChest.clone().sub(srcHip).toArray(),...srcNeck.clone().sub(srcHip).toArray(),
  sourceMap.get('upperleg01.L').distanceTo(sourceMap.get('upperleg01.R'))].map(x=>x.toFixed(6)).join(',');
 const previous=torsoRegistrationCache.get(rig);
 if(!refit&&previous?.model===model&&previous.signature===signature)return previous.samples;
 const sourcePositions=[],sourceIndices=[];
 model.traverse(o=>{
  if(!o.isSkinnedMesh||!o.geometry.attributes.position||(bodyMeshes&&!bodyMeshes.has(o)))return;
  // Exclude hair and other independent accessories. A triangle is a torso
  // candidate if its skin weights belong mostly to spine/pelvis/neck or
  // upper thigh; this includes exposed skin and close-fitting garments.
  const g=o.geometry,si=g.attributes.skinIndex,sw=g.attributes.skinWeight;
  if(!si||!sw)return;
  const relevant=o.skeleton.bones.map(b=>/^(spine05|spine03|spine01|neck01|upperleg01\.[LR])$/.test(ids.get(b)||''));
  const base=sourcePositions.length,n=g.attributes.position.count,weights=[];
  for(let i=0;i<n;i++){
   sourcePositions.push(o.getVertexPosition(i,new T.Vector3()).applyMatrix4(o.matrixWorld));
   let w=0;for(let k=0;k<4;k++)if(relevant[si.getComponent(i,k)])w+=sw.getComponent(i,k);weights.push(w);
  }
  const idx=g.index?.array||Array.from({length:n},(_,i)=>i);
  for(let i=0;i<idx.length;i+=3){const a=idx[i],b=idx[i+1],c=idx[i+2];if((weights[a]+weights[b]+weights[c])/3>=.35)sourceIndices.push(base+a,base+b,base+c);}
 });
 if(!sourceIndices.length)return [];
 const refPositions=rig.indices.map(i=>new T.Vector3().fromArray(refit?rig.points:rig.base,i*3)),refIndices=(rig.restIndex||rig.mesh.geometry.index).array;
 const srcWidth=sourceMap.get('upperleg01.L').distanceTo(sourceMap.get('upperleg01.R'))*.24,refWidth=neutralMap.get('upperleg01.L').distanceTo(neutralMap.get('upperleg01.R'))*.24;
 const src=sagittalIndex(sourcePositions,sourceIndices,srcHip.y-span*.18,srcNeck.y,srcWidth,srcHip.x);
 const ref=sagittalIndex(refPositions,refIndices,refHip.y-refSpan*.18,refNeck.y,refWidth,refHip.x);
 const fy=[refHip.y,refChest.y,refNeck.y],ty=[srcHip.y,srcChest.y,srcNeck.y],samples=[];
 for(let t=-.12;t<=.87;t+=.055){
  const y=srcHip.y+span*t,ry=piecewise(y,ty,fy),k=y<=srcChest.y?0:1,u=(ry-fy[k])/(fy[k+1]-fy[k]);
  const a=[refHip,refChest,refNeck],b=[srcHip,srcChest,srcNeck];
  const rz=lerp(a[k].z,a[k+1].z,u),sz=lerp(b[k].z,b[k+1].z,u),deltas=[];
  for(const lane of [-.9,-.45,0,.45,.9]){
   const s=src(srcHip.x+srcWidth*lane,y),r=ref(refHip.x+refWidth*lane,ry);
   if(!s||!r||s.front-s.back<.05*scale||r.front-r.back<.05)continue;
   deltas.push(s.center-(sz+(r.center-rz)*scale));
  }
  if(deltas.length>=3)samples.push({t,delta:clamp(median(deltas),-.095*scale,.095*scale)});
 }
 // A smooth, fixed registration field: broad center offsets only, no
 // local surface deformation and no re-fitting when the user changes morphs.
 if(!refit)torsoRegistrationCache.set(rig,{model,signature,samples});
 return samples;
}
function registrationAt(samples,t,span){
 if(samples.length<4)return {delta:0,slope:0};
 const evalAt=x=>{
  let sum=0,w=0;
  for(const s of samples){const weight=Math.exp(-.5*((x-s.t)/.12)**2);sum+=weight*s.delta;w+=weight;}
  const blend=T.MathUtils.smoothstep(x,-.35,-.12)*(1-T.MathUtils.smoothstep(x,.73,1.02));
  return w>1e-14?sum/w*blend:0;
 };
 return {delta:evalAt(t),slope:(evalAt(t+.0005)-evalAt(t-.0005))/(.001*span)};
}

// Independent correction hierarchy in the automatically aligned reference
// space. Source bones/animations are never changed. Children inherit their
// parent's correction, but the Biped neck does not drag the clavicles.
export const referenceJoints=[
 ['spine05','Pelvis',null],['spine03','Waist','spine05'],['spine01','Chest','spine03'],['neck01','Neck','spine01'],['head','Head','neck01'],
 ...['L','R'].flatMap(side=>{
  const label=side==='L'?'Left ':'Right ',id=n=>n+'.'+side;
  return [[id('clavicle'),label+'clavicle','spine01'],[id('upperarm01'),label+'shoulder',id('clavicle')],[id('lowerarm01'),label+'elbow',id('upperarm01')],[id('wrist'),label+'wrist',id('lowerarm01')],
   [id('upperleg01'),label+'hip','spine05'],[id('lowerleg01'),label+'knee',id('upperleg01')],[id('foot'),label+'ankle',id('lowerleg01')]];
 })
];
export const referenceOffsetLimit=75; // model mm
export function sanitizeReferenceOffsets(offsets){
 const clean={};
 for(const [id] of referenceJoints)if(Array.isArray(offsets?.[id])&&offsets[id].length===3&&offsets[id].every(Number.isFinite)){
  const v=offsets[id].map(x=>clamp(x,-referenceOffsetLimit,referenceOffsetLimit));
  if(v.some(x=>x!==0))clean[id]=v;
 }
 return clean;
}
export function sanitizeReferencePose(pose){
 const clean={};
 for(const [id] of referenceJoints)if(Array.isArray(pose?.[id])&&pose[id].length===3&&pose[id].every(Number.isFinite)){
  const angles=pose[id].map(v=>clamp(v,-90,90));
  if(angles.some(v=>v!==0))clean[id]=angles;
 }
 return clean;
}
function sanitizeRegistration(samples,scale){
 if(!Array.isArray(samples)||samples.length<4||samples.length>64)return null;
 if(samples.some(s=>!Number.isFinite(s?.t)||!Number.isFinite(s?.delta)||s.t<-.35||s.t>1.1))return null;
 return samples.map(s=>({t:s.t,delta:clamp(s.delta,-.095*scale,.095*scale)}));
}

// Leg surface fitting is separate from skeletal alignment. Fit broad
// sagittal midpoints of the cropped garment, not its depth or individual folds.
const legSegments=['thigh','calf'],legSides=['L','R'];
export function sanitizeLegProfile(profile){
 return Object.fromEntries(legSides.map(side=>[side,Object.fromEntries(legSegments.map(part=>{
  const v=profile?.[side]?.[part];
  return [part,{offset:Number.isFinite(v?.offset)?clamp(v.offset,-50,50):0,depth:Number.isFinite(v?.depth)?clamp(v.depth,50,150):100}];
 }))]));
}
function sanitizeLegSamples(samples){
 return Object.fromEntries(legSides.map(side=>[side,Object.fromEntries(legSegments.map(part=>{
  const a=samples?.[side]?.[part];
  return [part,Array.isArray(a)&&a.length>=4&&a.length<=32&&a.every(s=>Number.isFinite(s?.t)&&s.t>=0&&s.t<=1&&Number.isFinite(s.delta))?
   a.map(s=>({t:s.t,delta:clamp(s.delta,-.05,.05)})):[]];
 }))]));
}
function segmentEnds(leg,part){return part==='thigh'?[leg.knee,leg.hip]:[leg.ankle,leg.knee];}
function legRegistration(cut,rig,positions,ref,source,scale){
 const result=sanitizeLegSamples(null);
 if(!cut)return result;
 const lo=Math.min(...legSides.map(s=>ref[s].ankle.y),cut.bottom),hi=Math.max(...legSides.map(s=>ref[s].hip.y),cut.top);
 if(!(hi>lo))return result;
 const srcIndex=sagittalIndex(cut.vertices,cut.triangles.flat(),lo,hi,Infinity,0);
 const refIndex=sagittalIndex(positions,(rig.restIndex||rig.mesh.geometry.index).array,lo,hi,Infinity,0);
 for(const side of legSides)for(const part of legSegments){
  const [a,b]=segmentEnds(ref[side],part),[c,d]=segmentEnds(source[side],part),span=b.y-a.y;
  // The extractor works on standing figures. For extreme manual bends,
  // use the manual profile controls instead of unreliable cross sections.
  if(span<.10*scale||d.y-c.y<.10*scale)continue;
  const samples=[];
  for(let t=.18;t<=.83;t+=.065){
   const y=lerp(a.y,b.y,t);
   if(y<cut.bottom+.012*scale||y>cut.top-.012*scale||y<c.y-.015*scale||y>d.y+.015*scale)continue;
   const rx=lerp(a.x,b.x,t),sx=atY(c,d,y).x,other=side==='L'?'R':'L';
   const separation=Math.min(Math.abs(rx-atY(...segmentEnds(ref[other],part),y).x),Math.abs(sx-atY(...segmentEnds(source[other],part),y).x));
   const width=Math.min(.025*scale,separation*.22);
   if(width<.005*scale)continue;
   const deltas=[];
   for(const lane of [-1,-.5,0,.5,1]){
    const r=refIndex(rx+width*lane,y),s=srcIndex(sx+width*lane,y);
    if(!r||!s||r.front-r.back<.025*scale||s.front-s.back<.025*scale)continue;
    deltas.push((s.center-r.center)/scale);
   }
   if(deltas.length>=3)samples.push({t,delta:clamp(median(deltas),-.05,.05)});
  }
  if(samples.length>=4)result[side][part]=samples;
 }
 return result;
}
// Smooth spatial deformation, exactly zero at the hip, knee and ankle.
// The depth knob acts around the local joint line; the offset knob moves
// front and back equally. Derivatives are included in inverse garment mapping.
function legProfileAt(samples,manual,a,b,y,z,scale){
 const span=b.y-a.y,t=(y-a.y)/span;
 if(!(span>.025*scale&&t>0&&t<1))return {delta:0,dy:0,dz:0};
 const evaluate=(u)=>{
  if(u<=0||u>=1)return [0,0];
  let sum=0,w=0;
  for(const s of samples){const weight=Math.exp(-.5*((u-s.t)/.16)**2);w+=weight;sum+=s.delta*weight;}
  const fade=T.MathUtils.smoothstep(u,0,.24)*(1-T.MathUtils.smoothstep(u,.76,1));
  const depth=(manual.depth/100-1)*fade;
  return [fade*((w>1e-12?sum/w:0)+manual.offset*.001)*scale+depth*(z-lerp(a.z,b.z,u)),depth];
 };
 const [delta,dz]=evaluate(t);
 return {delta,dz,dy:(evaluate(t+.0005)[0]-evaluate(t-.0005)[0])/(.001*span)};
}

// Retarget the manually morphed anatomical reference using its actual
// skin weights. Each native bone segment is mapped in 3D to the corresponding
// source joint pair, including rest-pose angle and length differences.
// The torso uses a shared anatomical centerline: Biped Spine1 is not at
// the same anatomical height as HM08's waist, so matching names alone
// would badly stretch the abdomen.
export function referenceAlignment(model,rig,{correctTorso=true,refit=false,fitSamples=null,pose={},jointOffsets={},legSource=null,refitLegs=false,legSamples=null,correctLegs=true,legProfile=null,bodyMeshes=null}={}){
 model.updateMatrixWorld(true);
 const adapter=detectRigAdapter(model);
 if(!adapter)throw Error('A supported neutral humanoid source is required.');
 const sourceBones=new Map([...adapter.byBone].map(([b,j])=>[j.id,b]));
 const sourceMap=new Map([...sourceBones].map(([id,b])=>[id,b.getWorldPosition(new T.Vector3())]));
 const name=b=>b.userData.name||b.name;
 const targetMap=new Map(rig.pivots.map(p=>[name(p.bone),(p.morphed||p.world).clone()]));
 const source=id=>sourceMap.get(id),target=id=>targetMap.get(id);
 const from=legs(target),to=legs(source),fh=mid(from,'hip'),th=mid(to,'hip'),fa=mid(from,'ankle'),ta=mid(to,'ankle');
 const neutralMap=new Map(rig.pivots.map(p=>[name(p.bone),p.world.clone()]));
 const neutral=legs(id=>neutralMap.get(id));
 const scale=(th.y-ta.y)/(mid(neutral,'hip').y-mid(neutral,'ankle').y);
 if(!(scale>0&&Number.isFinite(scale)))throw Error('Use a neutral standing source model.');
 const transforms=new Map(),matrix=new T.Matrix3(),vec=new T.Vector3();
 function segment(a,b,c,d,transverse=scale){
  if(!a||!b||!c||!d)return null;
  const u=b.clone().sub(a),v=d.clone().sub(c),length=u.length(),dest=v.length();
  if(length<1e-6||dest<1e-6)return null;
  u.divideScalar(length);v.divideScalar(dest);
  // Stretch along the segment only, then rotate its direction. Transverse
  // body dimensions remain editable through the MakeHuman morph sliders.
  const k=dest/length-transverse,x=u.x,y=u.y,z=u.z;
  const stretch=new T.Matrix3().set(transverse+k*x*x,k*x*y,k*x*z,k*y*x,transverse+k*y*y,k*y*z,k*z*x,k*z*y,transverse+k*z*z);
  const rotation=new T.Matrix3().setFromMatrix4(new T.Matrix4().makeRotationFromQuaternion(new T.Quaternion().setFromUnitVectors(u,v)));
  const linear=rotation.multiply(stretch),translation=c.clone().sub(a.clone().applyMatrix3(linear));
  return {linear,translation};
 }
 const chain=(a,b,c=a,d=b)=>segment(target(a),target(b),source(c),source(d));
 // Biped's head pivot is at a different point in the neck/skull than
 // HM08's. Align the neck height and preserve head length instead of
 // shortening the neck by several centimeters to match that pivot.
 const headAnchor=source('head').clone();
 headAnchor.y=source('neck01').y+(target('head').y-target('neck01').y)*scale;
 const torsoFrom=[fh,target('spine01'),target('neck01'),target('head')],torsoTo=[th,source('spine01'),source('neck01'),headAnchor];
 const fy=torsoFrom.map(p=>p.y),ty=torsoTo.map(p=>p.y);
 if(fy.some((y,i)=>i&&y<=fy[i-1])||ty.some((y,i)=>i&&y<=ty[i-1]))throw Error('Use a neutral standing source model and plausible body dimensions.');
 const hipScale=to.L.hip.distanceTo(to.R.hip)/from.L.hip.distanceTo(from.R.hip);
 const shoulderScale=source('upperarm01.L').distanceTo(source('upperarm01.R'))/target('upperarm01.L').distanceTo(target('upperarm01.R'));
 const registration=correctTorso?(refit?torsoRegistration(model,rig,sourceMap,targetMap,scale,sourceBones,true,bodyMeshes):
  sanitizeRegistration(fitSamples,scale)||torsoRegistration(model,rig,sourceMap,neutralMap,scale,sourceBones,false,bodyMeshes)):[],torsoSpan=source('neck01').y-th.y;
 function torso(p){
  let k=0;while(k<fy.length-2&&p.y>fy[k+1])k++;
  const df=fy[k+1]-fy[k],dt=ty[k+1]-ty[k],t=(p.y-fy[k])/df;
  const a=torsoFrom[k],b=torsoFrom[k+1],c=torsoTo[k],d=torsoTo[k+1];
  const w=T.MathUtils.smoothstep(p.y,fy[0],fy[1]),sx=lerp(hipScale,shoulderScale,w);
  const dw=p.y>fy[0]&&p.y<fy[1]?6*wDerivative(p.y,fy[0],fy[1]):0;
  const cx=lerp(a.x,b.x,t),cz=lerp(a.z,b.z,t);
  const point=new T.Vector3(lerp(c.x,d.x,t)+(p.x-cx)*sx,lerp(c.y,d.y,t),lerp(c.z,d.z,t)+(p.z-cz)*scale);
  const correction=registrationAt(registration,(point.y-th.y)/torsoSpan,torsoSpan);
  point.z+=correction.delta;
  const linear=new T.Matrix3().set(sx,(d.x-c.x-sx*(b.x-a.x))/df+(p.x-cx)*(shoulderScale-hipScale)*dw,0,
   0,dt/df,0,0,(d.z-c.z-scale*(b.z-a.z))/df+correction.slope*dt/df,scale);
  return {point,linear};
 }
 function wDerivative(y,a,b){const t=(y-a)/(b-a);return t*(1-t)/(b-a);}
 const assign=(ids,transform)=>{if(transform)for(const id of ids)transforms.set(id,transform);};
 // Head translation uses its own source landmark; preserve head dimensions
 // and forward direction rather than stretching the face with the neck.
 const headLinear=new T.Matrix3().set(scale,0,0,0,scale,0,0,0,scale);
 const head={linear:headLinear,translation:headAnchor.clone().sub(target('head').clone().applyMatrix3(headLinear))};
 for(const side of ['L','R']){
  const id=stem=>stem+'.'+side;
  const thigh=chain(id('upperleg01'),id('lowerleg01')),calf=chain(id('lowerleg01'),id('foot'));
  assign([id('upperleg01'),id('upperleg02')],thigh);
  assign([id('lowerleg01'),id('lowerleg02')],calf);
  const toes=target(id('toe3-1'))||target(id('toe1-1')),toe=source(id('toe'));
  // Toe pivots also differ in height between formats (and shoes change
  // their offset). Match the horizontal foot direction without pitching
  // the sole into the floor.
  const ankle=target(id('foot')),destAnkle=source(id('foot'));
  const flatToe=toes?.clone(),flatDest=toe?.clone();
  if(flatToe&&flatDest){
   flatToe.y=ankle.y;flatDest.y=destAnkle.y;
   const length=flatToe.distanceTo(ankle);
   const dir=flatDest.clone().sub(destAnkle),len=dir.length();
   if(len>1e-6)flatDest.copy(destAnkle).addScaledVector(dir,clamp(len,length*scale*.85,length*scale*1.15)/len);
  }
  const feet=segment(ankle,flatToe,destAnkle,flatDest);
  const foot=feet||{linear:headLinear,translation:destAnkle.clone().sub(ankle.clone().applyMatrix3(headLinear))};
  assign([id('foot'),...rig.pivots.map(p=>name(p.bone)).filter(n=>n.startsWith('toe')&&n.endsWith('.'+side))],foot);
  const upper=chain(id('upperarm01'),id('lowerarm01')),lower=chain(id('lowerarm01'),id('wrist'));
  const shoulder=chain(id('clavicle'),id('upperarm01'));
  assign([id('clavicle')],shoulder||upper);
  assign([id('shoulder01'),id('upperarm01'),id('upperarm02')],upper);
  assign([id('lowerarm01'),id('lowerarm02')],lower);
  const hand=chain(id('wrist'),id('finger3-1'))||lower;
  assign([id('wrist'),...Array.from({length:4},(_,i)=>id('metacarpal'+(i+1)))],hand);
  for(let f=1;f<=5;f++){
   const a=id('finger'+f+'-1'),b=id('finger'+f+'-2'),c=id('finger'+f+'-3');
   assign([a],chain(a,b)||hand);
   assign([b,c],chain(b,c)||hand);
  }
 }
 // Facial and jaw bones inherit the head transform; the spine, pelvis and
 // breast helpers use the shared torso mapping rather than unrelated limbs.
 const headBone=rig.pivots.find(p=>name(p.bone)==='head')?.bone;
 for(const p of rig.pivots){
  let b=p.bone;while(b&&b!==headBone)b=b.parent;
  if(b===headBone)transforms.set(name(p.bone),head);
 }
 const corrections=new Map(),referencePositions=new Map(),cleanPose=sanitizeReferencePose(pose);
 for(const [id,,parent] of referenceJoints){
  let pivot;
  if(id==='head')pivot=headAnchor.clone();
  else if(id==='spine05')pivot=torso(fh).point;
  else if(['spine03','spine01','neck01'].includes(id))pivot=torso(target(id)).point;
  else pivot=source(id).clone();
  const parentMatrix=parent?corrections.get(parent).matrix:new T.Matrix4();
  const angles=cleanPose[id]||[0,0,0];
  const rotation=new T.Matrix4().makeRotationFromEuler(new T.Euler(...angles.map(T.MathUtils.degToRad),'XYZ'));
  const local=new T.Matrix4().makeTranslation(pivot.x,pivot.y,pivot.z).multiply(rotation).multiply(new T.Matrix4().makeTranslation(-pivot.x,-pivot.y,-pivot.z));
  const matrix=parentMatrix.clone().multiply(local),linear=new T.Matrix3().setFromMatrix4(matrix);
  corrections.set(id,{matrix,linear});
  referencePositions.set(id,pivot.clone().applyMatrix4(parentMatrix));
 }
 // Joint translations are absolute offsets in the aligned model axes,
 // applied after hierarchical rotations. Unlike a joint rotation, moving
 // the knee does not drag the ankle: remap both adjacent segments to their
 // edited endpoints, retaining transverse dimensions.
 const offsets=sanitizeReferenceOffsets(jointOffsets),offsetTransforms=new Map();
 if(Object.keys(offsets).length){
  const original=new Map(referencePositions);
  for(const [id,p] of original)referencePositions.set(id,p.clone().add(new T.Vector3(...(offsets[id]||[0,0,0])).multiplyScalar(.001*scale)));
  const next=new Map([['spine05','spine03'],['spine03','spine01'],['spine01','neck01'],['neck01','head']]);
  for(const side of ['L','R'])for(const [a,b] of [['upperleg01','lowerleg01'],['lowerleg01','foot'],['clavicle','upperarm01'],['upperarm01','lowerarm01'],['lowerarm01','wrist']])next.set(a+'.'+side,b+'.'+side);
  for(const [id,a] of original){
   const end=next.get(id),b=original.get(end),c=referencePositions.get(id),d=referencePositions.get(end);
   if(a.equals(c)&&(!b||b.equals(d)))continue;
   const affine=b?segment(a,b,c,d,1):null;
   offsetTransforms.set(id,affine||{linear:new T.Matrix3(),translation:c.clone().sub(a)});
  }
 }
 // Map HM08 helper/face/finger bones to their correction joint; use the
 // anatomical hierarchy for spine, neck and pelvis weights.
 const owners=new Map();
 for(const p of rig.pivots){
  const n=name(p.bone),side=n.endsWith('.L')?'.L':n.endsWith('.R')?'.R':'';
  let id;
  if(transforms.get(n)===head)id='head';
  else if(/^toe|^foot/.test(n))id='foot'+side;
  else if(/^upperleg/.test(n))id='upperleg01'+side;
  else if(/^lowerleg/.test(n))id='lowerleg01'+side;
  else if(/^clavicle/.test(n))id='clavicle'+side;
  else if(/^(shoulder|upperarm)/.test(n))id='upperarm01'+side;
  else if(/^lowerarm/.test(n))id='lowerarm01'+side;
  else if(/^(wrist|finger|metacarpal)/.test(n))id='wrist'+side;
  else if(/^neck/.test(n))id='neck01';
  else if(/^(spine01|spine02|breast)/.test(n))id='spine01';
  else if(/^(spine03|spine04)/.test(n))id='spine03';
  else id='spine05';
  owners.set(n,corrections.has(id)?id:'spine05');
 }
 const hasPose=Object.keys(cleanPose).length>0;
 const skinIndex=rig.mesh.geometry.attributes.skinIndex,skinWeight=rig.mesh.geometry.attributes.skinWeight,bones=rig.mesh.skeleton.bones;
 const positions=[],linears=[],lower=[],sideWeights=[];
 // Reuse the same skin transform for welded UV copies. A shared vertex must
 // not split simply because the material atlas duplicates its index.
 const cache=new Map();
 for(let i=0;i<rig.indices.length;i++){
  const id=rig.indices[i];
  let result=cache.get(id);
  if(!result){
   const p=new T.Vector3().fromArray(rig.points,id*3),body=torso(p),point=new T.Vector3(),linear=new T.Matrix3().multiplyScalar(0);
   let total=0,legWeight=0,armWeight=0,sideWeight=[0,0];
   for(let k=0;k<4;k++){
    const w=skinWeight.getComponent(i,k);if(w<=0)continue;
    const n=name(bones[skinIndex.getComponent(i,k)]),tr=transforms.get(n);
    if(/^(upperleg|lowerleg|foot|toe)/.test(n)){legWeight+=w;if(n.endsWith('.L'))sideWeight[0]+=w;else if(n.endsWith('.R'))sideWeight[1]+=w;}
    if(/^(upperarm|lowerarm|wrist|finger|metacarpal|clavicle|shoulder)/.test(n))armWeight+=w;
    if(tr){vec.copy(p).applyMatrix3(tr.linear).add(tr.translation);matrix.copy(tr.linear);}
    else{vec.copy(body.point);matrix.copy(body.linear);}
    const owner=owners.get(n)||'spine05';
    if(hasPose){const correction=corrections.get(owner);vec.applyMatrix4(correction.matrix);matrix.premultiply(correction.linear);}
    const shift=offsetTransforms.get(owner);
    if(shift){vec.applyMatrix3(shift.linear).add(shift.translation);matrix.premultiply(shift.linear);}
    point.addScaledVector(vec,w);
    for(let n=0;n<9;n++)linear.elements[n]+=matrix.elements[n]*w;
    total+=w;
   }
   if(total<1e-8){point.copy(body.point);linear.copy(body.linear);if(hasPose){const c=corrections.get('spine05');point.applyMatrix4(c.matrix);linear.premultiply(c.linear);}const shift=offsetTransforms.get('spine05');if(shift){point.applyMatrix3(shift.linear).add(shift.translation);linear.premultiply(shift.linear);}}
   else{point.multiplyScalar(1/total);linear.multiplyScalar(1/total);}
   result={point,linear,sideWeight:sideWeight.map(w=>w/Math.max(total,1e-8)),lower:armWeight<.25&&(legWeight>.25||Math.abs(rig.base[3*id])<.32&&rig.base[3*id+1]<.25)};
   cache.set(id,result);
  }
  positions.push(result.point);linears.push(result.linear);lower.push(result.lower);sideWeights.push(result.sideWeight);
 }
 // Calibrate against the already morphed AND manually posed reference,
 // before applying any prior profile correction. Refit is not cumulative.
 const refLegs=legs(id=>referencePositions.get(id));
 const legRegistrationSamples=refitLegs?legRegistration(legSource,rig,positions,refLegs,to,scale):sanitizeLegSamples(legSamples);
 const profile=sanitizeLegProfile(legProfile);
 const active=legSides.some(side=>legSegments.some(part=>correctLegs&&legRegistrationSamples[side][part].length||profile[side][part].offset||profile[side][part].depth!==100));
 if(active){
  // Each welded vertex shares an object across UV copies; deform it once.
  const done=new Set(),jacobian=new T.Matrix3();
  for(let i=0;i<positions.length;i++){
   const p=positions[i];if(done.has(p))continue;done.add(p);
   let delta=0,dy=0,dz=0;
   legSides.forEach((side,j)=>{
    const weight=sideWeights[i][j];if(weight<1e-6)return;
    for(const part of legSegments){
     const [a,b]=segmentEnds(refLegs[side],part);
     const c=legProfileAt(correctLegs?legRegistrationSamples[side][part]:[],profile[side][part],a,b,p.y,p.z,scale);
     delta+=weight*c.delta;dy+=weight*c.dy;dz+=weight*c.dz;
    }
   });
   p.z+=delta;
   jacobian.set(1,0,0,0,1,0,0,dy,Math.max(.2,1+dz));
   linears[i].premultiply(jacobian);
  }
 }
 function offset(indices,weights,delta,inverse=false){
  const linear=new T.Matrix3().multiplyScalar(0);
  indices.forEach((i,j)=>{for(let k=0;k<9;k++)linear.elements[k]+=linears[i].elements[k]*weights[j];});
  if(Math.abs(linear.determinant())<1e-8)return delta.clone().multiplyScalar(inverse?1/scale:scale);
  if(inverse)linear.invert();
  return delta.clone().applyMatrix3(linear);
 }
 return {positions,linears,scale,offset,sourceHip:th,sourceAnkle:ta,lower,transforms,torso,headAnchor,registration,referencePositions,legRegistration:legRegistrationSamples};
}

// Y-binned surface index. Exact nearest triangle, expanding beyond the
// current best distance when needed (no nearest-vertex approximation).
function surfaceIndex(positions,triangles,cell=.04){
 const bins=new Map(),all=[];
 for(const ids of triangles){
  const tri=new T.Triangle(...ids.map(i=>positions[i]));
  if(tri.getArea()<1e-12)continue;
  const lo=Math.floor(Math.min(tri.a.y,tri.b.y,tri.c.y)/cell),hi=Math.floor(Math.max(tri.a.y,tri.b.y,tri.c.y)/cell);
  const face={tri,ids,normal:tri.getNormal(new T.Vector3())};all.push(face);
  for(let y=lo;y<=hi;y++){if(!bins.has(y))bins.set(y,[]);bins.get(y).push(face);}
 }
 return p=>{
  const nearest=new T.Vector3(),candidate=new T.Vector3(),visited=new Set();let distance=Infinity,best;
  const check=face=>{
   if(visited.has(face))return;visited.add(face);
   face.tri.closestPointToPoint(p,candidate);
   const d=p.distanceToSquared(candidate);if(d<distance){distance=d;nearest.copy(candidate);best=face;}
  };
  const mid=Math.floor(p.y/cell);
  for(let radius=0;radius<=5;radius++){
   for(const k of radius?[mid-radius,mid+radius]:[mid])for(const f of bins.get(k)||[])check(f);
   const limit=Math.min(p.y-(mid-radius)*cell,(mid+radius+1)*cell-p.y);
   if(best&&distance<=limit*limit)break;
   if(radius===5)for(const f of all)check(f);
  }
  if(!best)throw Error('No usable surface triangles.');
  return {face:best,point:nearest,distance:Math.sqrt(distance),signed:p.clone().sub(nearest).dot(best.normal)};
 };
}
function rigFaces(rig){
 const idx=rig.restIndex||rig.mesh.geometry.index;
 return Array.from({length:idx.count/3},(_,i)=>[idx.getX(i*3),idx.getX(i*3+1),idx.getX(i*3+2)]);
}
export function referenceClearance(extracted,alignment,minimum=2){
 const nearest=surfaceIndex(extracted.vertices,extracted.triangles),gap=minimum*.001*alignment.scale;
 // Positive signed distance is outside the source garment. Test only the
 // cut region and avoid falsely marking the open rim or feet.
 return alignment.positions.map((p,i)=>{
  if(!alignment.lower[i]||p.y<extracted.bottom+.012*alignment.scale||p.y>extracted.top-.012*alignment.scale)return false;
  return nearest(p).signed> -gap;
 });
}
export function cutSegments(extracted){
 const out=[],edges=new Set(),eps=extracted.span*1e-5;
 for(const f of extracted.triangles)for(let j=0;j<3;j++){
  const a=f[j],b=f[(j+1)%3],p=extracted.vertices[a],q=extracted.vertices[b],k=Math.min(a,b)+':'+Math.max(a,b);
  if(edges.has(k))continue;
  if([extracted.top,extracted.bottom].some(y=>Math.abs(p.y-y)<eps&&Math.abs(q.y-y)<eps)){
   out.push(...p.toArray(),...q.toArray());edges.add(k);
  }
 }
 return out;
}

// Preserve the sculpted outer surface, measuring its offsets from the
// user's proxy rather than from an arbitrarily shaped neutral mannequin.
// The ordinary HM08 garment mapping remains portable to other bodies.
export function fitReferenceTrousers(extracted,rig,alignment,{minimum=2}={}){
 if(!Number.isFinite(minimum)||minimum<0||minimum>30)throw Error('Minimum layer must be between 0 and 30 mm.');
 const nearest=surfaceIndex(alignment.positions,rigFaces(rig).filter(f=>f.every(i=>alignment.lower[i]))),pos=[],maps=[],anchors=[];
 let corrected=0;
 const clearance=minimum*.001*alignment.scale;
 for(const raw of extracted.vertices){
  const query=nearest(raw),{face,point,signed}=query;
  const p=raw.clone();
  if(signed<clearance){p.addScaledVector(face.normal,clearance-signed);corrected++;}
  const weights=face.tri.getBarycoord(point,new T.Vector3()).toArray();
  const ids=face.ids.map(i=>rig.indices[i]);
  const base=new T.Vector3(),temp=new T.Vector3();
  ids.forEach((id,i)=>{
   base.addScaledVector(temp.fromArray(rig.base,id*3),weights[i]);
  });
  // Compute the offset relative to the manually shaped reference body,
  // then add it to neutral HM08 so existing morph/skin transfer works.
  const offset=alignment.offset(face.ids,weights,p.clone().sub(point),true);
  pos.push(base.clone().add(offset));anchors.push({ids,weights,base,margin:Math.max(0,signed-clearance)/alignment.scale});
 }
 // Recover optional texture relief in the final anatomical coordinates.
 if(extracted.heights){
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos.flatMap(p=>p.toArray()),3));
  g.setIndex(extracted.triangles.flat());g.computeVertexNormals();
  const n=new T.Vector3();
  pos.forEach((p,i)=>{
   const raw=extracted.vertices[i],edge=T.MathUtils.smoothstep(Math.min(raw.y-extracted.bottom,extracted.top-raw.y)/alignment.scale,0,.016);
   const h=clamp(extracted.heights[i]/alignment.scale*3,-Math.min(extracted.relief*.001,anchors[i].margin),extracted.relief*.001)*edge;
   p.addScaledVector(n.fromBufferAttribute(g.attributes.normal,i),h);
  });g.dispose();
 }
 const fmt=x=>Number(x.toFixed(7));
 pos.forEach((p,i)=>{const a=anchors[i];maps.push([...a.ids,...a.weights,...p.clone().sub(a.base).multiplyScalar(10).toArray()]);});
 const mapping=['basemesh hm08','verts',...maps.map(m=>m.map(fmt).join(' '))].join('\n');
 const obj=[...pos.map(p=>'v '+p.toArray().map(x=>fmt(x*10)).join(' ')),...extracted.triangles.map(f=>'f '+f.map(i=>i+1).join(' '))].join('\n');
 // Determine mask bounds from the neutral anchor locations of the cut
 // rims, not from source world Y or the morphed proxy's coordinates.
 const rim=(y)=>anchors.filter((a,i)=>Math.abs(extracted.vertices[i].y-y)<extracted.span*1e-5).map(a=>a.base.y);
 const top=rim(extracted.top),bottom=rim(extracted.bottom);
 const minY=Math.max(-.82,Math.max(...bottom)+.035),maxY=Math.min(.2,Math.min(...top)-.018);
 return {source:{mapping,obj,extracted:'biped-reference-v1',preserveDetail:true,color:0x555b60,
  referenceShape:{values:rig.values.slice(),details:{...rig.detailValues}},...(minY<maxY?{bodyMask:{minY,maxY},hideBody:true}:{})},corrected};
}

// Clip triangles rather than selecting their centroids: this retains the
// exact upper/hem cross sections, including edges crossing the cut planes.
function clip(poly,axis,value,sign){
 const out=[];
 for(let i=0;i<poly.length;i++){
  const a=poly[i],b=poly[(i+1)%poly.length],da=sign*(a.p[axis]-value),db=sign*(b.p[axis]-value);
  if(da>=0)out.push(a);
  if((da<0&&db>0)||(da>0&&db<0)){const t=da/(da-db);out.push({p:a.p.clone().lerp(b.p,t),uv:a.uv.clone().lerp(b.uv,t)});}
 }
 return out;
}
export function clippedTrousers(model,{waist=97,hem=-4,relief=8,textureCache=new Map()}={}){
 if(!Number.isFinite(waist)||!Number.isFinite(hem)||waist<75||waist>120||hem< -10||hem>30)throw Error('Invalid trouser cut limits.');
 model.updateMatrixWorld(true);
 const adapter=detectRigAdapter(model);
 if(!adapter)throw Error('The source GLB needs a supported Biped or Genesis 9-style humanoid skeleton.');
 const bones=new Map([...adapter.byBone].map(([b,j])=>[j.id,b]));
 const l=legs(id=>bones.get(id).getWorldPosition(new T.Vector3()));
 const hip=mid(l,'hip'),knee=mid(l,'knee'),ankle=mid(l,'ankle'),span=hip.y-ankle.y;
 if(!(span>0&&ankle.y<knee.y&&knee.y<hip.y))throw Error('Use a neutral standing humanoid source model.');
 const top=ankle.y+span*waist/100,bottom=ankle.y+span*hem/100;
 // Reject hands or other distant geometry: use a lateral crop around the
 // source legs. In the neutral pose the trouser surface is near the hips.
 const center=hip.x,width=Math.max(Math.abs(l.L.hip.x-center),Math.abs(l.R.hip.x-center),Math.abs(l.L.ankle.x-center),Math.abs(l.R.ankle.x-center))+span*.17;
 // Weld positional seams at a model-relative tolerance.
 if(!Number.isFinite(relief)||relief<0||relief>20)throw Error('Relief must be between 0 and 20 mm.');
 const materials=[],maps=[],faceUV=[],faceMaterials=[];
 const points=[],faces=[],ids=new Map(),seen=new Set(),tol=span*1e-5;
 const vertex=p=>{
  const key=p.toArray().map(v=>Math.round(v/tol)).join(',');
  if(!ids.has(key)){ids.set(key,points.length);points.push(p.clone());}
  return ids.get(key);
 };
 model.traverse(mesh=>{
  if(!mesh.isSkinnedMesh||!mesh.geometry.attributes.position)return;
  // Only the same source skeleton (not an independent attached asset).
  if(!mesh.skeleton.bones.includes(bones.get('upperleg01.L')))return;
  const g=mesh.geometry,n=g.attributes.position.count,raw=Array.from({length:n},(_,i)=>mesh.getVertexPosition(i,new T.Vector3()).applyMatrix4(mesh.matrixWorld));
  const index=g.index?.array||Array.from({length:n},(_,i)=>i);
  const si=g.attributes.skinIndex,sw=g.attributes.skinWeight,legBones=new Set([...bones].filter(([id])=>/^(spine05|spine03|upperleg01\.|lowerleg01\.|foot\.|toe\.)/.test(id)).map(([,b])=>b));
  const influence=i=>{
   if(!si||!sw)return 0;let weight=0;
   for(let j=0;j<4;j++)if(legBones.has(mesh.skeleton.bones[si.getComponent(i,j)]))weight+=sw.getComponent(i,j);
   return weight;
  };
  for(let i=0;i<index.length;i+=3){
   const tri=[index[i],index[i+1],index[i+2]];
   if(!tri.some(v=>influence(v)>.2))continue;
   const material=Array.isArray(mesh.material)?mesh.material[g.groups.find(group=>i>=group.start&&i<group.start+group.count)?.materialIndex??0]:mesh.material;
   let mat=materials.indexOf(material);
   if(mat<0){mat=materials.length;materials.push(material);maps.push(relief&&g.attributes.uv&&material?.normalMap?.image?.width>1?normalTexture(material,textureCache):null);}
   let p=tri.map(v=>({p:raw[v],uv:g.attributes.uv?new T.Vector2().fromBufferAttribute(g.attributes.uv,v):new T.Vector2()}));
   p=clip(clip(clip(clip(p,'y',bottom,1),'y',top,-1),'x',center-width,1),'x',center+width,-1);
   for(let k=2;k<p.length;k++){
    if(new T.Triangle(p[0].p,p[k-1].p,p[k].p).getArea()<tol*tol)continue;
    const f=[vertex(p[0].p),vertex(p[k-1].p),vertex(p[k].p)],key=f.slice().sort((a,b)=>a-b).join(',');
    if(new Set(f).size===3&&!seen.has(key)){seen.add(key);faces.push(f);faceUV.push([p[0],p[k-1],p[k]].flatMap(v=>v.uv.toArray()));faceMaterials.push(mat);}
   }
  }
 });
 if(faces.length<40)throw Error('No substantial trouser geometry was found between the cut planes.');
 // Keep the largest connected surface. This rejects small unrelated
 // fragments and preserves connected pockets/folds from the clothed body.
 const parent=points.map((_,i)=>i);
 function find(i){while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;}
 for(const [a,b,c] of faces){parent[find(b)]=find(a);parent[find(c)]=find(a);}
 const counts=new Map();
 for(const f of faces){const root=find(f[0]);counts.set(root,(counts.get(root)||0)+1);}
 const main=[...counts].sort((a,b)=>b[1]-a[1])[0][0],kept=faces.map((f,i)=>({f,i})).filter(({f})=>find(f[0])===main);
 const remap=new Map(),vertices=[],uv=[],groups=[];
 let triangles=kept.map(({f,i})=>{
  const mat=faceMaterials[i],last=groups.at(-1);
  if(last&&last.materialIndex===mat)last.count+=3;else groups.push({start:uv.length/2,count:3,materialIndex:mat});
  uv.push(...faceUV[i]);
  return f.map(j=>{if(!remap.has(j)){remap.set(j,vertices.length);vertices.push(points[j]);}return remap.get(j);});
 });
 // Linear, conforming refinement retains the native sculpt and UV seams.
 // Sample the texture on additional vertices without smoothing away pockets.
 let data={positions:Float32Array.from(vertices.flatMap(p=>p.toArray())),triangles:Uint32Array.from(triangles.flat()),uv:Float32Array.from(uv),groups};
 const hasRelief=maps.some(Boolean);
 if(triangles.length<5000){
  // A dummy map and negative threshold mark every edge (even without UVs).
  const uniform=maps.map(()=>({tex:new T.Texture(),w:1,h:1}));
  data=refineReliefUV(data,uniform,triangles.length*4,-1);
 }
 if(hasRelief){
  const budget=Math.max(data.triangles.length/3,Math.min(64000,triangles.length*64));
  for(let pass=0;pass<3;pass++)data=refineReliefUV(data,maps,budget,2);
 }
 const heights=hasRelief?surfaceHeights(data.positions,data.triangles,data.uv,data.groups,maps,3,null):null;
 const refined=Array.from({length:data.positions.length/3},(_,i)=>new T.Vector3().fromArray(data.positions,i*3));
 triangles=Array.from({length:data.triangles.length/3},(_,i)=>Array.from(data.triangles.subarray(i*3,i*3+3)));
 if(triangles.length<40)throw Error('The extracted garment is too small.');
 return {vertices:refined,triangles,legs:l,top,bottom,span,hip,knee,ankle,heights,relief,hasRelief};
}

// Low-pass the air gap in physical space, not the mesh itself. Area weighting
// keeps this correction stable when UV relief adds many small triangles.
// Subtracting only the broad excess preserves local raised pockets and creases.
function seatGapField(pos,triangles,anchors,lo,hi){
 const radius=.075,cell=radius,sigma=.036,weights=new Float64Array(pos.length);
 for(const [a,b,c] of triangles){
  const area=new T.Triangle(pos[a],pos[b],pos[c]).getArea()/3;
  weights[a]+=area;weights[b]+=area;weights[c]+=area;
 }
 const bins=new Map(),coord=p=>p.toArray().map(x=>Math.floor(x/cell)),key=(x,y,z)=>x+','+y+','+z;
 const gaps=pos.map((p,i)=>Math.max(0,p.distanceTo(anchors[i].point)));
 for(let i=0;i<pos.length;i++){
  if(pos[i].y<lo-radius||pos[i].y>hi+radius)continue;
  const k=key(...coord(pos[i]));if(!bins.has(k))bins.set(k,[]);bins.get(k).push(i);
 }
 return pos.map((p,i)=>{
  if(p.y<lo||p.y>hi)return gaps[i];
  const [x,y,z]=coord(p);let total=0,sum=0;
  for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(let dz=-1;dz<=1;dz++){
   for(const j of bins.get(key(x+dx,y+dy,z+dz))||[]){
    const d=p.distanceToSquared(pos[j]);if(d>radius*radius)continue;
    const w=weights[j]*Math.exp(-d/(2*sigma*sigma));sum+=w*gaps[j];total+=w;
   }
  }
  return total?sum/total:gaps[i];
 });
}

// Match the source knee and crotch heights, not just total body height.
// Separate stance correction for each leg is blended out above the crotch,
// so the connected pelvis does not split down the middle.
export function fitTrousers(extracted,rig,{waistAllowance=5,seatAllowance=10}={}){
 if(!Number.isFinite(waistAllowance)||waistAllowance<2||waistAllowance>40)throw Error('Waist allowance must be between 2 and 40 mm.');
 if(!Number.isFinite(seatAllowance)||seatAllowance<4||seatAllowance>60)throw Error('Seat allowance must be between 4 and 60 mm.');
 const {vertices,triangles,legs:from,top,bottom,span,hip,knee}=extracted;
 const pivot=id=>{
  const p=rig.pivots.find(p=>(p.bone.userData.name||p.bone.name)===id);
  if(!p)throw Error('Missing MakeHuman fitting landmark '+id);return p.world.clone();
 };
 const to=legs(pivot),th=mid(to,'hip'),tk=mid(to,'knee'),ta=mid(to,'ankle'),scaleY=(th.y-ta.y)/span;
 // Keep hems just above the foot and the waist slightly above the hip.
 // Preserve source cut adjustments rather than stretching every crop to the same height.
 const waistY=th.y+.065+(top-hip.y+.03*span)*scaleY;
 const hemY=ta.y+.035+(bottom-extracted.ankle.y+.04*span)*scaleY;
 const crotch=hip.y-.16*span,targetCrotch=th.y-.13;
 const sourceY=[bottom,knee.y,crotch,top],targetY=[hemY,tk.y,targetCrotch,waistY];
 if(sourceY.some((x,i)=>i&&x<=sourceY[i-1])||targetY.some((x,i)=>i&&x<=targetY[i-1]))throw Error('Choose a waist above the crotch and a hem below the knee.');
 // Use immutable neutral body triangles even while the displayed figure
 // has been morphed, posed, or had body faces masked.
 const idx=rig.restIndex||rig.headMask?.index||rig.mesh.geometry.index;
 const base=rig.original,ids=rig.indices,body=[];
 for(let i=0;i<idx.count;i+=3){
  const f=[idx.getX(i),idx.getX(i+1),idx.getX(i+2)];
  if(f.some(v=>3*v+2>=base.length))continue;
  const ps=f.map(v=>new T.Vector3().fromArray(base,v*3));
  const min=Math.min(...ps.map(p=>p.y)),max=Math.max(...ps.map(p=>p.y));
  if(max<hemY-.08||min>waistY+.08||ps.some(p=>Math.abs(p.x)>.34))continue;
  const tri=new T.Triangle(...ps);
  if(tri.getArea()<1e-12)continue;
  body.push({tri,ids:f.map(i=>ids[i]),min,max,normal:tri.getNormal(new T.Vector3())});
 }
 if(!body.length)throw Error('No matching MakeHuman body surface.');
 const pos=[],maps=[],anchors=[],nearest=new T.Vector3(),q=new T.Vector3(),bary=new T.Vector3(),delta=new T.Vector3();
 const ray=new T.Ray(),hit=new T.Vector3();
 for(const p of vertices){
  const side=p.x>=hip.x?'L':'R',y=piecewise(p.y,sourceY,targetY),a=section(from[side],p.y),b=section(to[side],y);
  const split=1-T.MathUtils.smoothstep(p.y,crotch-.12*span,crotch+.035*span);
  const pelvisX=th.x+(p.x-hip.x)*scaleY;
  const pelvisZ=th.z+(p.z-hip.z)*scaleY;
  const fitted=new T.Vector3(lerp(pelvisX,b.x+(p.x-a.x)*scaleY,split),y,lerp(pelvisZ,b.z+(p.z-a.z)*scaleY,split));
  // Make the fit surround the actual neutral body cross-section. The
  // radial adjustment moves only those parts that intersect the skin;
  // existing outward folds and pockets keep their excess volume.
  if(y>targetCrotch+.035||y<targetCrotch-.035){
   const center=y>targetCrotch+.035?new T.Vector3(th.x,y,th.z):new T.Vector3(b.x,y,b.z);
   const radial=fitted.clone().sub(center),radius=radial.length();
   if(radius>1e-6){
    ray.set(center,radial.divideScalar(radius));let exit=Infinity;
    for(const face of body){
     if(y<face.min||y>face.max||face.normal.dot(ray.direction)<1e-6)continue;
     if(ray.intersectTriangle(face.tri.a,face.tri.b,face.tri.c,false,hit))exit=Math.min(exit,hit.distanceTo(center));
    }
    const waistBlend=T.MathUtils.smoothstep(y,waistY-.135,waistY-.012);
    const gap=y>targetCrotch+.035?lerp(.012,waistAllowance*.001,waistBlend):.009;
    if(exit<.24){
     // Pull the opening inward as well as outward. Fade this correction
     // down the upper hip so the original cargo pocket shape is retained.
     const r=lerp(Math.max(radius,exit+gap),exit+gap,waistBlend);
     fitted.copy(center).addScaledVector(ray.direction,r);
    }
   }
  }
  let best=null,dist=Infinity;
  for(const face of body){
   if(y<face.min-.14||y>face.max+.14)continue;
   face.tri.closestPointToPoint(fitted,q);
   const d=q.distanceToSquared(fitted);
   if(d<dist){dist=d;best=face;nearest.copy(q);}
  }
  if(!best)throw Error('A garment vertex could not be fitted to the body.');
  // Correct penetration while retaining positive offsets, particularly the
  // sculpted pocket and fold volumes. Morph/skin weights borrow the closest
  // neutral skin triangle, not unrelated bones or source joint indices.
  const signed=delta.subVectors(fitted,nearest).dot(best.normal);
  if(signed<.003)fitted.addScaledVector(best.normal,.003-signed);
  best.tri.getBarycoord(nearest,bary);
  anchors.push({ids:best.ids,bary:bary.toArray(),point:nearest.clone(),normal:best.normal});
  pos.push(fitted);
 }
 // Fit the seat separately from the waistband. The source is a clothed
 // human surface, so its broad hip anatomy must not become extra fabric on
 // the new figure. Keep the small-scale variation around the local fit.
 // Fade into the original trouser shape below the seat, and leave the
 // precisely fitted waistband alone.
 const lo=targetCrotch-.12,hi=waistY;
 const baseline=seatGapField(pos,triangles,anchors,lo,hi);
 for(let i=0;i<pos.length;i++){
  const p=pos[i],a=anchors[i];
  const blend=T.MathUtils.smoothstep(p.y,lo,targetCrotch+.035)*(1-T.MathUtils.smoothstep(p.y,hi-.045,hi-.012));
  if(!blend)continue;
  delta.subVectors(p,a.point);
  const gap=delta.length(),signed=delta.dot(a.normal);
  if(signed<=.003||gap<1e-8)continue;
  const correction=Math.min(Math.max(0,baseline[i]-seatAllowance*.001)*blend,gap*(1-.003/signed));
  p.addScaledVector(delta,-correction/gap);
 }
 // Apply the recovered texture relief AFTER collision fitting. Otherwise
 // the skin collision step would flatten recessed creases. Fade at the
 // cut edges so the waistband and hems remain clean and snug.
 const {heights,relief}=extracted;
 if(heights){
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(pos.flatMap(p=>p.toArray()),3));g.setIndex(triangles.flat());g.computeVertexNormals();
  const normal=g.attributes.normal,dir=new T.Vector3();
  for(let i=0;i<pos.length;i++){
   const p=pos[i],a=anchors[i];
   const edge=T.MathUtils.smoothstep(Math.min(p.y-hemY,waistY-p.y),0,.016);
   const h=clamp(heights[i]*scaleY*3,-relief*.001,relief*.001)*edge;
   dir.fromBufferAttribute(normal,i);p.addScaledVector(dir,h);
   // Keep the underlying cloth surface clear of skin.
   const signed=delta.subVectors(p,a.point).dot(a.normal);
   if(signed<.001)p.addScaledVector(a.normal,.001-signed);
  }
  g.dispose();
 }
 for(let i=0;i<pos.length;i++){
  const a=anchors[i];delta.subVectors(pos[i],a.point).multiplyScalar(10);
  maps.push([...a.ids,...a.bary,...delta.toArray()]);
 }
 // Existing garment loader creates a matching lining and closes cut edges.
 // OBJ coordinates are kept in the usual MakeHuman decimetre convention.
 const fmt=x=>Number(x.toFixed(7));
 const mapping=['basemesh hm08','verts',...maps.map(m=>m.map(fmt).join(' '))].join('\n');
 const obj=[...pos.map(p=>'v '+p.toArray().map(x=>fmt(x*10)).join(' ')),...triangles.map(f=>'f '+f.map(i=>i+1).join(' '))].join('\n');
 return {mapping,obj,extracted:'biped-trousers-v3',preserveDetail:true,color:0x555b60,
  bodyMask:{minY:hemY+.035,maxY:waistY-.018},hideBody:true};
}
