// Import-time registration and a small common parametric deformation field.
// The source mesh, skin, bind transforms and materials are not replaced.
import * as T from 'three';

export const commonShapeKeys=['build','muscle'];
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
  return {ids:best.ids,weights:[bary.x,bary.y,bary.z],distance:Math.sqrt(dist)};
 };
}
export function referenceSurface(rig,alignment){
 const bones=rig.mesh.skeleton.bones.map(b=>region(b.userData.name||b.name));
 const masks=rig.indices.map((_,i)=>weightsMask(rig.mesh,i,bones));
 return buildSurfaceMap(alignment.positions,rig.restIndex,masks);
}

// Map reference morph displacements through the aligned reference's local
// Jacobian rather than copying absolute target surface positions.
// The imported muscle endpoints are CC0 combined muscle/weight targets
// minus the corresponding weight-only target. Decode separately so the
// existing MakeHuman shape pack and its original macro controls stay intact.
export function decodeMuscleFields(buffer,count){
 if(!(buffer instanceof ArrayBuffer)||buffer.byteLength!==4+count*3*2*2||new DataView(buffer).getUint32(0,true)!==count)
  throw Error('Anatomical muscle field does not match the reference mesh.');
 return [new Int16Array(buffer,4,count*3),new Int16Array(buffer,4+count*3*2,count*3)];
}
export function alignedDeltas(rig,alignment,packed=null){
 const out=new Float32Array(rig.indices.length*3),v=new T.Vector3(),base=new T.Vector3();
 rig.indices.forEach((id,i)=>{
  if(packed)v.fromArray(packed,id*3).multiplyScalar(.00001);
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
export function transferShapeFields(candidate,adapter,nearest,referenceFields,scale){
 const {mesh}=candidate,n=candidate.vertices,regions=mesh.skeleton.bones.map(b=>boneRegion(b,adapter));
 const fields=referenceFields.map(()=>new Float32Array(n*3));
 const linears=linearSkin(mesh),inverse=new T.Matrix3(),p=new T.Vector3(),v=new T.Vector3(),d=new T.Vector3();
 const max=.20*scale,full=.065*scale;
 let matched=0,weighted=0;
 for(let i=0;i<n;i++){
  const mask=weightsMask(mesh,i,regions);if(!mask)continue;weighted++;
  mesh.getVertexPosition(i,p).applyMatrix4(mesh.matrixWorld);
  const match=nearest(p,mask,max);if(!match||!localInverse(mesh,i,linears,inverse))continue;
  matched++;
  // Far protrusions (hair, skirts, unusual features) get progressively
  // less displacement, not an arbitrary unrelated surface correspondence.
  const fade=1-T.MathUtils.smoothstep(match.distance,full,max);
  for(let j=0;j<fields.length;j++){
   v.set(0,0,0);
   match.ids.forEach((id,k)=>v.addScaledVector(d.fromArray(referenceFields[j],id*3),match.weights[k]));
   v.multiplyScalar(fade).applyMatrix3(inverse).toArray(fields[j],i*3);
  }
 }
 return {...candidate,fields,matched,weighted};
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
 const values={build:50,muscle:50};
 function set(next={}){
  for(const key of commonShapeKeys)if(Number.isFinite(next[key]))values[key]=clamp(Math.round(next[key]),0,100);
  const a=(values.build-50)/50,b=(values.muscle-50)/50;
  const active=a!==0||b!==0,p=new T.Vector3(),t=new T.Vector3();
  for(const r of entries){
   const g=r.g,pos=g.attributes.position.array,norm=g.attributes.normal.array,tangent=g.attributes.tangent;
   const f=r.fields[a<0?0:1],h=r.fields[b<0?2:3],aw=Math.abs(a),bw=Math.abs(b);
   for(let i=0;i<pos.length;i++)pos[i]=r.base[i]+aw*f[i]+bw*h[i];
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
