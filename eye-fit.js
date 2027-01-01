// Anatomical HM08 eye sizing in canonical rest space (metres).
// The eye helpers are separate closed meshes; the surrounding lids retain
// their native topology and facial morphs.
import {Vector3,Triangle,MathUtils} from 'three';
import {fitFacePatch} from './skin-elasticity.js';

const {smoothstep,clamp}=MathUtils;
const fits=new WeakMap();
const target=[.0242,.0242,.0244]; // adult horizontal, vertical, AP dimensions
const lidLimit=.002; // human-scale maximum outer margin clearance to the globe
const upperLidLimit=.00115; // thinner visible upper lip (human scale)
// Three paired canonical HM08 eyelid loops: anterior lip, middle of the
// margin, and posterior lip. Each column follows the same cross-section.
// The other eye is its exact rest-space mirror, not a spatial selection
// based on the morphed face (which would drift when eye sliders change).
const lidOuter=[6785,6784,6802,6799,6796,6793,6790,6838,6853,6856,6837,6847,6886,6850,
 6814,6834,6831,6844,6828,6841,6825,6820,6817,6811,6808,6805,11695,11693];
const lidInner=[7748,7747,7753,7752,7751,7750,7749,7765,7770,7771,7764,7768,7772,7769,
 7757,7763,7762,7767,7761,7766,7760,7759,7758,7756,7755,7754,11717,11716];

function bounds(points){
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
 for(const p of points)for(let k=0;k<3;k++){
  min[k]=Math.min(min[k],p[k]);max[k]=Math.max(max[k],p[k]);
 }
 return {min,max,center:min.map((v,k)=>(v+max[k])/2),size:min.map((v,k)=>max[k]-v)};
}
function spread(points){
 const center=[0,0,0];
 for(const p of points)for(let k=0;k<3;k++)center[k]+=p[k]/points.length;
 return Math.sqrt(points.reduce((sum,p)=>sum+p.reduce((s,v,k)=>s+(v-center[k])**2,0),0)/points.length);
}
function prepare(rig){
 if(fits.has(rig))return fits.get(rig);
 const {base,indices,restIndex,restGroups}=rig;
 if(!restIndex||!restGroups||!indices)return null;
 const skin=new Set(),skinFaces=[],adj=new Map(),groups=[[],[]],ids=[new Set(),new Set()];
 const rest=id=>Array.from(base.subarray(3*id,3*id+3));
 for(const group of restGroups)for(let i=group.start;i<group.start+group.count;i+=3){
  const tri=[0,1,2].map(k=>indices[restIndex.getX(i+k)]);
  if(group.materialIndex===1){
   const side=base[3*tri[0]]>0?0:1;
   groups[side].push(tri);tri.forEach(id=>ids[side].add(id));
  }else{
   skinFaces.push(tri);
   for(let k=0;k<3;k++){
    const id=tri[k];skin.add(id);
    if(!adj.has(id))adj.set(id,new Set());
    adj.get(id).add(tri[(k+1)%3]);adj.get(id).add(tri[(k+2)%3]);
   }
  }
 }
 if(ids.some(s=>s.size<3))return null;
 // Cranial vault only (exclude nose, jaw, ears, eyelids and facial fat).
 // Radius of gyration measures overall skull size without depending on
 // translations, orientation, or a single gender-specific feature.
 const skull=[...skin].filter(id=>{const [x,y,z]=rest(id);return y>.755&&z<.100&&Math.abs(x)<.075;});
 if(skull.length<10)return null;
 const mirror=new Map([...skin].map(id=>[rest(id).map(v=>Math.round(v*1e5)).join(','),id]));
 const mirrored=id=>{const xyz=rest(id);xyz[0]*=-1;return mirror.get(xyz.map(v=>Math.round(v*1e5)).join(','));};
 const neutralSpread=spread(skull.map(rest)),eyes=ids.map((set,side)=>{
  const vertexIds=[...set],box=bounds(vertexIds.map(rest));
  const patch=[];
  for(const id of skin){
   const p=rest(id),q=p.map((v,k)=>2*(v-box.center[k])/box.size[k]);
   const r=Math.hypot(...q);
   // Full fit through the lid rim; fade into the brow, cheek and nose.
   const weight=(1-smoothstep(r,1.20,1.72))*smoothstep(q[2],-.30,.12);
   if(weight>0)patch.push([id,weight]);
  }
  const lid=lidOuter.map((id,i)=>[id,13352+i,lidInner[i]].map(j=>side===0?j:mirrored(j)));
  // Validate canonical connectivity before touching anything: incompatible
  // topology should still get globe fitting, not arbitrary facial changes.
  const valid=lid.every(([a,b,c])=>skin.has(a)&&skin.has(b)&&skin.has(c)&&
   adj.get(b)?.has(a)&&adj.get(b)?.has(c));
  const layers=[];
  if(valid){
   const seen=new Set(lid.flat());let last=new Set(seen);
   for(let i=0;i<3;i++){
    const next=new Set();
    for(const id of last)for(const j of adj.get(id)||[])if(!seen.has(j))next.add(j);
    layers.push([...next].map(id=>[id,[...adj.get(id)].filter(j=>last.has(j)).map(j=>[
     j,1/Math.max(.0001,Math.hypot(...rest(id).map((v,k)=>v-rest(j)[k])))
    ])]));
    for(const id of next)seen.add(id);last=next;
   }
  }
  const upper=valid?lid.map(([id])=>smoothstep(2*(rest(id)[1]-box.center[1])/box.size[1],-.12,.22)):[];
  const upperDepth=valid?lid.map(([id])=>smoothstep(2*(rest(id)[1]-box.center[1])/box.size[1],.075,.145)):[];
  // Follow the skin graph outwards from the anterior rim, never through
  // its middle/posterior wall. This isolates the exterior mobile lids
  // and their transitions from the interior of the socket.
  const lowerFair=[],lowerPairs=[],upperSkin=[],upperFaces=[];let lowerSamples=[];
  if(valid){
   const blocked=new Set(lid.flatMap(([,b,c])=>[b,c])),distance=new Map(lid.map(([a])=>[a,0]));
   const queue=lid.map(([a])=>[a,0]);
   while(queue.length){
    queue.sort((a,b)=>b[1]-a[1]);const [id,d]=queue.pop();
    if(d!==distance.get(id))continue;
    for(const j of adj.get(id)||[]){
     if(blocked.has(j)||Math.sign(rest(j)[0])!==Math.sign(box.center[0]))continue;
     const nd=d+Math.hypot(...rest(id).map((v,k)=>v-rest(j)[k]));
     if(nd>.014||nd>=(distance.get(j)??Infinity))continue;
     distance.set(j,nd);queue.push([j,nd]);
    }
   }
   // The upper mobile lid is several exterior rows, not just the rim.
   // Select it in canonical space to avoid chasing the gender/eye morphs.
   for(const [id,d] of distance){
    const p=rest(id),u=2*Math.abs(p[0]-box.center[0])/box.size[0];
    const weight=smoothstep(p[1]-box.center[1],.001,.003)
     *(1-smoothstep(u,.68,1.04))*smoothstep(d,0,.0012)*(1-smoothstep(d,.0028,.0105));
    if(weight>0){
     const neighbors=[...adj.get(id)].map(j=>[j,1/Math.max(.0005,Math.hypot(...p.map((v,k)=>v-rest(j)[k])))]);
     upperSkin.push([id,d,weight,neighbors]);
    }
   }
   const upperIds=new Set(upperSkin.map(([id])=>id));
   for(const t of skinFaces)if(t.some(id=>upperIds.has(id)))upperFaces.push(t);
   const samples=lowerSamples=[...distance.keys()].filter(id=>{
    const p=rest(id);return p[1]<box.center[1]+.0015&&Math.abs(p[0]-box.center[0])<box.size[0]*.65;
   });
   for(const id of samples){
    const p=rest(id),d=distance.get(id),u=2*Math.abs(p[0]-box.center[0])/box.size[0];
    const lower=smoothstep(box.center[1]-p[1],.001,.003);
    const weight=lower*smoothstep(d,.0004,.0014)*(1-smoothstep(d,.006,.011))*(1-smoothstep(u,.72,1.15));
    if(weight>0)lowerFair.push([id,weight]);
   }
   // Compare candidate smoothing against the lower front surface only.
   // The intentional sharp rim and posterior wall are excluded.
   const edges=new Map(),sampleSet=new Set(samples);
   for(const t of skinFaces){
    if(!t.every(id=>{const p=rest(id);return sampleSet.has(id)&&
     p[1]<box.center[1]-.002&&p[1]>box.center[1]-.013&&
     Math.abs(p[0]-box.center[0])<.011&&p[2]>box.center[2]+.004;}))continue;
    for(let k=0;k<3;k++){
     const a=t[k],b=t[(k+1)%3],key=Math.min(a,b)+':'+Math.max(a,b);
     if(edges.has(key))lowerPairs.push([t,edges.get(key)]);else edges.set(key,t);
    }
   }
  }
  return {ids:vertexIds,triangles:groups[side],patch,lid:valid?lid:null,layers,upper,upperDepth,lowerFair,lowerSamples,lowerPairs,upperSkin,upperFaces};
 });
 const prepared={skull,neutralSpread,eyes};fits.set(rig,prepared);return prepared;
}
// Front surface depth at a projected eye point, evaluated on the actual
// morphed helper triangles (not a perfect sphere).
function frontDepth(triangles,x,y){
 let z=-Infinity;
 for(const [a,b,c] of triangles){
  const ux=b[0]-a[0],uy=b[1]-a[1],vx=c[0]-a[0],vy=c[1]-a[1],det=ux*vy-uy*vx;
  if(Math.abs(det)<1e-12)continue;
  const dx=x-a[0],dy=y-a[1],u=(dx*vy-dy*vx)/det,v=(ux*dy-uy*dx)/det;
  if(u>=-1e-6&&v>=-1e-6&&u+v<=1+1e-6)z=Math.max(z,a[2]+u*(b[2]-a[2])+v*(c[2]-a[2]));
 }
 return z;
}
// Pull the visible outer margin onto the 2 mm shell around the actual
// newly fitted globe (closest triangle, rather than a perfect sphere).
// Compress exterior clearance proportionally through the middle/posterior
// lip so the wall thins without folding over; blend into orbital skin.
function thinLid(eye,sample,offsets,affine,points,heightRatio,add){
 if(!eye.lid)return;
 const fitted=id=>new Vector3().fromArray(sample(id)).add(new Vector3().fromArray(offsets.get(id)||[0,0,0]));
 const surfaceTris=eye.triangles.map(t=>t.map(id=>affine(points.get(id))));
 const triangles=surfaceTris.map(t=>new Triangle(...t.map(p=>new Vector3().fromArray(p))));
 const center=new Vector3().fromArray(bounds([...points.values()].map(affine)).center);
 const nearest=new Vector3(),tmp=new Vector3(),deltas=new Map();
 function clearance(id){
  const p=fitted(id);let best=Infinity;
  for(const tri of triangles){
   tri.closestPointToPoint(p,tmp);const dist=p.distanceToSquared(tmp);
   if(dist<best){best=dist;nearest.copy(tmp);}
  }
  const direction=p.clone().sub(nearest);
  const outside=direction.dot(nearest.clone().sub(center))>0;
  return {direction,distance:outside?Math.sqrt(best):0};
 }
 for(let i=0;i<eye.lid.length;i++){
  const [outer,mid,inner]=eye.lid[i];
  const limit=(MathUtils.lerp(lidLimit,upperLidLimit,eye.upper[i])-.000005)*heightRatio;
  const front=clearance(outer),ratio=Math.min(1,limit/Math.max(limit,front.distance));
  for(const id of [outer,mid,inner]){
   const {direction,distance}=id===outer?front:clearance(id);
   const factor=distance>0?Math.min(ratio,limit/distance):1;
   deltas.set(id,direction.multiplyScalar(factor-1).toArray());
  }
  // Shortest clearance is not the visible front-to-back thickness on a
  // curved globe. Also constrain the projected upper wall where the
  // eyeball lies beneath the lid; preserve the posterior contact.
  if(eye.upperDepth[i]>0){
   const q=fitted(outer).add(new Vector3().fromArray(deltas.get(outer)));
   const z=frontDepth(surfaceTris,q.x,q.y),gap=q.z-z;
   const depthLimit=MathUtils.lerp(.003,.00145,eye.upperDepth[i])*heightRatio;
   if(Number.isFinite(z)&&gap>depthLimit){
    const ratio=1-Math.min(gap-depthLimit,.00035*heightRatio)/gap;
    for(const id of [outer,mid,inner]){
     const d=deltas.get(id),p=fitted(id).add(new Vector3().fromArray(d));
     const z=frontDepth(surfaceTris,p.x,p.y);
     if(Number.isFinite(z)&&p.z>z)d[2]-=(p.z-z)*(1-ratio);
    }
   }
  }
 }
 const falloff=[.65,.5,.4];
 for(let i=0;i<eye.layers.length;i++)for(const [id,neighbors] of eye.layers[i]){
  const delta=[0,0,0];let sum=0;
  for(const [j,w] of neighbors){const d=deltas.get(j);if(!d)continue;sum+=w;for(let k=0;k<3;k++)delta[k]+=w*d[k];}
  if(sum)deltas.set(id,delta.map(v=>v/sum*falloff[i]));
 }
 for(const [id,delta] of deltas)add(id,delta);
 // Fair only the outer lower-lid depth, keeping the rim and XY positions
 // fixed. Local curved fits remove the narrow secondary ridge without
 // flattening the entire cheek or tangent to the eye opening.
 const {lowerSamples,lowerFair,lowerPairs}=eye;
 if(!lowerFair.length||lowerPairs.length<10)return;
 const input=new Float64Array(3*(Math.max(...lowerSamples)+1));
 for(const id of lowerSamples)fitted(id).toArray(input,id*3);
 const normals=(correction,weight)=>new Map([...new Set(lowerPairs.flat())].map(t=>{
  const [a,b,c]=t.map(id=>new Vector3().fromArray(input,3*id).add(new Vector3(0,0,(correction.get(id)||0)*weight)));
  return [t,b.sub(a).cross(c.sub(a)).normalize()];
 }));
 const reference=normals(new Map(),0);
 function roughness(candidate){
  let error=0;
  for(const [a,b] of lowerPairs){
   const u=candidate.get(a),v=candidate.get(b);
   if(u.dot(reference.get(a))<=0||v.dot(reference.get(b))<=0)return Infinity;
   error+=1-clamp(u.dot(v),-1,1);
  }
  return error;
 }
 let best=roughness(reference),selected=null,amount=0;
 for(const radius of [.0045,.0055,.0065]){
  const correction=new Map();
  for(const [id,weight] of lowerFair){
   const value=fitFacePatch(input,id,lowerSamples,radius*heightRatio,0,1);
   if(value!==null)correction.set(id,weight*clamp(.9*value,-.00065*heightRatio,.00065*heightRatio));
  }
  for(const strength of [.5,1]){
   const cost=roughness(normals(correction,strength));
   if(cost<best){best=cost;selected=correction;amount=strength;}
  }
 }
 if(selected)for(const [id,d] of selected)add(id,[0,0,amount*d]);
 // Bring the raised mobile upper lid back toward the globe, independently
 // of lower-lid fairing. Keep the established rim and the lower skin fixed.
 // A widening allowance and a gradual fade into the orbital skin avoid a
 // step at the upper crease.
 let upperCorrection=new Map();
 for(const [id,d,weight] of eye.upperSkin){
  const p=fitted(id),z=frontDepth(surfaceTris,p.x,p.y);
  if(!Number.isFinite(z))continue;
  const allowance=.00155*heightRatio+.22*d;
  const excess=p.z-z-allowance;
  if(excess>0)upperCorrection.set(id,-weight*Math.min(excess,.0024*heightRatio));
 }
 // Fair the displacement field along the mesh before applying it;
 // the mobile lid and crease should not acquire a new hard ridge.
 for(let pass=0;pass<2;pass++){
  const next=new Map();
  for(const [id,,,neighbors] of eye.upperSkin){
   const d=upperCorrection.get(id)||0;
   let sum=0,weight=0;
   for(const [j,w] of neighbors){sum+=(upperCorrection.get(j)||0)*w;weight+=w;}
   next.set(id,.65*d+.35*sum/weight);
  }
  upperCorrection=next;
 }
 // At large eye-opening morphs some upper-lid triangles are nearly edge-on.
 // Back off the correction only as needed to preserve their orientation.
 const cross=(a,b,c)=>b.clone().sub(a).cross(c.clone().sub(a)).normalize();
 const faces=eye.upperFaces.map(t=>{
  const p=t.map(fitted),rawNormal=cross(...t.map(id=>new Vector3().fromArray(sample(id))));
  return {t,p,rawNormal,before:cross(...p)};
 });
 for(const amount of [1,.8,.6,.4,.2]){
  if(faces.some(({t,p,rawNormal,before})=>{
   const n=cross(...p.map((q,i)=>q.clone().add(new Vector3(0,0,amount*(upperCorrection.get(t[i])||0)))));
   return n.dot(before)<=.1||n.dot(rawNormal)<Math.min(.12,before.dot(rawNormal));
  }))continue;
  for(const [id,d] of upperCorrection)add(id,[0,0,amount*d]);
  break;
 }
}
// Wrap the native morph evaluator, including canonical helper IDs and eye
// bone pivots. Imported rigs deliberately have no HM08 eye mesh metadata.
export function fitEyeSize(rig,deform,{thinLids=true}={}){
 const prep=prepare(rig);
 if(!prep)return deform;
 const point=new Vector3(),sample=id=>deform(point.fromArray(rig.base,3*id),id).toArray();
 const skullRatio=spread(prep.skull.map(sample))/prep.neutralSpread;
 const sizeFactor=1+.25*(clamp(skullRatio,.65,1.45)-1);
 // The app normalizes the neutral HM08 height to 1.7 m.
 const heightRatio=rig.baseHeight/1.7;
 if(!Number.isFinite(heightRatio)||heightRatio<=0)return deform;
 const desired=target.map(v=>v*heightRatio*sizeFactor);
 const offsets=new Map();
 function add(id,d,weight=1){
  const old=offsets.get(id)||[0,0,0];
  offsets.set(id,d.map((v,k)=>old[k]+v*weight));
 }
 for(const eye of prep.eyes){
  const points=new Map(eye.ids.map(id=>[id,sample(id)])),box=bounds([...points.values()]);
  if(box.size.some(v=>v<1e-5))continue;
  const scale=desired.map((v,k)=>v/box.size[k]);
  // Keep the socket's morphed X/Y centre and the anterior pole in place.
  const anchor=[box.center[0],box.center[1],box.max[2]];
  const affine=p=>p.map((v,k)=>anchor[k]+(v-anchor[k])*scale[k]);
  const diff=(a,b)=>a.map((v,k)=>v-b[k]);
  const tris=eye.triangles.map(t=>t.map(id=>points.get(id)));
  for(const [id,p] of points)add(id,diff(affine(p),p));
  for(const [id,weight] of eye.patch){
   const p=sample(id),a=affine(p);
   // Keep the central aperture's X/Y shape; compress toward the outer
   // silhouette only as needed. Preserve its clearance to the new globe by
   // comparing front surface depth at the old and remapped positions.
   const r=Math.hypot(...p.slice(0,2).map((v,k)=>2*(v-anchor[k])/box.size[k]));
   const preserve=smoothstep(Math.min(scale[0],scale[1]),.78,.83);
   const edge=smoothstep(r,.38+.24*preserve,.66+.26*preserve);
   const q=[p[0]+edge*(a[0]-p[0]),p[1]+edge*(a[1]-p[1]),a[2]];
   const cutoff=.72+.20*preserve;
   if(r<cutoff){
    const before=frontDepth(tris,p[0],p[1]);
    const after=frontDepth(tris,anchor[0]+(q[0]-anchor[0])/scale[0],anchor[1]+(q[1]-anchor[1])/scale[1]);
    if(Number.isFinite(before)&&Number.isFinite(after)){
     const depth=anchor[2]+(after-anchor[2])*scale[2]-before;
     q[2]=MathUtils.lerp(p[2]+depth,a[2],smoothstep(r,.50+.15*preserve,cutoff));
     // Limit the correction away from the affine fit; fine inner-corner
     // triangles must not turn over as the globe shrinks.
     q[2]=a[2]+clamp(q[2]-a[2],-.00065,.00065);
    }
   }
   add(id,diff(q,p),weight);
  }
  if(thinLids)thinLid(eye,sample,offsets,affine,points,heightRatio,add);
  // Shift the rotation centre with the resized globe so gaze still pivots
  // inside the eye. Use the actual morphed side, not the Gender setting.
  for(const p of rig.pivots||[]){
   const name=p.bone.userData.name||p.bone.name;
   if(!/^eye[._][LR]$/i.test(name))continue;
   const id=rig.count+p.index,xyz=deform(p.world.clone(),id).toArray();
   if(Math.sign(xyz[0])!==Math.sign(anchor[0]))continue;
   add(id,diff(affine(xyz),xyz));
  }
 }
 return (p,id)=>{
  const q=deform(p,id),d=offsets.get(id);
  if(d){q.x+=d[0];q.y+=d[1];q.z+=d[2];}
  return q;
 };
}
