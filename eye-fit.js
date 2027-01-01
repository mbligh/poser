// Anatomical HM08 eye sizing in canonical rest space (metres).
// The eye helpers are separate closed meshes; the surrounding lids retain
// their native topology and facial morphs.
import {Vector3,Triangle,MathUtils} from 'three';

const {smoothstep,clamp}=MathUtils;
const fits=new WeakMap();
const target=[.0242,.0242,.0244]; // adult horizontal, vertical, AP dimensions
const lidLimit=.002; // human-scale outer margin clearance to the globe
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
 const skin=new Set(),adj=new Map(),groups=[[],[]],ids=[new Set(),new Set()];
 const rest=id=>Array.from(base.subarray(3*id,3*id+3));
 for(const group of restGroups)for(let i=group.start;i<group.start+group.count;i+=3){
  const tri=[0,1,2].map(k=>indices[restIndex.getX(i+k)]);
  if(group.materialIndex===1){
   const side=base[3*tri[0]]>0?0:1;
   groups[side].push(tri);tri.forEach(id=>ids[side].add(id));
  }else for(let k=0;k<3;k++){
   const id=tri[k];skin.add(id);
   if(!adj.has(id))adj.set(id,new Set());
   adj.get(id).add(tri[(k+1)%3]);adj.get(id).add(tri[(k+2)%3]);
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
  return {ids:vertexIds,triangles:groups[side],patch,lid:valid?lid:null,layers};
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
 const triangles=eye.triangles.map(t=>new Triangle(...t.map(id=>new Vector3().fromArray(affine(points.get(id))))));
 const center=new Vector3().fromArray(bounds([...points.values()].map(affine)).center);
 const limit=(lidLimit-.000005)*heightRatio,nearest=new Vector3(),tmp=new Vector3(),deltas=new Map();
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
 for(const [outer,mid,inner] of eye.lid){
  const front=clearance(outer),ratio=Math.min(1,limit/Math.max(limit,front.distance));
  for(const id of [outer,mid,inner]){
   const {direction,distance}=id===outer?front:clearance(id);
   const factor=distance>0?Math.min(ratio,limit/distance):1;
   deltas.set(id,direction.multiplyScalar(factor-1).toArray());
  }
 }
 const falloff=[.65,.5,.4];
 for(let i=0;i<eye.layers.length;i++)for(const [id,neighbors] of eye.layers[i]){
  const delta=[0,0,0];let sum=0;
  for(const [j,w] of neighbors){const d=deltas.get(j);if(!d)continue;sum+=w;for(let k=0;k<3;k++)delta[k]+=w*d[k];}
  if(sum)deltas.set(id,delta.map(v=>v/sum*falloff[i]));
 }
 for(const [id,delta] of deltas)add(id,delta);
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
