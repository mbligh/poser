import {MathUtils} from 'three';

// Connect by source vertex ID, including both sides of UV seams. Never join
// surfaces by distance (the arm can be touching the chest).
function neighbors(index,ids,count){
 const graph=Array.from({length:count},()=>new Set());
 for(let i=0;i<index.length;i+=3){
  for(let k=0;k<3;k++){
   const a=ids[index[i+k]],b=ids[index[i+(k+1)%3]];
   if(a===b||a==null||b==null)continue;
   graph[a].add(b);graph[b].add(a);
  }
 }
 return graph.map(row=>Array.from(row));
}

// Three half-steps on displacements. Keep the input untouched for blending.
function diffuse(graph,input,active,passes=3,blend=.5){
 let prev=input,next=new Float64Array(input.length),scratch=new Float64Array(input.length);
 for(let pass=0;pass<passes;pass++){
  for(const i of active){
   const row=graph[i];
   let x=0,y=0,z=0;
   for(const j of row){
    x+=prev[3*j];y+=prev[3*j+1];z+=prev[3*j+2];
   }
   const w=blend/row.length,retain=1-blend;
   next[3*i]=retain*prev[3*i]+w*x;
   next[3*i+1]=retain*prev[3*i+1]+w*y;
   next[3*i+2]=retain*prev[3*i+2]+w*z;
  }
  prev=next;next=scratch;scratch=prev;
 }
 return prev;
}

const fade=MathUtils.smoothstep;
export function softenShape(rig,layers,details){
 const {count,base,restIndex,indices}=rig;
 if(!rig.elasticity)return;
 if(!rig.elasticGraph){
  const graph=neighbors(restIndex.array,indices,count);
  rig.elasticGraph={graph,active:graph.flatMap((row,i)=>row.length?[i]:[])};
 }
 const {graph,active}=rig.elasticGraph;
 const input=details.slice(0,3*count);
 for(const [delta,weight] of layers){
  for(let k=0;k<input.length;k++)input[k]+=delta[k]*weight;
 }
 const result=diffuse(graph,input,active);
 for(const i of active){
  const k=3*i,x=Math.abs(base[k]),y=base[k+1];
  // Leave skull, hands, feet and all joint targets unchanged.
  const w=rig.elasticity/100*fade(y,-.69,-.58)*(1-fade(y,.55,.62))*(1-fade(x,.32,.39));
  for(let j=k;j<k+3;j++)details[j]+=w*(result[j]-input[j]);
 }
}

// The rear armpit crease is already present in the sheared feminine HM08
// rest surface, not just in the applied pose. Additional muscle envelopes
// can make the two sides of the crease more pronounced. Relax the actual
// shaped canonical surface ONLY in that posterior patch. The detailed
// topology interpolates this correction at its existing midpoint IDs.
const posteriorPasses=8;
export function relaxPosteriorShoulder(rig,layers,details,strength){
 if(!strength||!rig.restIndex||!rig.indices)return;
 const {count,base,restIndex,indices}=rig;
 if(!rig.posteriorPatch){
  const graph=rig.elasticGraph?.graph||neighbors(restIndex.array,indices,count);
  const weights=new Map();
  for(let i=0;i<count;i++){
   if(!graph[i].length)continue;
   const x=Math.abs(base[3*i]),y=base[3*i+1],z=base[3*i+2];
   const mask=fade(x,.07,.12)*(1-fade(x,.19,.25))*fade(y,.405,.45)
    *(1-fade(y,.51,.565))*(1-fade(z,-.018,.012));
   if(mask>0)weights.set(i,mask);
  }
  // Expand exactly as far as the relaxation stencil. Never connect nearby
  // but nonadjacent surfaces, and do not write the halo back to the mesh.
  const active=new Set(weights.keys());
  for(let pass=0;pass<posteriorPasses;pass++)for(const i of [...active])
   for(const j of graph[i])active.add(j);
  rig.posteriorPatch={graph,weights,active:[...active]};
 }
 const {graph,weights,active}=rig.posteriorPatch;
 const input=new Float64Array(3*count);
 for(const i of active)for(let k=0;k<3;k++){
  const j=3*i+k;
  let p=base[j]+details[j];
  for(const [delta,w] of layers)p+=delta[j]*w;
  input[j]=p;
 }
 const relaxed=diffuse(graph,input,active,posteriorPasses,.4);
 for(const [i,mask] of weights)for(let k=0;k<3;k++){
  const j=3*i+k;
  // Primarily relax the rearward depth; preserve the shoulder width and
  // silhouette. The 12 mm bound prevents a new spike or a flattened arm.
  const delta=(relaxed[j]-input[j])*mask*(k===2?1:.35);
  details[j]+=strength*MathUtils.clamp(delta,-.012,.012);
 }
}

// The neutral HM08 shoulder cap has a few angular changes in silhouette
// that are most visible at the middle of the gender slider. Fair only the
// crest/outer deltoid and axillary corner on the current morphed geometry.
// The anatomical muscle fields above retain the broad underlying support.
export function relaxShoulderContours(rig,layers,details,strength){
 if(!strength||!rig.restIndex||!rig.indices)return;
 const {count,base,restIndex,indices}=rig,passes=5;
 if(!rig.shoulderContourPatch){
  const graph=rig.posteriorPatch?.graph||rig.elasticGraph?.graph||neighbors(restIndex.array,indices,count);
  const weights=new Map();
  for(let i=0;i<count;i++){
   if(!graph[i].length)continue;
   const k=3*i,x=Math.abs(base[k]),y=base[k+1],z=base[k+2];
   const crestY=.575-.59*Math.max(0,x-.155);
   const crest=fade(x,.110,.148)*(1-fade(x,.237,.275))
    *fade(y,crestY-.05,crestY-.022)*(1-fade(y,crestY+.013,crestY+.033))
    *(1-fade(Math.abs(z),.040,.072));
   const axilla=fade(x,.123,.150)*(1-fade(x,.177,.210))
    *fade(y,.382,.409)*(1-fade(y,.451,.480))*(1-fade(z,.019,.048));
   if(crest>0||axilla>0)weights.set(i,[crest,axilla]);
  }
  const active=new Set(weights.keys());
  for(let pass=0;pass<passes;pass++)for(const i of [...active])for(const j of graph[i])active.add(j);
  rig.shoulderContourPatch={graph,weights,active:[...active]};
 }
 const {graph,weights,active}=rig.shoulderContourPatch;
 const input=new Float64Array(3*count);
 for(const i of active)for(let k=0;k<3;k++){
  const j=3*i+k;
  let p=base[j]+details[j];
  for(const [delta,w] of layers)p+=delta[j]*w;
  input[j]=p;
 }
 const relaxed=diffuse(graph,input,active,passes,.35);
 for(const [i,[crest,axilla]] of weights)for(let k=0;k<3;k++){
  const j=3*i+k;
  const weight=Math.max(crest*[.50,1,.25][k],axilla*[1,.85,.30][k]);
  details[j]+=strength*MathUtils.clamp((relaxed[j]-input[j])*weight,-.006,.006);
 }
}

// Fill the residual longitudinal hollow medial to the shoulder blade.
// Measure the actual morphed posterior surface at the same height on
// either side of each vertex. Only close local concavities relative to
// that transverse chord; do not flatten the blade or central spinal groove.
export function relaxMedialScapula(rig,layers,details,strength){
 if(!strength||!rig.restIndex||!rig.indices)return;
 const {count,base,restIndex,indices}=rig;
 if(!rig.medialScapulaPatch){
  const graph=rig.posteriorPatch?.graph||rig.elasticGraph?.graph||neighbors(restIndex.array,indices,count);
  const weights=new Map(),faces=[],active=new Set();
  for(let i=0;i<count;i++){
   if(!graph[i].length)continue;
   const k=3*i,x=Math.abs(base[k]),y=base[k+1],z=base[k+2];
   const mask=fade(x,.025,.043)*(1-fade(x,.091,.116))
    *fade(y,.366,.414)*(1-fade(y,.523,.555))*(1-fade(z,-.026,-.008));
   if(mask>0){weights.set(i,mask);active.add(i);}
  }
  // Only rear torso triangles; sample the canonical skin itself across UV
  // seams. Include a halo wide enough for the transverse chord.
  for(let i=0;i<restIndex.count;i+=3){
   const ids=[0,1,2].map(k=>indices[restIndex.getX(i+k)]);
   if(ids.some(id=>id==null))continue;
   if(ids.every(id=>Math.abs(base[3*id])<.168&&base[3*id+1]>.30&&base[3*id+1]<.61&&base[3*id+2]<.012)){
    faces.push(ids);for(const id of ids)active.add(id);
   }
  }
  rig.medialScapulaPatch={weights,faces,active:[...active]};
 }
 const {weights,faces,active}=rig.medialScapulaPatch;
 const p=new Float64Array(3*count);
 for(const i of active)for(let k=0;k<3;k++){
  const j=3*i+k;
  let v=base[j]+details[j];for(const [delta,w] of layers)v+=delta[j]*w;
  p[j]=v;
 }
 // Prepare projected triangles once per morph. The posterior-most hit
 // is the skin even if a projected triangle happens to overlap another.
 const triangles=faces.flatMap(([i,j,k])=>{
  const a=3*i,b=3*j,c=3*k,x=p[a],y=p[a+1],z=p[a+2];
  const ux=p[b]-x,uy=p[b+1]-y,uz=p[b+2]-z,vx=p[c]-x,vy=p[c+1]-y,vz=p[c+2]-z,det=ux*vy-uy*vx;
  if(Math.abs(det)<1e-10)return [];
  return [{x,y,z,ux,uy,uz,vx,vy,vz,det,
   xmin:Math.min(x,p[b],p[c]),xmax:Math.max(x,p[b],p[c]),
   ymin:Math.min(y,p[b+1],p[c+1]),ymax:Math.max(y,p[b+1],p[c+1])}];
 });
 function rearDepth(x,y){
  let z=Infinity;
  for(const t of triangles){
   if(x<t.xmin||x>t.xmax||y<t.ymin||y>t.ymax)continue;
   const dx=x-t.x,dy=y-t.y,u=(dx*t.vy-dy*t.vx)/t.det,v=(t.ux*dy-t.uy*dx)/t.det;
   if(u>=-1e-7&&v>=-1e-7&&u+v<=1.0000001)z=Math.min(z,t.z+u*t.uz+v*t.vz);
  }
  return z;
 }
 // Read only from the unmodified surface so the operation is deterministic
 // and cannot progressively inflate adjacent vertices.
 for(const [i,mask] of weights){
  const j=3*i,x=p[j],y=p[j+1],z=p[j+2];
  const halfWidth=Math.min(.022,Math.abs(x)*.70);
  const a=rearDepth(x-halfWidth,y),b=rearDepth(x+halfWidth,y);
  if(!Number.isFinite(a+b))continue;
  const hollow=z-(a+b)*.5;
  details[j+2]-=strength*mask*MathUtils.clamp((hollow-.0005)*.95,0,.007);
 }
}

// Fit a quadratic surface in the tangent coordinates (u,y) with height
// along the specified XZ direction. Pivot the small weighted least-squares
// system; the frontal case (nx=0,nz=1) is ordinary depth fitting.
export function fitFacePatch(input,i,samples,radius,nx,nz){
 const k=3*i,m=Array.from({length:6},()=>new Float64Array(7));
 let n=0;
 for(const j of samples){
  const a=3*j,dx=input[a]-input[k],dz=input[a+2]-input[k+2],
   x=(nz*dx-nx*dz)/radius,y=(input[a+1]-input[k+1])/radius,z=nx*dx+nz*dz,r2=x*x+y*y;
  if(r2>2.25||Math.abs(z)>.032)continue;
  const w=Math.exp(-1.5*r2)*(i===j?.25:1),v=[1,x,y,x*x,x*y,y*y];
  for(let r=0;r<6;r++){
   for(let c=0;c<6;c++)m[r][c]+=w*v[r]*v[c];
   m[r][6]+=w*v[r]*z;
  }
  n++;
 }
 if(n<10)return null;
 for(let c=0;c<6;c++){
  let pivot=c;for(let r=c+1;r<6;r++)if(Math.abs(m[r][c])>Math.abs(m[pivot][c]))pivot=r;
  if(Math.abs(m[pivot][c])<1e-7)return null;
  [m[c],m[pivot]]=[m[pivot],m[c]];
  const d=m[c][c];for(let j=c;j<7;j++)m[c][j]/=d;
  for(let r=0;r<6;r++)if(r!==c){
   const f=m[r][c];for(let j=c;j<7;j++)m[r][j]-=f*m[c][j];
  }
 }
 return m[0][6];
}

// HM08 has fine surface ridges across the cheeks and forehead even at
// the unmodified middle Gender setting. Fit a local quadratic depth
// surface to the actual shaped cheek/forehead. A curved fit preserves
// broad form and is insensitive to irregular triangle/vertex spacing.
export function relaxFace(rig,layers,details){
 if(!rig.restIndex||!rig.indices)return;
 const {count,base,restIndex,indices}=rig;
 if(!rig.facePatch){
  const graph=rig.posteriorPatch?.graph||rig.elasticGraph?.graph||neighbors(restIndex.array,indices,count);
  const eyes=new Set();
  for(const group of rig.restGroups||[])if(group.materialIndex===1)
   for(let i=group.start;i<group.start+group.count;i++)eyes.add(indices[restIndex.getX(i)]);
  const patches=[],active=new Set();
  for(let i=0;i<count;i++){
   if(!graph[i].length||eyes.has(i))continue;
   const k=3*i,x=Math.abs(base[k]),y=base[k+1],z=base[k+2];
   // Keep the lower eyelid, nose, lips, mouth corners, ear and jaw intact.
   // A softer weight over the upper outer cheek retains the zygomatic arch.
   const cheek=fade(x,.023,.034)*(1-fade(x,.058,.070))
    *fade(y,.675,.686)*(1-fade(y,.709,.721))*fade(z,.093,.116)
    *(1-.72*fade(x,.043,.055)*fade(y,.700,.712));
   const forehead=fade(y,.744,.758)*(1-fade(y,.817,.835))
    *(1-fade(x,.056,.074))*fade(z,.070,.105);
   const mask=Math.max(cheek,forehead);
   if(!mask)continue;
   const ring=new Set([i]);
   for(let pass=0;pass<4;pass++)for(const id of [...ring])for(const j of graph[id])ring.add(j);
   // Sample only the same facial region, excluding eyeballs, eyelids,
   // nose, mouth and the steep temple surface beyond the patch.
   const samples=[...ring].filter(j=>{
    const a=3*j,X=Math.abs(base[a]),Y=base[a+1],Z=base[a+2];
    if(eyes.has(j))return false;
    return forehead>0?Y>.740&&Y<.84&&Z>.070:
     X>.022&&X<.073&&Y>.672&&Y<.723&&Z>.092&&Math.sign(base[a])===Math.sign(base[k]);
   });
   if(samples.length<10)continue;
   if(forehead>0){
    // Two short-scale fits handle different forehead vertex density
    // across the gender morphs without a hard gender-dependent switch.
    patches.push({i,mask,samples,radius:.012,candidate:1},{i,mask,samples,radius:.015,candidate:2});
   }else patches.push({i,mask,samples,radius:.020,candidate:0});
   active.add(i);for(const j of samples)active.add(j);
  }
  // Compare the candidate to the actual canonical surface in each region.
  // A face that is already smooth should not acquire new ridges just
  // because a different gender has them.
  const edgePairs=[[],[]],seen=new Map();
  for(let n=0;n<restIndex.count;n+=3){
   const tri=[0,1,2].map(k=>indices[restIndex.getX(n+k)]);
   if(tri.some(id=>id==null||eyes.has(id)))continue;
   for(let k=0;k<3;k++){
    const a=tri[k],b=tri[(k+1)%3],x=Math.abs((base[3*a]+base[3*b])/2),
     y=(base[3*a+1]+base[3*b+1])/2,z=(base[3*a+2]+base[3*b+2])/2;
    const region=x>.033&&x<.058&&y>.685&&y<.709&&z>.116?0:
     y>.758&&y<.815&&x<.056&&z>.105?1:-1;
    if(region<0)continue;
    const key=Math.min(a,b)+':'+Math.max(a,b);
    if(seen.has(key)){
     const other=seen.get(key);
     edgePairs[region].push([other,tri]);
     for(const id of [...other,...tri])active.add(id);
    }else seen.set(key,tri);
   }
  }
  rig.facePatch={patches,active:[...active],edgePairs};
 }
 const {patches,active,edgePairs}=rig.facePatch;
 const input=new Float64Array(3*count);
 for(const i of active)for(let k=0;k<3;k++){
  const j=3*i+k;
  let p=base[j]+details[j];for(const [delta,w] of layers)p+=delta[j]*w;
  input[j]=p;
 }
 // Read all samples before writing so repeated evaluations cannot accumulate.
 const corrections=[new Map(),new Map(),new Map()];
 for(const {i,mask,samples,radius,candidate} of patches){
  const value=fitFacePatch(input,i,samples,radius,0,1);
  if(value!==null)corrections[candidate].set(i,mask*MathUtils.clamp(value*.80,-.0015,.0015));
 }
 function sharpness(pairs,correction,scale){
  function normal([a,b,c]){
   const az=input[3*a+2]+scale*(correction.get(a)||0);
   const ux=input[3*b]-input[3*a],uy=input[3*b+1]-input[3*a+1],uz=input[3*b+2]+scale*(correction.get(b)||0)-az;
   const vx=input[3*c]-input[3*a],vy=input[3*c+1]-input[3*a+1],vz=input[3*c+2]+scale*(correction.get(c)||0)-az;
   const x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx,l=Math.hypot(x,y,z);
   return l>1e-12?[x/l,y/l,z/l]:null;
  }
  const values=[];
  for(const [a,b] of pairs){
   const u=normal(a),v=normal(b);if(!u||!v)continue;
   values.push(1-MathUtils.clamp(u[0]*v[0]+u[1]*v[1]+u[2]*v[2],-1,1));
  }
  values.sort((a,b)=>a-b);
  return values.length?values[Math.floor(.95*(values.length-1))]:0;
 }
 for(let region=0;region<2;region++){
  const pairs=edgePairs[region],candidates=region===0?[corrections[0]]:corrections.slice(1);
  const baseline=sharpness(pairs,candidates[0],0);
  // Smoothly weight only fits that reduce the actual sharp angles.
  // Dividing by at least one preserves a continuous result as the
  // Gender slider moves; already smooth regions receive no correction.
  const weights=candidates.map(c=>pairs.length>20?
   fade((baseline-sharpness(pairs,c,1))/Math.max(baseline,1e-8),0,.02):1);
  const divisor=Math.max(1,weights.reduce((a,b)=>a+b,0));
  for(let k=0;k<candidates.length;k++)for(const [i,d] of candidates[k])
   details[3*i+2]+=weights[k]*d/divisor;
 }
}

// Extend the feature-preserving facial fit into the medial cheek next
// to the nose and the curved temple just outside/above the eye socket.
export function relaxFaceTransitions(rig,layers,details){
 relaxFaceTransitionPatch(rig,layers,details,false);
}
export function relaxNasalBridge(rig,layers,details){
 relaxFaceTransitionPatch(rig,layers,details,true);
}
function relaxFaceTransitionPatch(rig,layers,details,bridge){
 const cacheKey=bridge?'nasalBridgePatch':'faceTransitionPatch';
 if(!rig.restIndex||!rig.indices)return;
 const {count,base,restIndex,indices}=rig;
 if(!rig[cacheKey]){
  const graph=rig.posteriorPatch?.graph||rig.elasticGraph?.graph||neighbors(restIndex.array,indices,count);
  const eyes=new Set();
  for(const group of rig.restGroups||[])if(group.materialIndex===1)
   for(let i=group.start;i<group.start+group.count;i++)eyes.add(indices[restIndex.getX(i)]);
  const patches=[],active=new Set();
  for(let i=0;i<count;i++){
   if(!graph[i].length||eyes.has(i))continue;
   const k=3*i,x=Math.abs(base[k]),y=base[k+1],z=base[k+2],sign=Math.sign(base[k]);
   // Keep the alar rim, nostrils, nasal bridge and inner eye corner.
   // The lower inner cheek only receives relief farther from the nostril.
   const nasal=fade(x,.014,.023)*(1-fade(x,.029,.043))
    *fade(y,.689,.701)*(1-fade(y,.712,.721))*fade(z,.129,.137)*(1-fade(z,.150,.159));
   // Lateral forehead and temple, above the outside of the orbital rim.
   const temple=fade(x,.047,.057)*(1-fade(x,.070,.079))
    *fade(y,.725,.740)*(1-fade(y,.779,.800))*fade(z,.060,.086)*(1-fade(z,.130,.142));
   // The sidewall is a curved surface between the dorsum and medial cheek.
   // The central ridge, lower nose, nostril and medial canthus stay fixed.
   const sidewall=fade(x,.005,.010)*(1-fade(x,.018,.025))
    *fade(y,.702,.711)*(1-fade(y,.733,.744))*fade(z,.137,.144)
    *(1-fade(z,.158,.166))*(1-fade(y,.716,.724)*fade(x,.015,.020));
   const region=bridge?0:temple>0?1:0,mask=bridge?sidewall:Math.max(nasal,temple);
   if(!mask)continue;
   const ring=new Set([i]);
   for(let pass=0;pass<4;pass++)for(const id of [...ring])for(const j of graph[id])ring.add(j);
   const samples=[...ring].filter(j=>{
    const a=3*j,X=Math.abs(base[a]),Y=base[a+1],Z=base[a+2];
    if(eyes.has(j)||Math.sign(base[a])!==sign)return false;
    if(bridge)return X>.003&&X<.027&&Y>.696&&Y<.747&&Z>.139&&Z<.170;
    return region===0?X>.012&&X<.050&&Y>.685&&Y<.723&&Z>.127&&Z<.160:
     X>.043&&X<.083&&Y>.721&&Y<.807&&Z>.055&&Z<.145;
   });
   if(samples.length<10)continue;
   // Surface orientation is steep at the temple; fit in a tangent frame
   // instead of treating all its sides as a frontal height field.
   const nx=bridge?sign*.65:region===1?sign*.83:0,nz=Math.sqrt(1-nx*nx);
   for(const [c,radius] of (bridge?[[0,.010],[1,.015]]:region===0?[[0,.011],[1,.016]]:[[2,.014],[3,.021]]))
    patches.push({i,mask,samples,nx,nz,c,radius,region});
   active.add(i);for(const j of samples)active.add(j);
  }
  const edgePairs=[[],[]],seen=new Map();
  for(let n=0;n<restIndex.count;n+=3){
   const tri=[0,1,2].map(k=>indices[restIndex.getX(n+k)]);
   if(tri.some(id=>id==null||eyes.has(id)))continue;
   for(let k=0;k<3;k++){
    const a=tri[k],b=tri[(k+1)%3],x=Math.abs((base[3*a]+base[3*b])/2),
     y=(base[3*a+1]+base[3*b+1])/2,z=(base[3*a+2]+base[3*b+2])/2;
    const region=bridge?(x>.007&&x<.019&&y>.707&&y<.734&&z>.141&&z<.160?0:-1):
     x>.019&&x<.035&&y>.697&&y<.714&&z>.135&&z<.153?0:
     x>.054&&x<.072&&y>.738&&y<.785&&z>.086&&z<.133?1:-1;
    if(region<0)continue;
    const key=Math.min(a,b)+':'+Math.max(a,b);
    if(seen.has(key)){
     const other=seen.get(key);edgePairs[region].push([other,tri]);
     for(const id of [...other,...tri])active.add(id);
    }else seen.set(key,tri);
   }
  }
  rig[cacheKey]={patches,active:[...active],edgePairs};
 }
 const {patches,active,edgePairs}=rig[cacheKey];
 const input=new Float64Array(3*count);
 for(const i of active)for(let k=0;k<3;k++){
  const j=3*i+k;
  let p=base[j]+details[j];for(const [delta,w] of layers)p+=delta[j]*w;
  input[j]=p;
 }
 const corrections=Array.from({length:4},()=>new Map());
 for(const {i,mask,samples,nx,nz,c,radius,region} of patches){
  const value=fitFacePatch(input,i,samples,radius,nx,nz);
  if(value===null)continue;
  const cap=bridge?.0015:region===0?.0013:.001;
  const d=mask*MathUtils.clamp(value*.85,-cap,cap);
  corrections[c].set(i,[d*nx,d*nz]);
 }
 function sharpness(pairs,correction){
  function normal(tri){
   const p=tri.map(i=>{const [dx,dz]=correction.get(i)||[0,0];return [input[3*i]+dx,input[3*i+1],input[3*i+2]+dz];});
   const ux=p[1][0]-p[0][0],uy=p[1][1]-p[0][1],uz=p[1][2]-p[0][2],
    vx=p[2][0]-p[0][0],vy=p[2][1]-p[0][1],vz=p[2][2]-p[0][2];
   const x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx,l=Math.hypot(x,y,z);
   return l>1e-12?[x/l,y/l,z/l]:null;
  }
  const values=[];
  for(const [a,b] of pairs){
   const u=normal(a),v=normal(b);if(u&&v)values.push(1-MathUtils.clamp(u[0]*v[0]+u[1]*v[1]+u[2]*v[2],-1,1));
  }
  values.sort((a,b)=>a-b);
  return values.length?values[Math.floor(.95*(values.length-1))]:0;
 }
 for(let region=0;region<2;region++){
  const pairs=edgePairs[region],candidates=corrections.slice(2*region,2*region+2),baseline=sharpness(pairs,new Map());
  const weights=candidates.map(c=>pairs.length>20?fade((baseline-sharpness(pairs,c))/Math.max(baseline,1e-8),0,.02):0);
  const divisor=Math.max(1,weights.reduce((a,b)=>a+b,0));
  for(let k=0;k<candidates.length;k++)for(const [i,[dx,dz]] of candidates[k]){
   details[3*i]+=weights[k]*dx/divisor;details[3*i+2]+=weights[k]*dz/divisor;
  }
 }
}

// Work in the chest frame so moving the whole figure has no effect. Sample
// the posed displacement before applying the existing contour lift.
const cache=new WeakMap();
export function shoulderOffsets(mesh,fields,frame,lifts,strength,point){
 const g=mesh.geometry,pos=g.attributes.position;
 if(!strength||!g.index)return null;
 let data=cache.get(g);
 if(!data||data.index!==g.index){
  const refs=g.userData.skinRefs,map=new Map(),representatives=[],ids=[];
  for(let i=0;i<pos.count;i++){
   const ref=refs?.[i]??i%lifts.length;
   if(!map.has(ref)){map.set(ref,map.size);representatives.push(i);}
   ids.push(map.get(ref));
  }
  const graph=neighbors(g.index.array,ids,map.size);
  data={graph,ids,representatives,index:g.index};
  cache.set(g,data);
 }
 const {graph,ids,representatives}=data;
 const weights=new Map(),active=new Set();
 for(let j=0;j<representatives.length;j++){
  const i=representatives[j];
  if(!graph[j].length)continue;
  for(const {pivot,sign,width,amount} of fields){
   const x=sign*pos.getX(i)/width,y=(pos.getY(i)-pivot.y)/width;
   const mask=fade(x,.35,.78)*(1-fade(x,1.22,1.53))*fade(y,-.55,-.13)*(1-fade(y,.35,.68));
   if(mask){weights.set(j,mask*amount*strength/100);active.add(j);}
  }
 }
 // Include a three-ring halo so the zero boundary cannot pull the patch inward.
 for(let pass=0;pass<3;pass++)for(const j of [...active])for(const n of graph[j])active.add(n);
 const input=new Float64Array(3*graph.length);
 for(const j of active){
  const i=representatives[j];
  mesh.getVertexPosition(i,point).applyMatrix4(frame);
  input[3*j]=point.x-pos.getX(i);
  input[3*j+1]=point.y-pos.getY(i);
  input[3*j+2]=point.z-pos.getZ(i);
 }
 const result=diffuse(graph,input,active);
 return (i,out)=>{
  const j=ids[i],k=3*j;
  out.set(result[k]-input[k],result[k+1]-input[k+1],result[k+2]-input[k+2]);
  return out.clampLength(0,.005).multiplyScalar(weights.get(j)||0);
 };
}
