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

export function detailedGarment(mesh,posed,level,cut,settings,pose,worldScale){
 const {n,triangles:source,shell,reference}=mesh.userData.detailSurface;
 const layers=[posed.slice(0,n*3),reference];
 if(shell)layers.push(posed.slice(n*3));
 const sub=subdivide(layers,Uint32Array.from(source),level);
 const [outside,ref,inside]=sub.layers,triangles=sub.triangles,count=outside.length/3;
 const g=geometry(outside,triangles);
 if(hasFolds(cut)){
  const normal=g.attributes.normal.array,fold=foldSettings(settings);
  for(let i=0;i<count;i++){
   const k=3*i,d=foldValue(cut,ref[k],ref[k+1],ref[k+2],fold,pose)*worldScale;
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


// Screened Poisson integration of tangent-space normal slopes. Unlike a
// displacement map, a normal map has no absolute height; solve for local
// relief and suppress very broad, ambiguous offsets across the UV atlas.
export function normalHeights(pixels,w,h,scaleX=1,scaleY=1){
 const n=w*h,gx=new Float32Array(n),gy=new Float32Array(n),div=new Float32Array(n);
 const valid=new Uint8Array(n);
 for(let i=0;i<n;i++){
  const p=i*4,x=pixels[p]/127.5-1,y=pixels[p+1]/127.5-1,z=pixels[p+2]/127.5-1;
  if(z<.1||pixels[p+3]<128)continue;
  valid[i]=1;gx[i]=-x*scaleX/Math.max(z,.2);gy[i]=-y*scaleY/Math.max(z,.2);
 }
 // The glTF UV origin is at the upper left. A positive normal component
 // indicates the surface slopes downward along that tangent axis.
 for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
  const i=y*w+x;if(valid[i])div[i]=.5*(gx[i+1]-gx[i-1]+gy[i+w]-gy[i-w]);
 }
 let a=new Float32Array(n),b=new Float32Array(n);
 for(let pass=0;pass<80;pass++){
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
   const i=y*w+x;if(valid[i])b[i]=(a[i-1]+a[i+1]+a[i-w]+a[i+w]-div[i])/4.04;
  }
  [a,b]=[b,a];
 }
 // Robust normalization prevents isolated atlas discontinuities from
 // setting the range of the whole texture. Clamp the absolute displacement.
 const samples=[];
 for(let i=0;i<n;i+=4)if(valid[i])samples.push(Math.abs(a[i]));
 samples.sort((x,y)=>x-y);const limit=Math.max(.04,samples[Math.floor(.98*(samples.length-1))]||0);
 for(let i=0;i<n;i++)a[i]=T.MathUtils.clamp(a[i]/limit,-1,1);
 return a;
}

export function supportsRelief(mesh,material=mesh.material){
 return !!mesh.geometry.attributes.uv&&(Array.isArray(material)?material:[material]).some(m=>m?.normalMap?.image&&m.normalMap.channel===0&&m.normalMapType===T.TangentSpaceNormalMap);
}
function normalHeightTexture(material,cache){
 const tex=material?.normalMap;
 if(!tex?.image||tex.channel!==0||material.normalMapType!==T.TangentSpaceNormalMap)return null;
 const image=tex.image,sx=material.normalScale?.x??1,sy=material.normalScale?.y??1;
 let entries=cache.get(tex);if(!entries){entries=new Map();cache.set(tex,entries);}
 const key=sx+','+sy;if(entries.has(key))return entries.get(key);
 const ratio=Math.min(1,1024/Math.max(image.width,image.height)),w=Math.max(1,Math.round(image.width*ratio)),h=Math.max(1,Math.round(image.height*ratio));
 const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
 const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0,w,h);
 const values=normalHeights(ctx.getImageData(0,0,w,h).data,w,h,sx,sy);
 const result={tex,w,h,values};entries.set(key,result);return result;
}
function sampleHeight(map,uv,u,v){
 if(!map)return 0;
 const {tex,w,h,values}=map;
 uv.set(u,v);tex.transformUv(uv);
 const x=T.MathUtils.clamp(uv.x*w-.5,0,w-1),y=T.MathUtils.clamp(uv.y*h-.5,0,h-1),i=Math.floor(x),j=Math.floor(y);
 const q=Math.min(i+1,w-1),r=Math.min(j+1,h-1),dx=x-i,dy=y-j;
 return (values[j*w+i]*(1-dx)+values[j*w+q]*dx)*(1-dy)+(values[r*w+i]*(1-dx)+values[r*w+q]*dx)*dy;
}

// Smooth the posed base using Loop subdivision. Weld UV seam duplicates
// in bind coordinates, interpolate face-varying UVs, and
// average the relief on shared seam vertices so displacement cannot open them.
export function importedRelief(mesh,posed,level,strength,material,preview,cache){
 const source=mesh.geometry,ref=source.attributes.position,uv=source.attributes.uv;
 const mats=Array.isArray(material)?material:[material];
 const maps=mats.map(m=>normalHeightTexture(m,cache));
 const remap=new Uint32Array(ref.count),lookup=new Map(),points=[];
 for(let i=0;i<ref.count;i++){
  const key=[ref.getX(i),ref.getY(i),ref.getZ(i)].map(x=>Math.round(x*1e6)).join(',');
  if(!lookup.has(key)){lookup.set(key,points.length/3);points.push(posed[i*3],posed[i*3+1],posed[i*3+2]);}
  remap[i]=lookup.get(key);
 }
 const input=source.index?.array||remap.map((_,i)=>i),triangles=[],cornerUV=[],groups=[];
 let gi=0;
 for(let i=0;i<input.length;i+=3){
  const a=remap[input[i]],b=remap[input[i+1]],c=remap[input[i+2]];
  if(a===b||b===c||a===c)continue;
  while(gi+1<source.groups.length&&i>=source.groups[gi].start+source.groups[gi].count)gi++;
  const materialIndex=source.groups[gi]?.materialIndex||0,prior=groups.at(-1);
  if(prior?.materialIndex===materialIndex)prior.count+=3;else groups.push({start:triangles.length,count:3,materialIndex});
  triangles.push(a,b,c);
  for(let j=i;j<i+3;j++)cornerUV.push(uv.getX(input[j]),uv.getY(input[j]));
 }
 const sub=subdivide([Float32Array.from(points)],Uint32Array.from(triangles),level,Float32Array.from(cornerUV));
 const [positions]=sub.layers,n=positions.length/3;
 const result=geometry(positions,sub.triangles),directions=result.attributes.normal.array;
 const sum=new Float32Array(n),count=new Uint32Array(n),coord=new T.Vector2();
 for(const g of groups){
  const map=maps[g.materialIndex];if(map)map.tex.updateMatrix();
  const start=g.start*4**level,end=start+g.count*4**level;
  for(let i=start;i<end;i++){
   const v=sub.triangles[i];sum[v]+=sampleHeight(map,coord,sub.cornerUV[i*2],sub.cornerUV[i*2+1]);count[v]++;
  }
 }
 for(let i=0;i<n;i++){
  const k=i*3,len=Math.hypot(directions[k],directions[k+1],directions[k+2]);
  if(!len||!count[i])continue;
  const delta=strength*sum[i]/count[i]/len;
  for(let j=0;j<3;j++)result.attributes.position.array[k+j]+=directions[k+j]*delta;
 }
 result.attributes.position.needsUpdate=true;result.computeVertexNormals();result.computeBoundingBox();result.computeBoundingSphere();
 for(const g of groups)result.addGroup(g.start*4**level,g.count*4**level,g.materialIndex);
 if(!preview)return result;
 const rendered=result.toNonIndexed();result.dispose();
 rendered.setAttribute('uv',new T.Float32BufferAttribute(sub.cornerUV,2));
 return rendered;
}
