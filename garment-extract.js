// Experimental extraction of sculpted trousers from a neutral Biped GLB.
// The output is a regular HM08 vertex mapping + OBJ, not a second skeleton.
// Source geometry stays in the browser; no model or texture is bundled.
import * as T from 'three';
import {detectRigAdapter} from './rig-adapter.js';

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

// Clip triangles rather than selecting their centroids: this retains the
// exact upper/hem cross sections, including edges crossing the cut planes.
function clip(poly,axis,value,sign){
 const out=[];
 for(let i=0;i<poly.length;i++){
  const a=poly[i],b=poly[(i+1)%poly.length],da=sign*(a[axis]-value),db=sign*(b[axis]-value);
  if(da>=0)out.push(a);
  if((da<0&&db>0)||(da>0&&db<0))out.push(a.clone().lerp(b,da/(da-db)));
 }
 return out;
}
export function clippedTrousers(model,{waist=97,hem=-4}={}){
 if(!Number.isFinite(waist)||!Number.isFinite(hem)||waist<75||waist>120||hem< -10||hem>30)throw Error('Invalid trouser cut limits.');
 model.updateMatrixWorld(true);
 const adapter=detectRigAdapter(model);
 if(!adapter)throw Error('The source GLB needs a supported Biped humanoid skeleton.');
 const bones=new Map([...adapter.byBone].map(([b,j])=>[j.id,b]));
 const l=legs(id=>bones.get(id).getWorldPosition(new T.Vector3()));
 const hip=mid(l,'hip'),knee=mid(l,'knee'),ankle=mid(l,'ankle'),span=hip.y-ankle.y;
 if(!(span>0&&ankle.y<knee.y&&knee.y<hip.y))throw Error('Use a neutral standing Biped source model.');
 const top=ankle.y+span*waist/100,bottom=ankle.y+span*hem/100;
 // Reject hands or other distant geometry: use a lateral crop around the
 // source legs. In the neutral pose the trouser surface is near the hips.
 const center=hip.x,width=Math.max(Math.abs(l.L.hip.x-center),Math.abs(l.R.hip.x-center),Math.abs(l.L.ankle.x-center),Math.abs(l.R.ankle.x-center))+span*.17;
 // Weld positional seams at a model-relative tolerance.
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
   let p=tri.map(v=>raw[v]);
   p=clip(clip(clip(clip(p,'y',bottom,1),'y',top,-1),'x',center-width,1),'x',center+width,-1);
   for(let k=2;k<p.length;k++){
    if(new T.Triangle(p[0],p[k-1],p[k]).getArea()<tol*tol)continue;
    const f=[vertex(p[0]),vertex(p[k-1]),vertex(p[k])],key=f.slice().sort((a,b)=>a-b).join(',');
    if(new Set(f).size===3&&!seen.has(key)){seen.add(key);faces.push(f);}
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
 const main=[...counts].sort((a,b)=>b[1]-a[1])[0][0],kept=faces.filter(f=>find(f[0])===main);
 const remap=new Map(),vertices=[];
 let triangles=kept.map(f=>f.map(i=>{if(!remap.has(i)){remap.set(i,vertices.length);vertices.push(points[i]);}return remap.get(i);}));
 // One conforming linear refinement for coarse sources: preserve the
 // existing sculpt exactly while adding samples for nonlinear fitting.
 if(triangles.length<5000){
  const midpoints=new Map(),midpoint=(a,b)=>{
   const k=Math.min(a,b)+':'+Math.max(a,b);
   if(!midpoints.has(k)){midpoints.set(k,vertices.length);vertices.push(average(vertices[a],vertices[b]));}
   return midpoints.get(k);
  };
  triangles=triangles.flatMap(([a,b,c])=>{
   const ab=midpoint(a,b),bc=midpoint(b,c),ca=midpoint(c,a);
   return [[a,ab,ca],[ab,b,bc],[ca,bc,c],[ab,bc,ca]];
  });
 }
 if(triangles.length<40)throw Error('The extracted garment is too small.');
 return {vertices,triangles,legs:l,top,bottom,span,hip,knee,ankle};
}

// Match the source knee and crotch heights, not just total body height.
// Separate stance correction for each leg is blended out above the crotch,
// so the connected pelvis does not split down the middle.
export function fitTrousers(extracted,rig){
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
 const pos=[],maps=[],nearest=new T.Vector3(),q=new T.Vector3(),bary=new T.Vector3(),delta=new T.Vector3();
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
    const gap=y>targetCrotch+.035?.018:.012;
    if(exit<.24&&radius<exit+gap)fitted.copy(center).addScaledVector(ray.direction,exit+gap);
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
  if(signed<.004)fitted.addScaledVector(best.normal,.004-signed);
  best.tri.getBarycoord(nearest,bary);
  delta.subVectors(fitted,nearest).multiplyScalar(10);
  maps.push([...best.ids,...bary.toArray(),...delta.toArray()]);
  pos.push(fitted);
 }
 // Existing garment loader creates a matching lining and closes cut edges.
 // OBJ coordinates are kept in the usual MakeHuman decimetre convention.
 const fmt=x=>Number(x.toFixed(7));
 const mapping=['basemesh hm08','verts',...maps.map(m=>m.map(fmt).join(' '))].join('\n');
 const obj=[...pos.map(p=>'v '+p.toArray().map(x=>fmt(x*10)).join(' ')),...triangles.map(f=>'f '+f.map(i=>i+1).join(' '))].join('\n');
 return {mapping,obj,extracted:'biped-trousers-v1',color:0x555b60,
  bodyMask:{minY:hemY+.035,maxY:waistY-.018},hideBody:true};
}
