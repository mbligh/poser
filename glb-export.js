// Static glTF snapshot of the editable scene. Never hand the live rig or
// editor objects to GLTFExporter (or mutate their geometry/materials).
import * as T from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

export function posedPoints(mesh){
 const count=mesh.geometry.attributes.position.count,points=new Float32Array(count*3),p=new T.Vector3();
 for(let i=0;i<count;i++)mesh.getVertexPosition(i,p).applyMatrix4(mesh.matrixWorld).toArray(points,3*i);
 return points;
}

// Match the renderer's morph-normal and skin-direction transforms, including
// custom split normals and explicit tangent handedness from imported GLBs.
export function posedGeometry(mesh,points=posedPoints(mesh)){
 const source=mesh.geometry,g=new T.BufferGeometry(),count=points.length/3;
 const mirrored=mesh.matrixWorld.determinant()<0;
 const normalMatrix=new T.Matrix3().getNormalMatrix(mesh.matrixWorld);
 const direction=new T.Vector3(),origin=new T.Vector3(),delta=new T.Vector3();
 g.setAttribute('position',new T.BufferAttribute(points,3));
 for(const [name,a] of Object.entries(source.attributes)){
  if(!/^(uv[0-3]?|color|normal|tangent)$/.test(name))continue;
  if(name!=='normal'&&name!=='tangent'){g.setAttribute(name,a.clone());continue;}
  const out=new Float32Array(count*a.itemSize);
  for(let i=0;i<count;i++){
   direction.fromBufferAttribute(a,i);
   if(name==='normal'){
    const morphs=source.morphAttributes.normal||[];
    for(let j=0;j<morphs.length;j++){
     const weight=mesh.morphTargetInfluences?.[j]||0;
     if(!weight)continue;
     delta.fromBufferAttribute(morphs[j],i);
     if(!source.morphTargetsRelative)delta.sub(new T.Vector3().fromBufferAttribute(a,i));
     direction.addScaledVector(delta,weight);
    }
   }
   if(mesh.isSkinnedMesh){
    origin.set(0,0,0);mesh.applyBoneTransform(i,origin);
    mesh.applyBoneTransform(i,direction).sub(origin);
   }
   if(name==='normal')direction.applyNormalMatrix(normalMatrix);
   else direction.transformDirection(mesh.matrixWorld);
   direction.toArray(out,i*a.itemSize);
   if(name==='tangent')out[i*a.itemSize+3]=a.getW(i)*(mirrored?-1:1);
  }
  g.setAttribute(name,new T.BufferAttribute(out,a.itemSize));
 }
 // An explicit index permits preserving winding of reflected non-indexed
 // meshes and cropping the draw range without dropping UVs or other layers.
 const n=source.index?.count??count;
 const start=Math.min(n,source.drawRange.start),end=Math.min(n,start+source.drawRange.count);
 const indices=[];
 for(let i=start;i+2<end;i+=3){
  const a=source.index?.getX(i)??i,b=source.index?.getX(i+1)??i+1,c=source.index?.getX(i+2)??i+2;
  indices.push(a,mirrored?c:b,mirrored?b:c);
 }
 g.setIndex(indices);
 for(const group of source.groups){
  const a=Math.max(start,group.start),b=Math.min(end,group.start+group.count);
  if(b>a)g.addGroup(a-start,b-a,group.materialIndex);
 }
 if(!g.hasAttribute('normal'))g.computeVertexNormals();
 return g;
}

// The root and print base are the only project geometry. Walk their visible
// descendants, not the stage, so handles, lights, cameras and grid cannot leak.
export function snapshotGLB(root,base,{materialFor=mesh=>mesh.material,geometryFor=posedGeometry,scale=1,include=()=>true}={}){
 const group=new T.Group();group.name='Poser project';group.scale.setScalar(scale);
 try{
  for(const parent of [root,base]){
   if(!parent?.visible)continue;
   parent.updateWorldMatrix(true,true);
   // updateMatrixWorld also refreshes SkinnedMesh.bindMatrixInverse.
   parent.updateMatrixWorld(true);
   parent.traverseVisible(o=>{
    if(!o.isMesh||!o.geometry?.attributes.position||!include(o))return;
    const geometry=geometryFor(o);
    const material=materialFor(o);
    if(!geometry.attributes.position.count||!(geometry.index?.count??geometry.attributes.position.count)){geometry.dispose();return;}
    const mesh=new T.Mesh(geometry,material);mesh.name=o===base?'Print base':o.name||'Mesh';
    group.add(mesh);
   });
  }
  if(!group.children.length)throw Error('No visible project geometry to export.');
  return group;
 }catch(e){disposeGLBSnapshot(group);throw e;}
}
export function disposeGLBSnapshot(group){group.traverse(o=>{if(o.isMesh)o.geometry.dispose();});}
export function encodeGLB(group){
 return new GLTFExporter().parseAsync(group,{binary:true,onlyVisible:true,maxTextureSize:Infinity});
}
