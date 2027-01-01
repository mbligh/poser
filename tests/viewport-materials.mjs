import assert from 'node:assert/strict';
import * as T from 'three';
import {createViewportMaterials} from '../viewport-materials.js';

const view=createViewportMaterials(),root=new T.Group(),preview=new T.Group();
const map=new T.Texture(),normalMap=new T.Texture(),bumpMap=new T.Texture(),alphaMap=new T.Texture(),clearcoatNormalMap=new T.Texture();
const skin=new T.MeshStandardMaterial({map,normalMap,bumpMap,alphaMap,color:0xccaa88,
 normalScale:new T.Vector2(.65,.65),bumpScale:.002,alphaTest:.2,side:T.DoubleSide});
const eyes=new T.MeshPhysicalMaterial({map,clearcoat:1,clearcoatNormalMap,roughness:.3});
const imported=new T.MeshPhysicalMaterial({map,normalMap,bumpMap,clearcoatNormalMap,alphaMap,
 color:0xcccccc,opacity:.75,transparent:true,depthWrite:false,vertexColors:true,aoMap:new T.Texture()});
const mats=[skin,eyes],standard=new T.SkinnedMesh(new T.BufferGeometry(),mats);
const detailed=new T.SkinnedMesh(new T.BufferGeometry(),mats);
const external=new T.SkinnedMesh(new T.BufferGeometry(),imported);
const baked=new T.Mesh(new T.BufferGeometry(),imported);
root.add(standard,detailed,external);preview.add(baked);
let disposed=0;
for(const m of [skin,eyes,imported,map,normalMap,bumpMap,alphaMap,clearcoatNormalMap])m.addEventListener('dispose',()=>disposed++);
const all={normalMaps:true,bumpMaps:true,lighting:true};
const render=(options,draw)=>view.render([root,preview],{...all,...options},draw);
const restored=()=>{
 assert.equal(standard.material,mats);assert.equal(detailed.material,mats);
 assert.equal(external.material,imported);assert.equal(baked.material,imported);
 assert.equal(skin.map,map);assert.equal(skin.normalMap,normalMap);assert.equal(skin.bumpMap,bumpMap);
 assert.equal(imported.clearcoatNormalMap,clearcoatNormalMap);assert.equal(disposed,0);
};
render({},restored);
let oldVariant;
render({normalMaps:false},()=>{
 const m=standard.material[0];oldVariant=m;assert.notEqual(m,skin);
 assert.equal(m.normalMap,null);assert.equal(m.bumpMap,bumpMap);assert.equal(m.map,map);
 assert.equal(standard.material[1].clearcoatNormalMap,null);assert.equal(standard.material[1].clearcoat,1);
 assert.equal(detailed.material[0],m);assert.equal(external.material,baked.material);
 assert.equal(external.material.clearcoatNormalMap,null);
});restored();
imported.roughness=.14;
skin.color.setHex(0x123456);
render({normalMaps:false},()=>{
 assert.equal(standard.material[0],oldVariant);assert.equal(oldVariant.color.getHex(),0x123456);
 assert.equal(external.material.roughness,.14);
});restored();
render({bumpMaps:false},()=>{
 assert.equal(standard.material[0].normalMap,normalMap);assert.equal(standard.material[0].bumpMap,null);
 assert.equal(standard.material[1],eyes);
 assert.equal(external.material.clearcoatNormalMap,clearcoatNormalMap);
});restored();
render({normalMaps:false,bumpMaps:false},()=>{
 assert.equal(external.material.normalMap,null);assert.equal(external.material.bumpMap,null);
});restored();
for(const normalMaps of [true,false])for(const bumpMaps of [true,false]){
 render({lighting:false,normalMaps,bumpMaps},()=>{
  const m=external.material;
  assert.ok(m.isMeshBasicMaterial);assert.equal(m.map,map);assert.equal(m.alphaMap,alphaMap);
  assert.equal(m.color.getHex(),imported.color.getHex());assert.equal(m.opacity,.75);
  assert.equal(m.transparent,true);assert.equal(m.depthWrite,false);assert.equal(m.vertexColors,true);
  assert.equal(m.aoMap,null);assert.equal(m.envMap,null);assert.equal(m.toneMapped,false);
  assert.equal(standard.material[0].side,T.DoubleSide);assert.equal(standard.material[0].alphaTest,.2);
 });restored();
}
render({},restored);
assert.throws(()=>render({lighting:false},()=>{throw Error('render failed');}),/render failed/);restored();
view.clear();restored();
console.log('Viewport materials: independent map toggles, unlit diffuse, shared materials, preview, edits and exception-safe restoration passed.');
