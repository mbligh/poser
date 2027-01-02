// Fair unwanted short-scale curvature on the welded HM08 surface, not its
// UV seam copies or the face/hand/foot anatomy. All distances are model metres.
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const fade=(x,a,b)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};
function mask(p,i){
 const x=Math.abs(p[3*i]),y=p[3*i+1],z=p[3*i+2];
 // Feather into the upper neck, ankle and wrist; keep the original head,
 // feet, and fingers. Use the canonical elbow-wrist axis rather than a
 // global X cutoff that would accidentally exclude much of the forearm.
 const t=((x-.312936)*.118249+(y-.349319)*(-.104138)+(z-.013201)*.162454)/
  (.118249**2+.104138**2+.162454**2);
 return fade(y,-.70,-.60)*(1-fade(y,.54,.60))*
  (1-fade(x,.29,.34)*fade(t,.77,.98));
}
function faceNormal(p,a,b,c){
 a*=3;b*=3;c*=3;
 const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2],
  u=p[c]-p[a],v=p[c+1]-p[a+1],w=p[c+2]-p[a+2];
 return [y*w-z*v,z*u-x*w,x*v-y*u];
}
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
function unit(a){const n=Math.hypot(...a);return n>1e-15?a.map(v=>v/n):[0,0,0];}
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
function normals(p,faces){
 const n=new Float64Array(p.length);
 for(const [a,b,c] of faces){
  const v=faceNormal(p,a,b,c);
  for(const i of [a,b,c])for(let k=0;k<3;k++)n[3*i+k]+=v[k];
 }
 for(let i=0;i<n.length;i+=3){const l=Math.hypot(n[i],n[i+1],n[i+2]);if(l)for(let k=0;k<3;k++)n[i+k]/=l;}
 return n;
}
// Solve the first row of the inverse normal-equation matrix: it gives the
// intercept of a weighted quadratic tangent-plane fit. Reject singular or
// poorly conditioned stencils instead of amplifying noise.
function intercept(samples){
 const m=Array.from({length:6},(_,i)=>Float64Array.from({length:7},(_,j)=>j===6?(i===0?1:0):0));
 for(const {v,w} of samples)for(let i=0;i<6;i++)for(let j=0;j<6;j++)m[i][j]+=w*v[i]*v[j];
 for(let i=0;i<6;i++){
  let k=i;for(let j=i+1;j<6;j++)if(Math.abs(m[j][i])>Math.abs(m[k][i]))k=j;
  if(Math.abs(m[k][i])<1e-6)return null;
  [m[i],m[k]]=[m[k],m[i]];
  const d=m[i][i];for(let j=i;j<7;j++)m[i][j]/=d;
  for(let k=0;k<6;k++)if(k!==i){const d=m[k][i];for(let j=i;j<7;j++)m[k][j]-=d*m[i][j];}
 }
 const weights=samples.map(({v,w})=>w*v.reduce((s,x,i)=>s+x*m[i][6],0));
 if(weights.reduce((s,w)=>s+Math.abs(w),0)>4)return null;
 return weights;
}
function build(rig){
 const {base,restIndex,restGroups,indices,count}=rig,faces=[],graph=Array.from({length:count},()=>new Set());
 for(const g of restGroups.filter(g=>g.materialIndex!==1))for(let i=g.start;i<g.start+g.count;i+=3){
  const f=[0,1,2].map(k=>indices[restIndex.getX(i+k)]);
  if(new Set(f).size!==3)continue;
  faces.push(f);
  for(let k=0;k<3;k++){graph[f[k]].add(f[(k+1)%3]);graph[f[(k+1)%3]].add(f[k]);}
 }
 const n=normals(base,faces),stencils=[],masks=new Float32Array(count);
 const {skinIndex:si,skinWeight:sw}=rig.mesh.geometry.attributes;
 const protectedBones=rig.mesh.skeleton.bones.map(b=>/^(finger|metacarpal|foot\.|toe)/.test(b.userData.name||b.name));
 for(let i=0;i<count;i++){
  let protectedWeight=0;
  const vertex=rig.skinIndex[i];
  if(vertex!==undefined)for(let k=0;k<4;k++)if(protectedBones[si.getComponent(vertex,k)])protectedWeight+=sw.getComponent(vertex,k);
  const w=masks[i]=mask(base,i)*(1-fade(protectedWeight,.05,.35));if(!w||graph[i].size<3)continue;
  const normal=Array.from(n.subarray(3*i,3*i+3));
  const u=unit(cross(normal,Math.abs(normal[0])<.8?[1,0,0]:[0,1,0])),v=cross(normal,u);
  const delta=j=>[base[3*j]-base[3*i],base[3*j+1]-base[3*i+1],base[3*j+2]-base[3*i+2]];
  const edge=[...graph[i]].map(j=>Math.hypot(...delta(j))).sort((a,b)=>a-b);
  // Two graph rings avoid connecting adjacent but unrelated body surfaces.
  const ring=new Set();for(const j of graph[i]){ring.add(j);for(const k of graph[j])if(k!==i)ring.add(k);}
  const radius=Math.min(.035,Math.max(.009,2.6*edge[Math.floor(edge.length/2)])),samples=[];
  for(const j of ring){
   const d=delta(j),r=Math.hypot(...d)/radius;
   if(r>1.30||dot(normal,n.subarray(3*j,3*j+3))<.2)continue;
   const x=dot(d,u)/radius,y=dot(d,v)/radius;
   samples.push({j,v:[1,x,y,x*x,x*y,y*y],w:Math.exp(-2*r*r)});
  }
  if(samples.length<8)continue;
  const coeff=intercept(samples);if(!coeff)continue;
  stencils.push({i,ids:samples.map(s=>s.j),coeff,cap:Math.min(.0012,.22*edge[0])*w,weight:.72*w});
 }
 return {faces,stencils,masks};
}
// Back off locally at triangles that would flip or substantially collapse.
function safeOffsets(p,faces,d){
 const before=faces.map(f=>faceNormal(p,...f)),out=p.slice();
 for(let pass=0;pass<5;pass++){
  for(let i=0;i<p.length;i++)out[i]=p[i]+d[i];
  const bad=new Set();
  for(let k=0;k<faces.length;k++){
   const n=before[k],m=faceNormal(out,...faces[k]),sq=dot(n,n);
   if(sq>1e-20&&dot(n,m)<.30*sq)for(const i of faces[k])bad.add(i);
  }
  if(!bad.size)return out;
  for(const i of bad)for(let k=0;k<3;k++)d[3*i+k]*=pass===3?0:.4;
 }
 // A pathological combination must not introduce an inverted face.
 return p.slice();
}
// Directional fairing: work in the cylindrical frame of each actual limb,
// after the general quadratic pass. Longitudinal muscle contours and taper
// are kept; remove only short angular wavelengths from closed cross-sections.
const armJoints=[
 [.167713,.524580,.014605],[.312936,.349319,.013201],[.431185,.245181,.175655]
];
const armNames=['upperarm01','lowerarm01','wrist'];
const sampleCount=64,ringCount=37,harmonics=16,firstHarmonic=5;
const angles=Array.from({length:sampleCount},(_,i)=>2*Math.PI*i/sampleCount);
const rays=angles.map(a=>[Math.cos(a),Math.sin(a)]);
const harmonicTable=Array.from({length:harmonics+1},(_,k)=>angles.map(a=>[Math.cos(k*a),Math.sin(k*a)]));
function armFrame(sign,segment,rig=null){
 const ends=[segment,segment+1].map(i=>{
  const pivot=rig?.pivots?.find(p=>(p.bone.userData.name||p.bone.name)===armNames[i]+(sign>0?'.L':'.R'));
  return pivot?.morphed?.toArray()||armJoints[i].map((v,k)=>k===0?v*sign:v);
 });
 const a=ends[0],delta=ends[1].map((v,k)=>v-a[k]),length=Math.hypot(...delta),axis=unit(delta);
 // The mirrored X/Y vector is perpendicular to the projected bone axis.
 const u=unit([-axis[1]*sign,axis[0]*sign,0]),v=cross(axis,u);
 return {a,axis,u,v,length};
}
function cylinder(p,i,frame){
 const {a,axis,u,v,length}=frame,d=[p[3*i]-a[0],p[3*i+1]-a[1],p[3*i+2]-a[2]];
 return [dot(d,u),dot(d,v),dot(d,axis)/length];
}
function prepareArms(rig,faces,masks){
 const {base,mesh,skinIndex}=rig,{skinIndex:si,skinWeight:sw}=mesh.geometry.attributes;
 const arms=[];
 for(const sign of [1,-1])for(let segment=0;segment<2;segment++){
  const rest=armFrame(sign,segment),suffix=sign>0?'.L':'.R';
  const armBones=mesh.skeleton.bones.map(b=>{
   const name=b.userData.name||b.name;
   return name.endsWith(suffix)&&/^(upperarm|lowerarm|wrist|finger|metacarpal)/.test(name);
  });
  const eligible=new Set(),active=[];
  for(let i=0;i<rig.count;i++){
   const vertex=skinIndex[i];if(vertex===undefined)continue;
   const [x,y,t]=cylinder(base,i,rest);
   if(t<-.15||t>1.15||Math.hypot(x,y)>.115)continue;
   let influence=0;
   for(let k=0;k<4;k++)if(armBones[si.getComponent(vertex,k)])influence+=sw.getComponent(vertex,k);
   if(influence<.20)continue;
   eligible.add(i);
   const w=fade(t,.11,.27)*(1-fade(t,segment===0?.79:.73,segment===0?.94:.92))*masks[i];
   if(w>0)active.push({i,w});
  }
  const patch=faces.filter(f=>f.every(i=>eligible.has(i)));
  arms.push({sign,segment,ids:[...eligible],active,faces:patch});
 }
 return arms;
}
// Exact plane/triangle intersection, followed by radial ray/segment
// intersections. Reject open, double-valued or non-arm cross-sections.
export function armSection(projected,faces,t){
 const lines=[];
 for(const face of faces){
  const points=[];
  for(let k=0;k<3;k++){
   const a=3*face[k],b=3*face[(k+1)%3],h=projected[a+2]-t,j=projected[b+2]-t;
   if((h<=0)===(j<=0))continue;
   const f=h/(h-j);
   points.push([projected[a]+f*(projected[b]-projected[a]),projected[a+1]+f*(projected[b+1]-projected[a+1])]);
  }
  if(points.length===2)lines.push([points[0],points[1][0]-points[0][0],points[1][1]-points[0][1]]);
 }
 const radii=new Float64Array(sampleCount);
 for(let i=0;i<sampleCount;i++){
  const [dx,dy]=rays[i];let lo=Infinity,hi=-Infinity;
  for(const [[x,y],sx,sy] of lines){
   const det=dx*sy-dy*sx;if(Math.abs(det)<1e-12)continue;
   const u=(x*dy-y*dx)/det,r=(x*sy-y*sx)/det;
   if(u>=-1e-7&&u<=1+1e-7&&r>0){lo=Math.min(lo,r);hi=Math.max(hi,r);}
  }
  if(lo<.008||lo>.13||hi-lo>.00005||!Number.isFinite(lo))return null;
  radii[i]=lo;
 }
 return radii;
}
export function angularSpectrum(radii){
 const coeff=Array.from({length:harmonics+1},()=>[0,0]);
 for(let k=0;k<=harmonics;k++)for(let i=0;i<sampleCount;i++){
  const [c,s]=harmonicTable[k][i],w=radii[i]*(k===0?1:2)/sampleCount;
  coeff[k][0]+=w*c;coeff[k][1]+=w*s;
 }
 return coeff;
}
function highAngular(coeff,theta){
 let h=0;
 for(let k=firstHarmonic;k<=harmonics;k++){
  const [c,s]=coeff[k];
  // Fully retain broad low-order elliptical and muscle-belly components.
  // Ease into the filter at harmonics 5/6 instead of a hard spectral cutoff.
  h+=(c*Math.cos(k*theta)+s*Math.sin(k*theta))*Math.min(1,(k-4)/3);
 }
 return h;
}
// Return complete spectra for measurable regression and the same sections
// used by the correction. The per-rig cache never depends on a deformed pose.
export function armProfiles(p,rig,cache){
 return cache.map(arm=>{
  const frame=armFrame(arm.sign,arm.segment,rig),projected=new Float64Array(p.length);
  for(const i of arm.ids)projected.set(cylinder(p,i,frame),3*i);
  const rings=Array.from({length:ringCount},(_,i)=>{
   const radii=armSection(projected,arm.faces,.09+i*.82/(ringCount-1));
   return radii?angularSpectrum(radii):null;
  });
  return {arm,frame,projected,rings};
 });
}
function detailArms(detail,arms){
 return arms.map(arm=>{
  const original=new Set(arm.ids),weights=new Map(arm.active.map(a=>[a.i,a.w])),ids=[],active=[];
  for(let i=0;i<detail.refs.length;i++){
   const refs=detail.refs[i],mix=detail.weights[i];
   if(!refs.every((j,k)=>!mix[k]||original.has(j)))continue;
   ids.push(i);
   const w=refs.reduce((sum,j,k)=>sum+(weights.get(j)||0)*mix[k],0);
   if(w>0)active.push({i,w});
  }
  const eligible=new Set(ids),faces=detail.faces.filter(f=>f.every(i=>eligible.has(i)));
  return {sign:arm.sign,segment:arm.segment,ids,active,faces};
 });
}
function fairArmSurface(p,rig,arms,faces,cap,strength){
 const d=new Float64Array(p.length);
 for(const {arm,frame,projected,rings} of armProfiles(p,rig,arms)){
  // Suppress axial jitter of the high-frequency signal, not the limb's
  // axial radii. Smoothly fade at an incomplete cross-section.
  const sample=(j,theta)=>{
   if(!rings[j])return 0;
   const a=rings[j-1],b=rings[j+1];
   return .5*highAngular(rings[j],theta)+(a? .25*highAngular(a,theta):0)+(b? .25*highAngular(b,theta):0);
  };
  for(const {i,w} of arm.active){
   const [x,y,t]=projected.subarray(3*i,3*i+3),r=Math.hypot(x,y);
   const k=(t-.09)/.82*(ringCount-1),j=Math.floor(k);
   if(r<.008||j<0||j>=ringCount-1)continue;
   const theta=Math.atan2(y,x),h=sample(j,theta)*(1-k+j)+sample(j+1,theta)*(k-j);
   const shift=clamp(-strength*h,-cap,cap)*w;
   for(let l=0;l<3;l++)d[3*i+l]+=shift*(x*frame.u[l]+y*frame.v[l])/r;
  }
 }
 // The two limb patches can overlap near the elbow; cap their combined
 // correction as well as each individual contribution.
 for(let i=0;i<d.length;i+=3){
  const length=Math.hypot(d[i],d[i+1],d[i+2]);
  if(length>cap)for(let k=0;k<3;k++)d[i+k]*=cap/length;
 }
 return safeOffsets(p,faces,d);
}

// Evaluate the same rest-coordinate quadratic stencil on the *morphed*
// canonical skin. Move only along the current geometric normal so the
// underlying silhouette and anatomy are not uniformly contracted.
export function fairBody(rig,radial=true){
 const cache=rig.bodyFairing ||= build(rig),{faces,stencils}=cache;
 const start=rig.points.slice();let p=start;
 for(let pass=0;pass<2;pass++){
  const n=normals(p,faces),d=new Float64Array(p.length);
  for(const {i,ids,coeff,cap,weight} of stencils){
   const k=3*i;let h=0;
   for(let j=0;j<ids.length;j++){
    const l=3*ids[j];
    h+=coeff[j]*((p[l]-p[k])*n[k]+(p[l+1]-p[k+1])*n[k+1]+(p[l+2]-p[k+2])*n[k+2]);
   }
   h=clamp(h*weight,-cap,cap);
   for(let j=0;j<3;j++)d[k+j]=n[k+j]*h;
   // Cap cumulative movement across both passes.
   const sum=[0,1,2].map(j=>p[k+j]+d[k+j]-start[k+j]),length=Math.hypot(...sum);
   if(length>cap)for(let j=0;j<3;j++)d[k+j]=start[k+j]+sum[j]*cap/length-p[k+j];
  }
  p=safeOffsets(p,faces,d);
 }
 rig.armFairingEnabled=radial;
 if(radial){
  cache.arms ||= prepareArms(rig,cache.faces,cache.masks);
  p=fairArmSurface(p,rig,cache.arms,cache.faces,.0012,.85);
 }
 rig.points.set(p);
 // Fitted helpers follow the nearest canonical skin's small correction,
 // but keep their own original morph and offset. Bone pivots never move.
 for(let i=0;i<rig.count;i++)if(rig.skinIndex[i]===undefined){
  const j=rig.nearest?.[i];if(j==null||j===i)continue;
  for(let k=0;k<3;k++)rig.points[3*i+k]+=p[3*j+k]-start[3*j+k];
 }
 rig.bodyFairNormals=normals(p,faces);
}
// Hermite-style curved edge midpoint using endpoint tangent planes. Limit
// displacement to a small fraction of the edge length; interpolate shared
// geometric IDs once, never by UV corner. Preserve the existing analytic
// muscle residuals (applied separately by refineMuscles).
export function curveBodyEdges(coords,rig,detail){
 const n=rig.bodyFairNormals;if(!n)return;
 const {refs,refined,faces}=detail,{masks}=rig.bodyFairing;
 const d=new Float64Array(coords.length);
 for(const {id} of refined){
  const [a,b]=refs[id],w=Math.min(masks[a],masks[b]);if(!w)continue;
  const k=3*id,u=3*a,v=3*b,e=[0,1,2].map(j=>rig.points[v+j]-rig.points[u+j]);
  const na=n.subarray(u,u+3),nb=n.subarray(v,v+3),la=dot(e,na),lb=dot(e,nb);
  if(dot(na,nb)<.2)continue;
  // Half the full Hermite sagitta: avoid ballooning coarse convex areas.
  const shift=[0,1,2].map(j=>(lb*nb[j]-la*na[j])/16);
  const length=Math.hypot(...shift),cap=Math.min(.0012,.12*Math.hypot(...e));
  if(length>1e-12)for(let j=0;j<3;j++)d[k+j]=shift[j]*w*Math.min(1,cap/length);
 }
 coords.set(safeOffsets(coords,faces,d));
 // The finer mesh resolves additional angular structure in its own right.
 // Apply a weaker second pass, after all analytic midpoint residuals and
 // curvature refinement, so the preview and STL inherit the same surface.
 if(rig.armFairingEnabled&&rig.bodyFairing.arms){
  detail.armSections ||= detailArms(detail,rig.bodyFairing.arms);
  coords.set(fairArmSurface(coords,rig,detail.armSections,faces,.0006,.75));
 }
}
