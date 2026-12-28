// Reversible body deletion for fitted trousers. Keep vertex IDs, skin weights
// and morph data intact; replace only triangle indices/material groups.
import * as T from 'three';
import {smoothSkinNormals} from './appearance.js';

export function restoreGarmentMask(rig){
 if(!rig?.garmentMask)return;
 const g=rig.mesh.geometry,{index,groups}=rig.garmentMask;
 g.setIndex(index);g.groups=groups;rig.garmentMask=null;
 smoothSkinNormals(g);rig.mesh.boundingBox=null;rig.mesh.boundingSphere=null;
}
export function applyGarmentMask(rig,masks){
 if(!masks.length)return 0;
 if(rig.garmentMask)throw Error('Restore the previous clothing mask first.');
 const g=rig.mesh.geometry,index=g.index,groups=g.groups.map(group=>({...group})),ids=rig.indices,base=rig.original;
 for(const mask of masks)if(!Number.isFinite(mask?.minY)||!Number.isFinite(mask?.maxY)||mask.minY>=mask.maxY||mask.minY<-.82||mask.maxY>.2)throw Error('Invalid clothing body mask.');
 const id=v=>ids[v]??'extension'+v;
 const key=(a,b)=>[id(a),id(b)].sort().join(':');
 const hidden=v=>v*3+2<base.length&&Math.abs(base[3*v])<.32&&masks.some(m=>base[3*v+1]>m.minY&&base[3*v+1]<m.maxY);
 const kept=[],newGroups=[],edges=new Map(),removed=new Set();
 let gi=0,dropped=0;
 for(let i=0;i<index.count;i+=3){
  const f=[index.getX(i),index.getX(i+1),index.getX(i+2)],drop=f.every(hidden);
  for(let j=0;j<3;j++){
   const a=f[j],b=f[(j+1)%3],k=key(a,b);
   if(drop)removed.add(k);else if(edges.has(k))edges.set(k,null);else edges.set(k,[a,b]);
  }
  if(drop){dropped++;continue;}
  while(gi+1<groups.length&&i>=groups[gi].start+groups[gi].count)gi++;
  const materialIndex=groups[gi]?.materialIndex||0;
  if(newGroups.at(-1)?.materialIndex!==materialIndex)newGroups.push({start:kept.length,count:0,materialIndex});
  kept.push(...f);newGroups.at(-1).count+=3;
 }
 if(!dropped)return 0;
 // Cap only the new openings. Follow welded HM08 IDs across UV seams,
 // reverse the retained boundary winding, and keep the cap inside clothing.
 const boundary=[...edges].filter(([k,pair])=>pair&&removed.has(k)).map(([,pair])=>pair);
 const next=new Map();
 for(const [a,b] of boundary){
  if(next.has(id(b)))throw Error('Clothing cut has a branching boundary.');
  next.set(id(b),a);
 }
 const start=kept.length;
 while(next.size){
  const first=next.keys().next().value,loop=[];let current=first;
  do{
   const v=next.get(current);
   if(v===undefined)throw Error('Clothing cut has an open boundary.');
   next.delete(current);loop.push(v);current=id(v);
  }while(current!==first);
  if(loop.length<3)throw Error('Degenerate clothing boundary.');
  let cap=null;
  // A non-horizontal edge loop is projected onto XZ; try alternate
  // starting points to avoid reusing an internal retained body edge.
  for(let shift=0;shift<loop.length&&!cap;shift++){
   const ring=loop.slice(shift).concat(loop.slice(0,shift));
   const contour=ring.map(v=>new T.Vector2(base[3*v],base[3*v+2]));
   const area=T.ShapeUtils.area(contour),tris=T.ShapeUtils.triangulateShape(contour,[]);
   if(Math.abs(area)<1e-10||tris.length!==ring.length-2||tris.some(tri=>tri.some((a,k)=>{
    const edge=key(ring[a],ring[tri[(k+1)%3]]);return edges.has(edge)&&(!edges.get(edge)||!removed.has(edge));
   })))continue;
   cap=tris.flatMap(tri=>{
    const [a,b,c]=tri.map(v=>contour[v]),positive=(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x)>0;
    if(positive!==(area>0))tri.reverse();
    return tri.map(v=>ring[v]);
   });
  }
  if(!cap)throw Error('Could not cap a clothing cut. Disable body masking or adjust the cut.');
  kept.push(...cap);
 }
 if(kept.length>start)newGroups.push({start,count:kept.length-start,materialIndex:0});
 // Commit only after successful closure of all boundaries.
 rig.garmentMask={index,groups,used:new Set(kept),dropped};
 g.setIndex(kept);g.groups=newGroups;smoothSkinNormals(g);
 rig.mesh.boundingBox=null;rig.mesh.boundingSphere=null;
 return dropped;
}
