// Import-time registration and a small common parametric deformation field.
// The source mesh, skin, bind transforms and materials are not replaced.
import * as T from 'three';

export const commonShapeKeys=['build','muscle','abs'];
// Sample overlapping ellipsoidal muscle envelopes on the neutral HM08 skin.
// The three intersections are the previous curved landmarks in model metres.
// Their gaps locate the rounded bellies, without cutting trenches into skin.
export function abdominalProfiles(rig){
 if(rig.abdominal)return rig.abdominal;
 const lean=new Float32Array(rig.base.length),strong=lean.slice();
 const smooth=T.MathUtils.smoothstep,bell=x=>Math.exp(-x*x);
 for(const id of new Set(rig.indices)){
  const i=3*id,x=rig.base[i],u=Math.abs(x),y=rig.base[i+1],z=rig.base[i+2];
  if(y<=.075||y>=.365||u>=.133||z<=.085)continue;
  const mask=smooth(z,.085,.122)*smooth(y,.075,.145)*(1-smooth(y,.317,.365));
  const width=.059+.012*smooth(y,.14,.29);
  // Freeze the curvature at the flank, where the rectus tapers away.
  const t=Math.min(1,u/width),side=Math.sign(x);
  const lower=.181+.008*t*t+.002*side*t;
  const middle=.239-.006*t+.004*side*t;
  const upper=.292-.011*t*t-.003*side*t;
  const navel=bell(u/.016)*bell((y-.184)/.023);
  const fade=mask*(1-navel)*(.2+.8*smooth(y,.145,.205));
  // Gaussian depth falloff on each axis gives the surface a continuous
  // slope at each crown. Both columns contribute across the centre line.
  const radius=.39*width,centre=.455*width;
  const columns=bell((x-centre)/radius)+bell((x+centre)/radius);
  const row=(a,b)=>bell((y-(a+b)/2)/(.405*(b-a)));
  const rows=.48*row(.111,lower)+row(lower,middle)+row(middle,upper)+.9*row(upper,.344);
  const bulk=bell(u/(width*.86));
  const oblique=bell((u-width-.024)/.024)*(1-smooth(u,.104,.133));
  const relief=columns*rows;
  // Keep some broad support between rows, especially at low muscularity.
  const low=fade*(.0026*relief+.0013*bulk+.0009*oblique);
  const high=fade*(.0076*relief+.0018*bulk+.0024*oblique);
  lean[i+2]=low;lean[i]=low*x*2.5;
  strong[i+2]=high;strong[i]=high*x*2.5;
 }
 return rig.abdominal=[lean,strong];
}
export function abdominalWeights(build,muscle,definition){
 // Build is a proxy for soft tissue coverage, not a fat measurement.
 const visibility=definition*(1-.88*T.MathUtils.smoothstep(build,.25,1));
 return [visibility*(1-muscle),visibility*muscle];
}
// HM08's fixed-weight low-muscle target increases soft tissue volume.
// Bias Slender toward Thin and taper its contribution as Build reaches
// Thin, keeping the total thin-target coefficient at or below one.
export const slenderBlend={thin:.7,soft:.15};
export function muscleStrength(build,muscle){
 return Math.abs(muscle)*(muscle<0?1+Math.min(0,build):1);
}
const clamp=T.MathUtils.clamp;
function region(id=''){
 const side=id.endsWith('.L')?0:id.endsWith('.R')?1:-1;
 if(/^(head|jaw|eye|tongue|face|neck)/i.test(id))return 2;
 if(side>=0){
  if(/^(foot|toe)/i.test(id))return 1<<(7+side);
  if(/^(upperleg|lowerleg)/i.test(id))return 1<<(5+side);
  if(/^(finger|wrist|metacarpal)/i.test(id))return 1<<(9+side);
  if(/^(upperarm|lowerarm|clavicle|shoulder)/i.test(id))return 1<<(3+side);
 }
 return 1;
}
function boneRegion(bone,adapter){
 for(let b=bone;b;b=b.parent){const mapped=adapter.byBone.get(b);if(mapped)return region(mapped.id);}
 return 0;
}
function weightsMask(mesh,i,regions){
 const s=mesh.geometry.attributes.skinIndex,w=mesh.geometry.attributes.skinWeight;let mask=0,best=0,dominant=0;
 for(let k=0;k<4;k++){const weight=w.getComponent(i,k),r=regions[s.getComponent(i,k)]||0;if(weight>best){best=weight;dominant=r;}if(weight>=.15)mask|=r;}
 return mask||dominant;
}
export function registrationCandidates(model,adapter){
 const result=[];let index=0;
 model.traverse(o=>{
  if(!o.isMesh)return;const id=index++;
  if(!o.isSkinnedMesh||!o.geometry.attributes.position||!o.geometry.attributes.skinIndex||!o.geometry.attributes.skinWeight)return;
  if(o.skeleton.bones.some(b=>adapter.byBone.has(b)))result.push({id,mesh:o,name:o.name||'Mesh '+(id+1),vertices:o.geometry.attributes.position.count});
 });
 return result;
}

// Exact nearest triangle in a bounding-volume hierarchy, constrained by
// overlapping anatomical skin regions to avoid e.g. opposite legs/fingers.
export function buildSurfaceMap(positions,index,masks){
 const faces=[];
 for(let i=0;i+2<index.count;i+=3){
  const ids=[index.getX(i),index.getX(i+1),index.getX(i+2)],tri=new T.Triangle(...ids.map(j=>positions[j]));
  if(tri.getArea()<1e-12)continue;
  const box=new T.Box3().setFromPoints([tri.a,tri.b,tri.c]);
  faces.push({ids,tri,box,center:box.getCenter(new T.Vector3()),mask:ids.reduce((m,j)=>m|masks[j],0)});
 }
 if(!faces.length)throw Error('Reference has no usable surface triangles.');
 function tree(items){
  const box=new T.Box3();let mask=0;
  for(const f of items){box.union(f.box);mask|=f.mask;}
  if(items.length<=12)return {box,mask,items};
  const size=box.getSize(new T.Vector3()),axis=size.x>=size.y&&size.x>=size.z?'x':size.y>=size.z?'y':'z';
  items.sort((a,b)=>a.center[axis]-b.center[axis]);const mid=items.length>>1;
  return {box,mask,left:tree(items.slice(0,mid)),right:tree(items.slice(mid))};
 }
 const root=tree(faces),scratch=new T.Vector3(),closest=new T.Vector3(),bestPoint=new T.Vector3(),bary=new T.Vector3();
 const distance=(box,p)=>box.clampPoint(p,scratch).distanceToSquared(p);
 return (point,mask,maxDistance)=>{
  let best=null,dist=maxDistance*maxDistance;
  function visit(node){
   if(!(node.mask&mask)||distance(node.box,point)>dist)return;
   if(node.items){for(const face of node.items){
    if(!(face.mask&mask))continue;
    face.tri.closestPointToPoint(point,closest);const d=closest.distanceToSquared(point);
    if(d<dist){dist=d;best=face;bestPoint.copy(closest);}
   }}else{
    const a=node.left,b=node.right;
    if(distance(a.box,point)<distance(b.box,point)){visit(a);visit(b);}else{visit(b);visit(a);}
   }
  }
  visit(root);if(!best)return null;
  best.tri.getBarycoord(bestPoint,bary);
  return {point:bestPoint.clone(),ids:best.ids,weights:[bary.x,bary.y,bary.z],distance:Math.sqrt(dist)};
 };
}
// Work on welded neutral positions so UV splits share a displacement.
// Adjacency follows triangle edges, never spatial proximity across limbs.
function surfaceGraph(points,index,scale){
 // Check adjacent cells too: distinct bind transforms can round a shared
 // point to opposite sides of a cell boundary. Tolerance is 0.01 mm at 1:1.
 const eps=scale*1e-5,keys=new Map(),nodes=[],ids=points.map(p=>{
  const x=Math.floor(p.x/eps),y=Math.floor(p.y/eps),z=Math.floor(p.z/eps);
  if(![x,y,z].every(Number.isSafeInteger))throw Error('Invalid surface coordinates for body registration.');
  for(let a=x-1;a<=x+1;a++)for(let b=y-1;b<=y+1;b++)for(let c=z-1;c<=z+1;c++){
   const bucket=keys.get(a+','+b+','+c);
   if(bucket)for(const id of bucket)if(nodes[id].p.distanceToSquared(p)<=eps*eps)return id;
  }
  const key=x+','+y+','+z;
  if(!keys.has(key))keys.set(key,[]);
  keys.get(key).push(nodes.length);nodes.push({p,edges:new Set()});
  return nodes.length-1;
 });
 const count=index?.count??points.length;
 for(let i=0;i+2<count;i+=3){
  for(let k=0;k<3;k++){
   const a=ids[index?index.getX(i+k):i+k],b=ids[index?index.getX(i+(k+1)%3):i+(k+1)%3];
   if(a!==b){nodes[a].edges.add(b);nodes[b].edges.add(a);}
  }
 }
 return {nodes,ids};
}
function diffuse(graph,data,passes,anchor){
 const {nodes}=graph;
 let next=new Float64Array(data.length);
 const initial=data.slice();
 for(let pass=0;pass<passes;pass++){
  for(let i=0;i<nodes.length;i++){
   const edges=nodes[i].edges;
   for(let k=0;k<3;k++){
    const j=3*i+k;
    let sum=0;for(const n of edges)sum+=data[3*n+k];
    next[j]=edges.size?anchor*initial[j]+(1-anchor)*(.3*data[j]+.7*sum/edges.size):data[j];
   }
  }
  data.set(next);
 }
}
function sampleBody(candidates,adapter){
 const positions=[],masks=[],triangles=[];
 for(const {mesh,vertices} of candidates){
  const offset=positions.length,regions=mesh.skeleton.bones.map(b=>boneRegion(b,adapter));
  for(let i=0;i<vertices;i++){
   positions.push(mesh.getVertexPosition(i,new T.Vector3()).applyMatrix4(mesh.matrixWorld));
   masks.push(weightsMask(mesh,i,regions));
  }
  const index=mesh.geometry.index;
  for(let i=0;i<(index?.count??vertices);i++)triangles.push(offset+(index?index.getX(i):i));
 }
 return buildSurfaceMap(positions,new T.Uint32BufferAttribute(triangles,1),masks);
}
// Nonrigid surface fit in neutral world space. Regularize offsets from
// skeletal alignment, leaving the original anatomical detail untouched.
export function fitReference(rig,alignment,body,adapter){
 const nearest=sampleBody(body,adapter),{positions,scale}=alignment;
 const graph=surfaceGraph(positions,rig.restIndex,scale),{nodes,ids}=graph;
 const regions=rig.mesh.skeleton.bones.map(b=>region(b.userData.name||b.name));
 ids.forEach((id,i)=>{nodes[id].mask|=weightsMask(rig.mesh,i,regions);});
 const offsets=new Float64Array(nodes.length*3),p=new T.Vector3(),v=new T.Vector3();
 for(const passes of [12,8,5,3]){
  for(let i=0;i<nodes.length;i++){
   const node=nodes[i];p.fromArray(offsets,i*3).add(node.p);
   const hit=nearest(p,node.mask,.09*scale);
   if(!hit)continue;
   v.subVectors(hit.point,p).clampLength(0,.025*scale).multiplyScalar(.65);
   v.add(p).sub(node.p).clampLength(0,.065*scale).toArray(offsets,i*3);
  }
  diffuse(graph,offsets,passes,0);
 }
 return {...alignment,positions:ids.map(id=>new T.Vector3().fromArray(offsets,id*3).add(nodes[id].p))};
}

// Regularize the transferred field, never the original imported vertices.
// Limit changes across short edges where adjacent samples jump between
// reference triangles on opposite sides of a crease.
function regularize(graph,field,valid,detail,filter){
 const {nodes,ids}=graph,values=new Float64Array(nodes.length*3),counts=new Uint32Array(nodes.length);
 ids.forEach((id,i)=>{
  if(!valid[i])return;
  counts[id]++;
  for(let k=0;k<3;k++)values[3*id+k]+=field[3*i+k];
 });
 nodes.forEach((node,i)=>{if(counts[i])for(let k=0;k<3;k++)values[3*i+k]/=counts[i];});
 filter(values,detail ? 2 : 5,detail ? .72 : .18);
 ids.forEach((id,i)=>{if(counts[id])for(let k=0;k<3;k++)field[3*i+k]=values[3*id+k];});
}
export function referenceSurface(rig,alignment){
 const bones=rig.mesh.skeleton.bones.map(b=>region(b.userData.name||b.name));
 const masks=rig.indices.map((_,i)=>weightsMask(rig.mesh,i,bones));
 return buildSurfaceMap(alignment.positions,rig.restIndex,masks);
}

// Map reference morph displacements through the aligned reference's local
// Jacobian rather than copying absolute target surface positions.
export function alignedDeltas(rig,alignment,profile=null){
 const out=new Float32Array(rig.indices.length*3),v=new T.Vector3(),base=new T.Vector3();
 rig.indices.forEach((id,i)=>{
  if(profile)v.fromArray(profile,id*3);
  else v.fromArray(rig.points,id*3).sub(base.fromArray(rig.base,id*3));
  v.applyMatrix3(alignment.linears[i]).toArray(out,i*3);
 });
 return out;
}
function linearSkin(mesh){
 return mesh.skeleton.bones.map((b,i)=>new T.Matrix3().setFromMatrix4(
  mesh.matrixWorld.clone().multiply(mesh.bindMatrixInverse).multiply(b.matrixWorld).multiply(mesh.skeleton.boneInverses[i]).multiply(mesh.bindMatrix)));
}
function localInverse(mesh,i,linears,matrix){
 const s=mesh.geometry.attributes.skinIndex,w=mesh.geometry.attributes.skinWeight;
 matrix.multiplyScalar(0);
 for(let k=0;k<4;k++){
  const weight=w.getComponent(i,k),m=linears[s.getComponent(i,k)];if(!m||!(weight>0))continue;
  for(let j=0;j<9;j++)matrix.elements[j]+=m.elements[j]*weight;
 }
 return Math.abs(matrix.determinant())>1e-10?matrix.invert():null;
}
// Fit all selected skin primitives together. Their world-space displacement
// must agree along material boundaries before conversion to each bind frame.
export function transferShapeFields(candidates,adapter,nearest,referenceFields,scale,retain=false){
 const count=candidates.reduce((n,c)=>n+c.vertices,0);
 const fields=referenceFields.map(()=>new Float32Array(count*3));
 const inverse=new T.Matrix3(),p=new T.Vector3(),v=new T.Vector3(),d=new T.Vector3();
 const max=.20*scale,full=.065*scale;
 const points=[],valid=new Uint8Array(count),indices=[];
 // Retain a compact neutral binding for arbitrary combinations of detailed
 // controls. One field per active edit, independent of the slider count.
 const faces=retain?new Uint32Array(count*3):null,weights=retain?new Float32Array(count*3):null;
 const inverses=retain?new Float32Array(count*9):null;
 let offset=0;
 const records=candidates.map(candidate=>{
  const {mesh,vertices}=candidate,index=mesh.geometry.index;
  const regions=mesh.skeleton.bones.map(b=>boneRegion(b,adapter)),linears=linearSkin(mesh);
  for(let i=0;i<(index?.count??vertices);i++)indices.push(offset+(index?index.getX(i):i));
  let matched=0,weighted=0;
  for(let i=0;i<vertices;i++){
   points.push(mesh.getVertexPosition(i,p).applyMatrix4(mesh.matrixWorld).clone());
   const mask=weightsMask(mesh,i,regions);if(!mask)continue;weighted++;
   const match=nearest(p,mask,max);if(!match||!localInverse(mesh,i,linears,inverse))continue;
   matched++;valid[offset+i]=1;
   const fade=1-T.MathUtils.smoothstep(match.distance,full,max);
   if(retain)for(let k=0;k<3;k++){
    faces[(offset+i)*3+k]=match.ids[k];
    weights[(offset+i)*3+k]=fade*match.weights[k];
   }
   for(let j=0;j<fields.length;j++){
    v.set(0,0,0);
    match.ids.forEach((id,k)=>v.addScaledVector(d.fromArray(referenceFields[j],id*3),match.weights[k]));
    v.multiplyScalar(fade).toArray(fields[j],(offset+i)*3);
   }
  }
  const local=fields.map(field=>field.subarray(offset*3,(offset+vertices)*3));
  offset+=vertices;
  return {...candidate,fields:local,matched,weighted};
 });
 const graph=surfaceGraph(points,new T.Uint32BufferAttribute(indices,1),scale);
 const filter=displacementFilter(graph.nodes);
 fields.forEach((field,i)=>regularize(graph,field,valid,i>=4,filter));
 offset=0;
 for(const {mesh,vertices,fields:local} of records){
  const linears=linearSkin(mesh);
  for(let i=0;i<vertices;i++){
   if(!localInverse(mesh,i,linears,inverse))continue;
   if(retain)inverse.toArray(inverses,(offset+i)*9);
   for(const field of local)v.fromArray(field,i*3).applyMatrix3(inverse).toArray(field,i*3);
  }
  offset+=vertices;
 }
 if(retain){
  const project=bindEdits(graph,faces,weights,inverses,valid,filter);
  let first=0;
  for(const r of records){
   r.extra=project.output.subarray(first*3,(first+r.vertices)*3);
   first+=r.vertices;
  }
  records[0].project=project.apply;
 }
 return records;
}
function displacementFilter(nodes){
 // Retain compact welded adjacency for slider edits. Reuse buffers during
 // dragging and constrain gradients in world space before inverse skinning.
 const size=nodes.length,starts=new Uint32Array(size+1);
 for(let i=0;i<size;i++)starts[i+1]=starts[i]+nodes[i].edges.size;
 const neighbors=new Uint32Array(starts[size]),limits=new Float32Array(starts[size]);
 for(let i=0;i<size;i++){
  let e=starts[i];
  for(const j of nodes[i].edges){
   neighbors[e]=j;limits[e++]=.35*nodes[i].p.distanceTo(nodes[j].p);
  }
 }
 const scratch=new Float32Array(size*3),initial=new Float32Array(size*3);

 return function filter(world,passes,anchor){
  if(passes){
   initial.set(world);
   let src=world,dst=scratch;
   for(let pass=0;pass<passes;pass++){
    for(let i=0;i<size;i++){
     const n=starts[i+1]-starts[i],k=3*i;
     let x=0,y=0,z=0;
     for(let e=starts[i];e<starts[i+1];e++){
      const j=3*neighbors[e];x+=src[j];y+=src[j+1];z+=src[j+2];
     }
     const w=n ? (1-anchor)*.7/n : 0,h=n ? (1-anchor)*.3 : 1-anchor;
     dst[k]=anchor*initial[k]+h*src[k]+w*x;
     dst[k+1]=anchor*initial[k+1]+h*src[k+1]+w*y;
     dst[k+2]=anchor*initial[k+2]+h*src[k+2]+w*z;
    }
    const swap=src;src=dst;dst=swap;
   }
   world.set(src);
  }
  for(let pass=0;pass<6;pass++){
   let changed=false;
   for(let i=0;i<size;i++)for(let e=starts[i];e<starts[i+1];e++){
    const j=neighbors[e];if(j<=i)continue;
    const a=3*i,b=3*j,x=world[b]-world[a],y=world[b+1]-world[a+1],z=world[b+2]-world[a+2];
    const len2=x*x+y*y+z*z,limit=limits[e];
    if(len2<=limit*limit)continue;
    const w=.5*(1-limit/Math.sqrt(len2));changed=true;
    world[a]+=w*x;world[a+1]+=w*y;world[a+2]+=w*z;
    world[b]-=w*x;world[b+1]-=w*y;world[b+2]-=w*z;
   }
   if(!changed)break;
  }
 };
}
function bindEdits({ids,nodes},faces,weights,inverses,valid,filter){
 const size=nodes.length;
 const output=new Float32Array(ids.length*3),world=new Float32Array(size*3),counts=new Uint32Array(size);
 const v=new T.Vector3(),matrix=new T.Matrix3();
 for(let i=0;i<ids.length;i++)if(valid[i])counts[ids[i]]++;
 function project(field,broad){
  world.fill(0);
  for(let i=0;i<ids.length;i++)if(valid[i]){
   const dst=ids[i]*3;
   for(let k=0;k<3;k++){
    const src=faces[3*i+k]*3,w=weights[3*i+k]/counts[ids[i]];
    for(let j=0;j<3;j++)world[dst+j]+=w*field[src+j];
   }
  }
  filter(world,broad?5:0,.18);
 }
 let saved;
 function apply(field,broad,fine){
  project(field,broad);
  if(fine){
   saved??=new Float32Array(world.length);
   saved.set(world);project(fine,false);
   for(let i=0;i<world.length;i++)world[i]+=saved[i];
  }
  // All copies of a seam point share the same displacement in world space.
  for(let i=0;i<ids.length;i++)v.fromArray(world,3*ids[i]).applyMatrix3(matrix.fromArray(inverses,9*i)).toArray(output,3*i);
 }
 return {apply,output};
}
function floatAttribute(attr){
 const out=new Float32Array(attr.count*attr.itemSize);
 for(let i=0;i<attr.count;i++)for(let k=0;k<attr.itemSize;k++)out[i*attr.itemSize+k]=attr.getComponent(i,k);
 return new T.BufferAttribute(out,attr.itemSize);
}
// Share immutable attributes and native morph buffers instead of duplicating
// potentially hundreds of large targets. Only mutable attributes get copies.
function editableGeometry(original){
 const g=new T.BufferGeometry();
 g.name=original.name;g.setIndex(original.index);
 for(const [name,a] of Object.entries(original.attributes))g.setAttribute(name,['position','normal','tangent'].includes(name)?floatAttribute(a):a);
 g.morphAttributes=original.morphAttributes;g.morphTargetsRelative=original.morphTargetsRelative;
 for(const group of original.groups)g.addGroup(group.start,group.count,group.materialIndex);
 g.setDrawRange(original.drawRange.start,original.drawRange.count);
 return g;
}
export function createRegisteredShape(records,bodyIds,followIds=[]){
 const entries=records.map(r=>{
  const original=r.mesh.geometry,g=editableGeometry(original),base=g.attributes.position.array.slice(),
   normals=g.attributes.normal?.array.slice(),tangents=g.attributes.tangent?.array.slice();
  // Record the change in geometric normals, preserving source split/custom
  // normals at the neutral baseline rather than replacing them with a new mesh.
  g.computeVertexNormals();const geometric=g.attributes.normal.array.slice();
  if(normals)g.attributes.normal.array.set(normals);
  r.mesh.geometry=g;return {...r,original,g,base,normals,tangents,geometric};
 });
 // Release renderer-side buffers for replaced geometries; the CPU source
 // remains intact for reset, and any unmodified shared mesh can re-upload.
 for(const original of new Set(entries.map(r=>r.original)))original.dispose();
 const values={build:50,muscle:50,abs:0};
 function set(next={},additional=null,broad=false,fine=null){
  for(const key of commonShapeKeys)if(Number.isFinite(next[key]))values[key]=clamp(Math.round(next[key]),0,100);
  const a=(values.build-50)/50,b=(values.muscle-50)/50;
  const [lean,strong]=abdominalWeights(values.build/100,values.muscle/100,values.abs/100);
  if(additional)for(const r of entries)r.project?.(additional,broad,fine);
  const active=!!additional||a!==0||b!==0||values.abs!==0,p=new T.Vector3(),t=new T.Vector3();
  for(const r of entries){
   const g=r.g,pos=g.attributes.position.array,norm=g.attributes.normal.array,tangent=g.attributes.tangent;
   const f=r.fields[a<0?0:1],h=r.fields[b<0?2:3],aw=Math.abs(a),bw=muscleStrength(a,b);
   for(let i=0;i<pos.length;i++)pos[i]=r.base[i]+aw*f[i]+bw*h[i];
   if(additional&&r.extra)for(let i=0;i<pos.length;i++)pos[i]+=r.extra[i];
   if(values.abs&&r.fields.length>=6){
    const low=r.fields[4],high=r.fields[5];
    for(let i=0;i<pos.length;i++)pos[i]+=lean*low[i]+strong*high[i];
   }
   g.attributes.position.needsUpdate=true;
   if(active){
    g.computeVertexNormals();
    if(r.normals)for(let i=0;i<norm.length;i+=3){
     p.fromArray(norm,i).sub(t.fromArray(r.geometric,i)).add(t.fromArray(r.normals,i)).normalize().toArray(norm,i);
    }
    if(tangent)for(let i=0;i<tangent.count;i++){
     p.fromArray(norm,i*3);t.fromArray(r.tangents,i*4).addScaledVector(p,-t.dot(p)).normalize();
     tangent.setXYZW(i,t.x,t.y,t.z,r.tangents[i*4+3]);
    }
   }else{norm.set(r.normals||r.geometric);if(tangent)tangent.array.set(r.tangents);}
   g.attributes.normal.needsUpdate=true;if(tangent)tangent.needsUpdate=true;
   g.boundingBox=g.boundingSphere=null;r.mesh.boundingBox=r.mesh.boundingSphere=null;
  }
 }
 function dispose(){for(const r of entries){r.mesh.geometry=r.original;r.mesh.boundingBox=r.mesh.boundingSphere=null;r.g.dispose();}}
 function snapshot(){return {version:1,body:bodyIds.slice(),follow:followIds.slice(),values:{...values}};}
 return {entries,values,set,dispose,snapshot};
}
