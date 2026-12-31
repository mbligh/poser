// The offline plan lists unique HM08 edges, plus sampled midpoint muscle
// residuals. Refine UV corners independently while sharing geometric IDs.
import {MathUtils} from 'three';
import {pectoralSample,pectoralStrength} from './pectoral-shape.js';
import {abdominalSample,abdominalWeights,abdominalProfiles} from './anatomical-shape.js';

export function detailedTopology(rig,rows){
 const {indices,restIndex,restGroups,base}=rig,attrs=rig.mesh.geometry.attributes;
 const uv=Array.from({length:attrs.uv.count},(_,i)=>[attrs.uv.getX(i),attrs.uv.getY(i)]);
 const refs=[],weights=[],offsets=[],faces=[],faceUV=[],refined=[],vertexIds=new Map(),edges=new Map(),uvEdges=new Map();
 const key=(a,b)=>Math.min(a,b)+':'+Math.max(a,b);
 function vertex(id){
  if(!vertexIds.has(id)){
   vertexIds.set(id,refs.length);
   refs.push([id,id,id]);weights.push([1,0,0]);offsets.push([0,0,0]);
  }
  return vertexIds.get(id);
 }
 // Pre-create all skin vertices in canonical ID order for stable mapping.
 for(const id of new Set(indices))vertex(id);
 if(!rows.length||rows.length%8)throw Error('Invalid HM08 detail plan');
 for(let i=0;i<rows.length;i+=8){
  const a=rows[i],b=rows[i+1];
  if(a===b||!vertexIds.has(a)||!vertexIds.has(b)||edges.has(key(a,b)))throw Error('HM08 detail plan does not match body');
  const id=refs.length;edges.set(key(a,b),id);
  refs.push([a,b,a]);weights.push([.5,.5,0]);offsets.push([0,0,0]);
  const x=(base[3*a]+base[3*b])/2,y=(base[3*a+1]+base[3*b+1])/2,z=(base[3*a+2]+base[3*b+2])/2;
  const [low,high]=abdominalSample(x,y,z),[pl,ph]=abdominalProfiles(rig);
  const midpoint=[low*x*2.5,0,low,high*x*2.5,0,high];
  const residual=midpoint.map((v,k)=>v-((k<3?pl:ph)[3*a+k%3]+(k<3?pl:ph)[3*b+k%3])/2);
  const pec=pectoralSample(x,y,z)-(pectoralSample(...base.subarray(3*a,3*a+3))+pectoralSample(...base.subarray(3*b,3*b+3)))/2;
  refined.push({id,y,pec,bulk:Array.from(rows.subarray(i+2,i+5),x=>x/1e5),limb:Array.from(rows.subarray(i+5,i+8),x=>x/1e5),abs:residual});
 }
 function midpoint(a,b){
  const id=edges.get(key(indices[a],indices[b]));
  if(id===undefined)return null;
  const k=key(a,b);
  if(!uvEdges.has(k)){uvEdges.set(k,uv.length);uv.push([(uv[a][0]+uv[b][0])/2,(uv[a][1]+uv[b][1])/2]);}
  return [id,uvEdges.get(k)];
 }
 function triangle(a,b,c){faces.push([a[0],b[0],c[0]]);faceUV.push([a[1],b[1],c[1]]);}
 for(const group of restGroups.filter(g=>g.materialIndex!==1))for(let i=group.start;i<group.start+group.count;i+=3){
  const corners=[restIndex.getX(i),restIndex.getX(i+1),restIndex.getX(i+2)];
  const v=corners.map(c=>[vertex(indices[c]),c]),m=corners.map((c,k)=>midpoint(c,corners[(k+1)%3]));
  const n=m.filter(Boolean).length;
  if(!n){triangle(...v);continue;}
  if(n===3){
   triangle(v[0],m[0],m[2]);triangle(m[0],v[1],m[1]);triangle(m[2],m[1],v[2]);triangle(...m);continue;
  }
  // Rotate the triangle into the corresponding split case without reversing winding.
  const k=n===1?m.findIndex(Boolean):((m.findIndex(x=>!x)+1)%3);
  const [a,b,c]=[v[k],v[(k+1)%3],v[(k+2)%3]],ab=m[k],bc=m[(k+1)%3];
  if(n===1){triangle(a,ab,c);triangle(ab,b,c);}
  else{triangle(ab,b,bc);triangle(a,ab,c);triangle(ab,bc,c);}
 }
 return {refs,weights,offsets,scales:[[0,0,1],[0,0,1],[0,0,1]],faces,faceUV,uv,refined};
}

// Existing shape and detail fields are interpolated using the same canonical
// edges. Add ONLY their analytic residuals, avoiding duplicate muscle bulk.
export function refineMuscles(coords,rig,refined){
 const [gender,build,muscle,stature,age,hero,ears,abs=0]=(rig.values||[50,50,50,50,0,0,0,0]).map(v=>v/100);
 const [lean,strong]=abdominalWeights(build,muscle,abs);
 const layer=(rig.muscleLayer||0)/100*.8*(1-.7*MathUtils.smoothstep(build,.5,1))*(.85+.15*gender)*(1-(rig.elasticity||0)/100);
 for(const {id,y,pec,bulk,limb,abs:profile} of refined){
  const shoulder=MathUtils.smoothstep(y,0,.42)*(1-MathUtils.smoothstep(y,.51,.68));
  for(let k=0;k<3;k++){
   const delta=(2*muscle-1)*bulk[k]+layer*limb[k]+lean*profile[k]+strong*profile[k+3]
    +(k===2?pectoralStrength(muscle)*pec:0);
   coords[3*id+k]+=delta*(1+hero*shoulder*(k===0?.19:k===2?.10:0));
  }
 }
}
