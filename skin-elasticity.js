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
