// Real geometry for the posed preview and STL, independent of the editable rig.
import * as T from 'three';

function geometry(points,indices){
 const g=new T.BufferGeometry();
 g.setAttribute('position',new T.Float32BufferAttribute(points,3));
 g.setIndex(new T.BufferAttribute(Uint32Array.from(indices),1));
 g.computeVertexNormals();g.computeBoundingBox();g.computeBoundingSphere();
 return g;
}

// Loop subdivision: use one stencil for each vertex/edge, and apply it to
// all parallel attribute layers (outer shell, liner, reference coordinates).
// Boundary edges use the standard boundary rule. Nonmanifold edges are
// retained as boundaries rather than producing invalid cross-surface joins.
function subdivide(layers,triangles,levels,cornerUV=null){
 for(let pass=0;pass<levels;pass++){
  const n=layers[0].length/3,edges=new Map(),neighbors=Array.from({length:n},()=>[]),boundary=Array.from({length:n},()=>[]);
  const key=(a,b)=>Math.min(a,b)*n+Math.max(a,b);
  function edge(a,b,c){
   const k=key(a,b),e=edges.get(k);
   if(e){e.opposite.push(c);return;}
   edges.set(k,{a,b,id:n+edges.size,opposite:[c]});neighbors[a].push(b);neighbors[b].push(a);
  }
  for(let i=0;i<triangles.length;i+=3){const a=triangles[i],b=triangles[i+1],c=triangles[i+2];edge(a,b,c);edge(b,c,a);edge(c,a,b);}
  for(const e of edges.values())if(e.opposite.length!==2){boundary[e.a].push(e.b);boundary[e.b].push(e.a);}
  layers=layers.map(src=>{
   const dst=new Float32Array((n+edges.size)*3);
   for(let i=0;i<n;i++){
    const ns=neighbors[i],rim=boundary[i],k=ns.length;
    const beta=k===3?3/16:k?3/(8*k):0;
    for(let d=0;d<3;d++){
     let value=src[3*i+d];
     if(rim.length===2)value=.75*value+.125*(src[3*rim[0]+d]+src[3*rim[1]+d]);
     else if(!rim.length&&k>=3){value*=1-k*beta;for(const j of ns)value+=beta*src[3*j+d];}
     dst[3*i+d]=value;
    }
   }
   for(const {a,b,id,opposite} of edges.values()){
    for(let d=0;d<3;d++)dst[3*id+d]=opposite.length===2?
      .375*(src[3*a+d]+src[3*b+d])+.125*(src[3*opposite[0]+d]+src[3*opposite[1]+d]):
      .5*(src[3*a+d]+src[3*b+d]);
   }
   return dst;
  });
  const next=new Uint32Array(triangles.length*4);let j=0;
  for(let i=0;i<triangles.length;i+=3){
   const a=triangles[i],b=triangles[i+1],c=triangles[i+2],ab=edges.get(key(a,b)).id,bc=edges.get(key(b,c)).id,ca=edges.get(key(c,a)).id;
   next.set([a,ab,ca,b,bc,ab,c,ca,bc,ab,bc,ca],j);j+=12;
  }
  if(cornerUV){
   // Face-varying UV interpolation preserves texture seams while the
   // positions use the welded Loop stencil above. Same child-face order.
   const uv=new Float32Array(cornerUV.length*4);
   for(let i=0,k=0;i<cornerUV.length;i+=6,k+=24){
    const [ax,ay,bx,by,cx,cy]=cornerUV.subarray(i,i+6),abx=(ax+bx)/2,aby=(ay+by)/2,bcx=(bx+cx)/2,bcy=(by+cy)/2,cax=(cx+ax)/2,cay=(cy+ay)/2;
    uv.set([ax,ay,abx,aby,cax,cay,bx,by,bcx,bcy,abx,aby,cx,cy,cax,cay,bcx,bcy,abx,aby,bcx,bcy,cax,cay],k);
   }
   cornerUV=uv;
  }
  triangles=next;
 }
 return {layers,triangles,cornerUV};
}

// Weld duplicated UV/normal seam vertices using their rest coordinates,
// not the posed surface (which can contain unrelated, touching body parts).
export function smoothBody(mesh,posed,level,withUV=false,reference=null){
 if(!level)return geometry(posed,mesh.geometry.index?.array||Array.from({length:posed.length/3},(_,i)=>i));
 const ref=reference||mesh.geometry.attributes.position,n=ref.count,remap=new Uint32Array(n),lookup=new Map(),points=[];
 const input=mesh.geometry.index?.array||remap.map((_,i)=>i);
 const used=new Set(input);
 for(let i=0;i<n;i++){
  if(!used.has(i))continue;
  const key=[ref.getX(i),ref.getY(i),ref.getZ(i)].map(v=>Math.round(v*1e6)).join(',');
  if(!lookup.has(key)){lookup.set(key,points.length/3);points.push(posed[3*i],posed[3*i+1],posed[3*i+2]);}
  remap[i]=lookup.get(key);
 }
 const triangles=[],uv=withUV?mesh.geometry.attributes.uv:null,cornerUV=[],groups=[];
 let groupIndex=0;
 for(let i=0;i<input.length;i+=3){
  const a=remap[input[i]],b=remap[input[i+1]],c=remap[input[i+2]];
  if(a===b||b===c||a===c)continue;
  if(uv){
   const source=mesh.geometry.groups;while(groupIndex+1<source.length&&i>=source[groupIndex].start+source[groupIndex].count)groupIndex++;
   const materialIndex=source[groupIndex]?.materialIndex||0,prior=groups.at(-1);
   if(prior?.materialIndex===materialIndex)prior.count+=3;else groups.push({start:triangles.length,count:3,materialIndex});
   for(let j=i;j<i+3;j++)cornerUV.push(uv.getX(input[j]),uv.getY(input[j]));
  }
  triangles.push(a,b,c);
 }
 const sub=subdivide([Float32Array.from(points)],Uint32Array.from(triangles),level,uv?Float32Array.from(cornerUV):null);
 // Keep the nominal human height and sole/head extrema despite the small
 // shrinkage inherent to subdivision; preserve existing scale readouts.
 const out=sub.layers[0];
 let lo=Infinity,hi=-Infinity,newLo=Infinity,newHi=-Infinity;
 for(let i=1;i<points.length;i+=3){lo=Math.min(lo,points[i]);hi=Math.max(hi,points[i]);}
 for(let i=1;i<out.length;i+=3){newLo=Math.min(newLo,out[i]);newHi=Math.max(newHi,out[i]);}
 if(newHi>newLo)for(let i=1;i<out.length;i+=3)out[i]=lo+(out[i]-newLo)*(hi-lo)/(newHi-newLo);
 const g=geometry(out,sub.triangles);
 if(!uv)return g;
 // Only the textured preview requires per-corner UVs. Keep the exact
 // welded normals/positions and triangle order; raw STL stays indexed.
 const rendered=g.toNonIndexed();g.dispose();
 rendered.setAttribute('uv',new T.Float32BufferAttribute(sub.cornerUV,2));
 for(const group of groups)rendered.addGroup(group.start*4**level,group.count*4**level,group.materialIndex);
 return rendered;
}

export const foldDefaults={depth:16,size:100,density:4,texture:2,stiffness:35};
export function foldSettings(values){
 const r={...foldDefaults};
 for(const [name,min,max] of [['depth',0,40],['size',40,200],['density',1,8],['texture',0,10],['stiffness',0,100]])
  if(Number.isFinite(values?.[name]))r[name]=T.MathUtils.clamp(values[name],min,max);
 return r;
}
export const hasFolds=cut=>['Shirt','Trousers','Boots','Leather armour','Cloak'].includes(cut);
const bell=(x,center,width)=>Math.exp(-Math.pow((x-center)/width,2));
const clamp01=x=>T.MathUtils.clamp(x,0,1);

// Directional, irregular fabric ridges rather than uniform noise. Reference
// coordinates are independent of the pose, so wrinkles remain anchored to
// the garment as the character moves. Joint flexion strengthens compressed
// zones around the knee and shoulder. These are procedural approximations,
// not cloth dynamics or collision simulation.
function foldValue(cut,x,y,z,f,pose){
 const side=x<0?'R':'L',a=Math.abs(x),s=f.size/100,frequency=f.density/4/s;
 const stiff=f.stiffness/100,sharp=1.5+2.5*stiff;
 const ridge=(phase)=>Math.pow(.5+.5*Math.sin(phase),sharp);
 const twist=Math.sin(14*x+5*z)*.9+Math.sin(23*z-7*y)*.7;
 const h=(axis,rate,phase=0)=>ridge(axis*rate*frequency+twist+phase);
 let amount=0;
 if(cut==='Trousers'){
  const knee=clamp01(Math.abs(pose['lowerleg01.'+side]?.[2]||0)/100);
  const hip=clamp01(Math.abs(pose['upperleg01.'+side]?.[2]||0)/90);
  // Broad diagonal creases under the hip and concentrated transverse knee
  // and ankle folds. Compression is strongest behind a flexed knee.
  const behind=clamp01(.5-z*4);
  amount=.8*bell(y,.03,.13)*h(y+.45*a,78)
   +(.48+knee*(.8+.85*behind))*bell(y,-.36,.105)*h(y+.17*a,125,2)
   +.65*bell(y,-.60,.09)*h(y-.3*a,115,1)
   +.25*hip*bell(y,-.05,.17)*h(y-.5*a,88);
 }else if(cut==='Shirt'||cut==='Leather armour'){
  const shoulder=pose['upperarm01.'+side]||[0,0,0],bend=clamp01(Math.hypot(...shoulder)/90);
  const sleeve=clamp01((a-.17)/.15);
  amount=.85*bell(y,.16,.11)*h(y+.45*a,91)
   +(.45+.65*bend)*bell(y,.39,.12)*bell(a,.17,.10)*h(y-a*.85,110,2)
   +.30*bell(a,.07,.12)*h(x+.2*y,68,1)*bell(y,.31,.17)
   +.55*sleeve*h(y+a*.50,115);
  if(cut==='Leather armour')amount*=.45;
 }else if(cut==='Boots'){
  amount=.52*bell(y,-.65,.08)*h(y+.3*a,125)+.28*bell(y,-.77,.04)*h(y,135);
 }else if(cut==='Cloak'){
  amount=.42*clamp01((.52-y)*2)*h(x+.12*Math.sin(y*6),88)+.22*h(x+.3*y,70);
 }
 // Outward relief only, to avoid cutting into the fitted body. Fine weave is
 // intentionally geometric and subdued, scaled in life-size model mm.
 const fine=.5+.25*Math.sin((x+.4*y)*270/s)*Math.sin((z-.6*y)*310/s);
 return (f.depth*.001*amount*(1-.35*stiff)+f.texture*.001*fine);
}

export function detailedGarment(mesh,posed,level,cut,settings,pose,worldScale,hair=null){
 const {n,triangles:source,shell,reference}=mesh.userData.detailSurface;
 const layers=[posed.slice(0,n*3),reference];
 if(shell)layers.push(posed.slice(n*3,n*6));
 let map=null,cornerUV=null;
 if(hair?.strength>0&&mesh.userData.printHairGeometry){
  map=hairReliefMap(mesh.material,hair.cache);
  if(map){
   const render=mesh.geometry,uv=render.attributes.uv;
   cornerUV=new Float32Array(source.length*2);
   for(let i=0;i<source.length;i++){
    const v=render.index.getX(i);cornerUV[2*i]=uv.getX(v);cornerUV[2*i+1]=uv.getY(v);
   }
   // One extra Loop level for strand grooves, budgeted on the outer
   // surface, because the printable lining roughly doubles triangle count.
   // Never reduce the user's existing Smooth/Fine mesh resolution.
   level=Math.max(level,Math.min(level+1,Math.floor(Math.log(240000/(source.length/3))/Math.log(4))));
  }
 }
 const sub=subdivide(layers,Uint32Array.from(source),level,cornerUV);
 const [outside,ref,inside]=sub.layers,triangles=sub.triangles,count=outside.length/3;
 const g=geometry(outside,triangles);
 if(hasFolds(cut)){
  const normal=g.attributes.normal.array,fold=foldSettings(settings);
  for(let i=0;i<count;i++){
   const k=3*i,d=foldValue(cut,ref[k],ref[k+1],ref[k+2],fold,pose)*worldScale;
   for(let j=0;j<3;j++){const delta=normal[k+j]*d;outside[k+j]+=delta;if(inside)inside[k+j]+=delta;}
  }
 }
 if(map){
  const normal=g.attributes.normal.array;
  const heights=surfaceHeights(outside,triangles,sub.cornerUV,[{start:0,count:triangles.length,materialIndex:0}],[map],level,null);
  // Apply the same displacement to both parallel layers, preserving the
  // wall thickness and shared closed rim. No alpha-shaped holes are cut.
  // The user is embossing a miniature, not reproducing life-size optical
  // bumps. Use a robust percentile of integrated local heights so the
  // strength slider remains meaningful even for very subtle source maps.
  // Cap exaggeration and displacement to avoid growing broad artifacts.
  const magnitude=Float32Array.from(heights,Math.abs).sort(),p95=magnitude[Math.floor((magnitude.length-1)*.95)];
  const gain=p95>1e-8?Math.min(18,hair.strength*.45/p95):0;
  for(let i=0;i<count;i++){
   const k=i*3,d=T.MathUtils.clamp(heights[i]*gain,-hair.strength,hair.strength);
   for(let j=0;j<3;j++){const delta=normal[k+j]*d;outside[k+j]+=delta;if(inside)inside[k+j]+=delta;}
  }
 }
 g.dispose();
 if(!shell)return geometry(outside,triangles);
 const points=new Float32Array(count*6);points.set(outside);points.set(inside,count*3);
 const all=Array.from(triangles),edges=new Map();
 for(let i=0;i<triangles.length;i+=3){
  const a=triangles[i],b=triangles[i+1],c=triangles[i+2];all.push(c+count,b+count,a+count);
  for(const [u,v] of [[a,b],[b,c],[c,a]]){const key=Math.min(u,v)*count+Math.max(u,v);if(edges.has(key))edges.delete(key);else edges.set(key,[u,v]);}
 }
 for(const [a,b] of edges.values())all.push(b,a,a+count,b,a+count,b+count);
 return geometry(points,all);
}


// Sample the actual tangent-space slope, not a globally normalized UV height
// map. A normal texture describes a direction, not a height: lengths in UV
// space can differ wildly from lengths on a miniature's posed surface.
export function supportsRelief(mesh,material=mesh.material){
 return !!mesh.geometry.attributes.uv&&(Array.isArray(material)?material:[material]).some(m=>m?.normalMap?.image&&m.normalMap.channel===0&&m.normalMapType===T.TangentSpaceNormalMap);
}
// Hair styles without a normal map still have directional strand detail
// in their diffuse texture. Estimate a local gradient from the high-pass
// luminance only; broad colours and alpha boundaries are not physical height.
function texturePixels(image,maxSize=1024){
 const ratio=Math.min(1,maxSize/Math.max(image.width,image.height)),w=Math.max(1,Math.round(image.width*ratio)),h=Math.max(1,Math.round(image.height*ratio));
 if(image.data&&image.data.length===w*h*4&&image.width===w&&image.height===h)return {w,h,pixels:image.data};
 const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
 const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0,w,h);
 return {w,h,pixels:ctx.getImageData(0,0,w,h).data};
}
export function hairReliefMap(material,cache){
 const normal=normalTexture(material,cache);
 if(normal){
  const mask=material?.map;
  if(!material.alphaTest||!mask?.image)return normal;
  const entries=cache.get(normal.tex),key='hair-normal-mask:'+mask.uuid+':'+material.normalScale.x+','+material.normalScale.y;
  if(entries.has(key))return entries.get(key);
  const {w,h,pixels}=texturePixels(mask.image);
  const slopes=normal.slopes.slice();
  for(let y=0;y<normal.h;y++)for(let x=0;x<normal.w;x++){
   const mx=Math.min(w-1,Math.floor((x+.5)*w/normal.w)),my=Math.min(h-1,Math.floor((y+.5)*h/normal.h));
   const alpha=pixels[4*(my*w+mx)+3]/255;
   const weight=T.MathUtils.smoothstep(alpha,material.alphaTest,.95);
   const i=2*(y*normal.w+x);slopes[i]*=weight;slopes[i+1]*=weight;
  }
  const result={...normal,slopes};entries.set(key,result);return result;
 }
 const tex=material?.bumpMap||material?.map;
 if(!tex?.image||tex.channel!==0)return null;
 let entries=cache.get(tex);if(!entries){entries=new Map();cache.set(tex,entries);}
 const key='hair-diffuse-gradient';if(entries.has(key))return entries.get(key);
 const {w,h,pixels}=texturePixels(tex.image),n=w*h,lum=new Float32Array(n),high=new Float32Array(n),slopes=new Float32Array(n*2);
 const opaque=i=>pixels[4*i+3]>=128;
 for(let i=0;i<n;i++)lum[i]=(.2126*pixels[4*i]+.7152*pixels[4*i+1]+.0722*pixels[4*i+2])/255;
 // The local low-frequency component is subtracted; no conversion of
 // overall hair colour, highlights or the alpha silhouette into depth.
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const i=y*w+x;if(!opaque(i))continue;
  let sum=0,count=0;
  for(const dy of [-4,0,4])for(const dx of [-4,0,4]){
   const j=Math.max(0,Math.min(h-1,y+dy))*w+Math.max(0,Math.min(w-1,x+dx));
   if(opaque(j)){sum+=lum[j];count++;}
  }
  high[i]=lum[i]-sum/count;
 }
 for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
  const i=y*w+x;
  if(!opaque(i)||!opaque(i-1)||!opaque(i+1)||!opaque(i-w)||!opaque(i+w))continue;
  // Image y grows down whereas UV v grows up. Clamp sufficiently to
  // avoid folding tiny triangles around sharp texture changes.
  slopes[2*i]=T.MathUtils.clamp((high[i+1]-high[i-1])*3,-1,1);
  slopes[2*i+1]=T.MathUtils.clamp((high[i-w]-high[i+w])*3,-1,1);
 }
 const result={tex,w,h,slopes};entries.set(key,result);return result;
}

export function normalTexture(material,cache){
 const tex=material?.normalMap;
 if(!tex?.image||tex.channel!==0||material.normalMapType!==T.TangentSpaceNormalMap)return null;
 const image=tex.image,sx=material.normalScale?.x??1,sy=material.normalScale?.y??1;
 let entries=cache.get(tex);if(!entries){entries=new Map();cache.set(tex,entries);}
 const key=sx+','+sy;if(entries.has(key))return entries.get(key);
 const ratio=Math.min(1,2048/Math.max(image.width,image.height)),w=Math.max(1,Math.round(image.width*ratio)),h=Math.max(1,Math.round(image.height*ratio));
 let pixels;
 if(image.data&&image.data.length===w*h*4&&image.width===w&&image.height===h)pixels=image.data;
 else{
  const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0,w,h);
  pixels=ctx.getImageData(0,0,w,h).data;
 }
 const slopes=new Float32Array(w*h*2);
 for(let i=0;i<w*h;i++){
  const p=i*4,x=pixels[p]/127.5-1,y=pixels[p+1]/127.5-1,z=pixels[p+2]/127.5-1;
  if(z<.1||pixels[p+3]<128)continue;
  slopes[2*i]=T.MathUtils.clamp(-x*sx/Math.max(z,.25),-3,3);
  slopes[2*i+1]=T.MathUtils.clamp(-y*sy/Math.max(z,.25),-3,3);
 }
 const result={tex,w,h,slopes};entries.set(key,result);return result;
}
function sampleSlope(map,uv,out,u,v){
 if(!map){out.set(0,0);return;}
 const {tex,w,h,slopes}=map;
 uv.set(u,v);tex.transformUv(uv);
 const x=T.MathUtils.clamp(uv.x*w-.5,0,w-1),y=T.MathUtils.clamp(uv.y*h-.5,0,h-1),i=Math.floor(x),j=Math.floor(y);
 const q=Math.min(i+1,w-1),r=Math.min(j+1,h-1),dx=x-i,dy=y-j;
 const a=2*(j*w+i),b=2*(j*w+q),c=2*(r*w+i),d=2*(r*w+q);
 out.set((slopes[a]*(1-dx)+slopes[b]*dx)*(1-dy)+(slopes[c]*(1-dx)+slopes[d]*dx)*dy,
  (slopes[a+1]*(1-dx)+slopes[b+1]*dx)*(1-dy)+(slopes[c+1]*(1-dx)+slopes[d+1]*dx)*dy);
}

// Solve a screened least-squares gradient field on physical mesh vertices.
// The repeated triangle edges are intentional: both incident UV faces
// contribute to a shared edge, including at UV chart boundaries. Screen out
// unsupported low-frequency deformation instead of integrating across atlas
// padding or rescaling the entire texture to its strongest features.
export function solveSurfaceHeights(triangles,degree,rhs,screen=.025,passes=64,weights=null,mass=null){
 const n=rhs.length,x=new Float32Array(n),r=rhs.slice(),p=new Float32Array(n),ap=new Float32Array(n),inv=new Float32Array(n),diag=new Float32Array(n);
 let rz=0;
 for(let i=0;i<n;i++){
  diag[i]=degree[i]+(mass?mass[i]*screen:degree[i]*screen);
  inv[i]=diag[i]?1/diag[i]:0;p[i]=r[i]*inv[i];rz+=r[i]*p[i];
 }
 const initial=rz;if(!initial)return x;
 // Diagonally preconditioned conjugate gradients converges more evenly on
 // mixed triangle sizes than local relaxation (which left visible patches
 // at density transitions).
 for(let pass=0;pass<passes;pass++){
  for(let i=0;i<n;i++)ap[i]=p[i]*diag[i];
  for(let i=0;i<triangles.length;i+=3){
   const a=triangles[i],b=triangles[i+1],c=triangles[i+2],ab=weights?weights[i]:1,bc=weights?weights[i+1]:1,ca=weights?weights[i+2]:1;
   ap[a]-=ab*p[b]+ca*p[c];ap[b]-=ab*p[a]+bc*p[c];ap[c]-=bc*p[b]+ca*p[a];
  }
  let denom=0;for(let i=0;i<n;i++)denom+=p[i]*ap[i];
  if(!(denom>0))break;
  const alpha=rz/denom;let next=0;
  for(let i=0;i<n;i++){x[i]+=alpha*p[i];r[i]-=alpha*ap[i];next+=r[i]*r[i]*inv[i];}
  if(next<=initial*1e-7)break;
  const beta=next/rz;rz=next;
  for(let i=0;i<n;i++)p[i]=r[i]*inv[i]+beta*p[i];
 }
 return x;
}

// Conforming UV-driven refinement. All faces incident to a selected welded
// edge share one new position, but retain their own UV midpoint. This spends
// triangles where the atlas is stretched over large triangles instead of
// oversampling already dense portions of the model. Split patterns preserve
// winding for every combination of marked edges (no T-junctions).
const splitPatterns=[
 [0,1,2], [0,3,2,3,1,2], [1,4,0,4,2,0],
 [1,4,3,0,3,4,0,4,2], [2,5,1,5,0,1],
 [0,3,5,1,2,5,1,5,3], [2,5,4,0,1,4,0,4,5],
 [0,3,5,1,4,3,2,5,4,3,4,5]
];
export function refineReliefUV(data,maps,budget,threshold){
 const {positions,triangles,uv,groups,handedness,faceIds}=data,n=positions.length/3,faces=triangles.length/3;
 if(budget<=faces)return data;
 const key=(a,b)=>Math.min(a,b)*n+Math.max(a,b),edges=new Map();
 for(const g of groups){
  const map=maps[g.materialIndex];if(!map)continue;
  const {tex,w,h}=map;if(tex.matrixAutoUpdate)tex.updateMatrix();const m=tex.matrix.elements;
  for(let i=g.start;i<g.start+g.count;i+=3)for(let j=0;j<3;j++){
   const a=i+j,b=i+(j+1)%3,du=uv[2*b]-uv[2*a],dv=uv[2*b+1]-uv[2*a+1];
   const score=Math.hypot((m[0]*du+m[3]*dv)*w,(m[1]*du+m[4]*dv)*h);
   if(score<=threshold)continue;
   const k=key(triangles[a],triangles[b]),old=edges.get(k);
   if(old)old.score=Math.max(old.score,score);else edges.set(k,{score,count:0,id:-1});
  }
 }
 if(!edges.size)return data;
 for(let i=0;i<triangles.length;i+=3)for(let j=0;j<3;j++){
  const e=edges.get(key(triangles[i+j],triangles[i+(j+1)%3]));if(e)e.count++;
 }
 let remaining=budget-faces,marked=0;
 for(const e of [...edges.values()].sort((a,b)=>b.score-a.score)){
  if(e.count>remaining)continue;e.id=n+marked++;remaining-=e.count;if(!remaining)break;
 }
 if(!marked)return data;
 const outPositions=new Float32Array((n+marked)*3);outPositions.set(positions);
 for(const [k,e] of edges)if(e.id>=0){
  const a=Math.floor(k/n),b=k%n;
  for(let j=0;j<3;j++)outPositions[e.id*3+j]=(positions[a*3+j]+positions[b*3+j])*.5;
 }
 const outTriangles=new Uint32Array((budget-remaining)*3),outUV=new Float32Array(outTriangles.length*2);
 const outSigns=handedness?new Int8Array(outTriangles.length/3):null,outFaces=faceIds?new Uint32Array(outTriangles.length/3):null,outGroups=[];
 const ids=new Int32Array(6),coords=new Float32Array(12);let cursor=0;
 for(const g of groups){
  const start=cursor;
  for(let i=g.start;i<g.start+g.count;i+=3){
   let mask=0;
   for(let j=0;j<3;j++){
    ids[j]=triangles[i+j];coords[2*j]=uv[2*(i+j)];coords[2*j+1]=uv[2*(i+j)+1];
    const k=(j+1)%3,e=edges.get(key(triangles[i+j],triangles[i+k]));
    ids[j+3]=e?.id??-1;if(ids[j+3]>=0)mask|=1<<j;
    coords[2*(j+3)]=(uv[2*(i+j)]+uv[2*(i+k)])*.5;
    coords[2*(j+3)+1]=(uv[2*(i+j)+1]+uv[2*(i+k)+1])*.5;
   }
   for(const j of splitPatterns[mask]){
    if(outSigns)outSigns[Math.floor(cursor/3)]=handedness[i/3];
    if(outFaces)outFaces[Math.floor(cursor/3)]=faceIds[i/3];
    outTriangles[cursor]=ids[j];outUV[2*cursor]=coords[2*j];outUV[2*cursor+1]=coords[2*j+1];cursor++;
   }
  }
  outGroups.push({start,count:cursor-start,materialIndex:g.materialIndex});
 }
 return {positions:outPositions,triangles:outTriangles,uv:outUV,groups:outGroups,handedness:outSigns,faceIds:outFaces};
}

export function surfaceHeights(positions,triangles,uv,groups,maps,level,handedness,tangentSource=null){
 const n=positions.length/3,rhs=new Float32Array(n),degree=new Float32Array(n),mass=new Float32Array(n),weights=new Float32Array(triangles.length),coord=new T.Vector2(),slope=new T.Vector2();
 const p=new T.Vector3(),q=new T.Vector3(),t=new T.Vector3(),b=new T.Vector3(),normal=new T.Vector3(),edge=new T.Vector3();
 for(const g of groups){
  const map=maps[g.materialIndex];if(map&&map.tex.matrixAutoUpdate)map.tex.updateMatrix();
  const start=g.start,end=start+g.count;
  for(let i=start;i<end;i+=3){
   const a=triangles[i],b0=triangles[i+1],c=triangles[i+2];
   p.fromArray(positions,b0*3).sub(edge.fromArray(positions,a*3));
   q.fromArray(positions,c*3).sub(edge);
   normal.crossVectors(p,q);const area=normal.length()*.5;
   if(area<1e-12)continue;normal.multiplyScalar(.5/area);
   // Area/edge-length² weighting approximates a surface gradient integral
   // and avoids over-weighting tiny adaptive triangles. The screen uses
   // lumped vertex area, so its physical radius is independent of density.
   const weight=l=>T.MathUtils.clamp(area/Math.max(l,1e-16),.025,10);
   const ab=weight(p.lengthSq()),bc=weight(edge.copy(q).sub(p).lengthSq()),ca=weight(q.lengthSq());
   weights[i]=ab;weights[i+1]=bc;weights[i+2]=ca;
   degree[a]+=ab+ca;degree[b0]+=ab+bc;degree[c]+=bc+ca;
   mass[a]+=area/3;mass[b0]+=area/3;mass[c]+=area/3;
   if(!map)continue;
   const u0=uv[2*i],v0=uv[2*i+1],u1=uv[2*i+2],v1=uv[2*i+3],u2=uv[2*i+4],v2=uv[2*i+5];
   const du1=u1-u0,dv1=v1-v0,du2=u2-u0,dv2=v2-v0,det=du1*dv2-du2*dv1;
   if(Math.abs(det)<1e-14)continue;
   if(!handedness){
    // Match Three.js' derivative frame for meshes without source tangents:
    // T/B are the UV gradients, with the common normalization used in GLSL.
    t.crossVectors(q,normal).multiplyScalar(du1).addScaledVector(edge.crossVectors(normal,p),du2);
    b.crossVectors(q,normal).multiplyScalar(dv1).addScaledVector(edge,dv2);
    const len=Math.sqrt(Math.max(t.lengthSq(),b.lengthSq()));if(!len)continue;
    t.divideScalar(len);b.divideScalar(len);
   }else{
    // Interpolate the original posed tangent frame at the refined face's
    // UV centroid. This tracks the shader's continuous tangent direction
    // rather than changing abruptly at the original triangle boundaries.
    // Also retain the artist's explicit tangent.w sign: it need not match
    // UV winding (the supplied horse is an example).
    t.set(0,0,0);
    if(tangentSource){
     const face=tangentSource.faceIds[i/3],u=tangentSource.uv,k=face*6,f=face*9;
     const x1=u[k+2]-u[k],y1=u[k+3]-u[k+1],x2=u[k+4]-u[k],y2=u[k+5]-u[k+1],d=x1*y2-y1*x2;
     if(Math.abs(d)>1e-14){
      const x=(u0+u1+u2)/3-u[k],y=(v0+v1+v2)/3-u[k+1],v=(x*y2-y*x2)/d,w=(x1*y-y1*x)/d;
      const s=tangentSource.tangents;
      t.set(s[f]*(1-v-w)+s[f+3]*v+s[f+6]*w,s[f+1]*(1-v-w)+s[f+4]*v+s[f+7]*w,s[f+2]*(1-v-w)+s[f+5]*v+s[f+8]*w);
      // Use the local smooth normal, just as the editable shading does.
      const ns=tangentSource.normals;
      normal.set(ns[3*a]+ns[3*b0]+ns[3*c],ns[3*a+1]+ns[3*b0+1]+ns[3*c+1],ns[3*a+2]+ns[3*b0+2]+ns[3*c+2]).normalize();
      t.addScaledVector(normal,-t.dot(normal));
     }
    }
    if(t.lengthSq()<1e-12)t.copy(p).multiplyScalar(dv2).addScaledVector(q,-dv1).multiplyScalar(Math.sign(det));
    t.normalize();b.crossVectors(normal,t).normalize().multiplyScalar(handedness[i/3]);
   }
   // Integrate the slope along each *world-space* edge. The midpoint
   // samples avoid systematic bias towards UV seams and atlas padding.
   sampleSlope(map,coord,slope,(u0+u1)*.5,(v0+v1)*.5);
   let d=(slope.x*t.dot(p)+slope.y*b.dot(p))*ab;rhs[a]-=d;rhs[b0]+=d;
   edge.copy(q).sub(p);sampleSlope(map,coord,slope,(u1+u2)*.5,(v1+v2)*.5);
   d=(slope.x*t.dot(edge)+slope.y*b.dot(edge))*bc;rhs[b0]-=d;rhs[c]+=d;
   sampleSlope(map,coord,slope,(u2+u0)*.5,(v2+v0)*.5);
   d=(slope.x*t.dot(q)+slope.y*b.dot(q))*ca;rhs[a]-=d;rhs[c]+=d;
  }
 }
 // A local, density-independent radius: estimate scale from total surface
 // area (stable across refinement), rather than from UV texels or the
 // vertex count. This also keeps the integration proportional when scaled.
 const area=mass.reduce((sum,x)=>sum+x,0);
 const radius=Math.max(1e-8,Math.sqrt(area)*.0075),screen=1/(radius*radius);
 return solveSurfaceHeights(triangles,degree,rhs,screen,level>=4?72:48,weights,mass);
}

// Smooth the posed base using Loop subdivision. Weld UV seam duplicates
// in bind coordinates, interpolate face-varying UVs, and
// average the relief on shared seam vertices so displacement cannot open them.
export function importedRelief(mesh,posed,level,strength,material,preview,cache,gain=1){
 const source=mesh.geometry,ref=source.attributes.position,uv=source.attributes.uv;
 const mats=Array.isArray(material)?material:[material];
 const maps=mats.map(m=>normalTexture(m,cache));
 const remap=new Uint32Array(ref.count),lookup=new Map(),points=[];
 for(let i=0;i<ref.count;i++){
  const key=[ref.getX(i),ref.getY(i),ref.getZ(i)].map(x=>Math.round(x*1e6)).join(',');
  if(!lookup.has(key)){lookup.set(key,points.length/3);points.push(posed[i*3],posed[i*3+1],posed[i*3+2]);}
  remap[i]=lookup.get(key);
 }
 const input=source.index?.array||remap.map((_,i)=>i),triangles=[],cornerUV=[],groups=[];
 const tangent=source.attributes.tangent,handedness=tangent?[]:null,sourceTangents=tangent?[]:null;
 const posedTangents=tangent?new Float32Array(ref.count*3):null;
 if(tangent){
  const begin=new T.Vector3(),end=new T.Vector3(),direction=new T.Vector3();
  for(let i=0;i<ref.count;i++){
   begin.fromBufferAttribute(ref,i);end.copy(begin).add(direction.fromBufferAttribute(tangent,i));
   if(mesh.isSkinnedMesh){mesh.applyBoneTransform(i,begin);mesh.applyBoneTransform(i,end);}
   end.sub(begin).transformDirection(mesh.matrixWorld).toArray(posedTangents,i*3);
  }
 }
 let gi=0;
 for(let i=0;i<input.length;i+=3){
  const a=remap[input[i]],b=remap[input[i+1]],c=remap[input[i+2]];
  if(a===b||b===c||a===c)continue;
  while(gi+1<source.groups.length&&i>=source.groups[gi].start+source.groups[gi].count)gi++;
  const materialIndex=source.groups[gi]?.materialIndex||0,prior=groups.at(-1);
  if(prior?.materialIndex===materialIndex)prior.count+=3;else groups.push({start:triangles.length,count:3,materialIndex});
  triangles.push(a,b,c);
  if(handedness)handedness.push(Math.sign(tangent.getW(input[i])+tangent.getW(input[i+1])+tangent.getW(input[i+2]))||1);
  for(let j=i;j<i+3;j++){
   const v=input[j];cornerUV.push(uv.getX(v),uv.getY(v));
   if(sourceTangents)sourceTangents.push(posedTangents[v*3],posedTangents[v*3+1],posedTangents[v*3+2]);
  }
 }
 // A smooth, uniform base followed by two optional, conforming UV-driven
 // refinement passes. Keep the same per-primitive triangle budget as the
 // former uniform subdivision, but allow another level in stretched areas.
 const baseLevel=Math.max(0,level-1),factor=4**baseLevel;
 const sub=subdivide([Float32Array.from(points)],Uint32Array.from(triangles),baseLevel,Float32Array.from(cornerUV));
 const signs=handedness?new Int8Array(sub.triangles.length/3):null,faceIds=signs?new Uint32Array(signs.length):null;
 if(signs)for(let i=0;i<handedness.length;i++){
  signs.fill(handedness[i],i*factor,(i+1)*factor);faceIds.fill(i,i*factor,(i+1)*factor);
 }
 let data={positions:sub.layers[0],triangles:sub.triangles,uv:sub.cornerUV,groups:groups.map(g=>({start:g.start*factor,count:g.count*factor,materialIndex:g.materialIndex})),handedness:signs,faceIds};
 const budget=triangles.length/3*4**level,threshold=level>=4?1.25:2.5;
 if(level){
  data=refineReliefUV(data,maps,Math.floor(data.triangles.length/3+(budget-data.triangles.length/3)*.8),threshold);
  data=refineReliefUV(data,maps,budget,threshold);
 }
 const {positions}=data,n=positions.length/3;
 const result=geometry(positions,data.triangles),directions=result.attributes.normal.array;
 const tangentSource=data.faceIds?{faceIds:data.faceIds,uv:cornerUV,tangents:sourceTangents,normals:directions}:null;
 const heights=surfaceHeights(positions,data.triangles,data.uv,data.groups,maps,level,data.handedness,tangentSource);
 for(let i=0;i<n;i++){
  const k=i*3;
  const delta=T.MathUtils.clamp(heights[i]*gain,-strength,strength);
  for(let j=0;j<3;j++)result.attributes.position.array[k+j]+=directions[k+j]*delta;
 }
 result.attributes.position.needsUpdate=true;result.computeVertexNormals();result.computeBoundingBox();result.computeBoundingSphere();
 for(const g of data.groups)result.addGroup(g.start,g.count,g.materialIndex);
 if(!preview)return result;
 const rendered=result.toNonIndexed();result.dispose();
 rendered.setAttribute('uv',new T.Float32BufferAttribute(data.uv,2));
 return rendered;
}
