const choosePose=require('./choose-pose.cjs');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');

(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,
  args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:850}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(90000);
  await page.route(/\/app\.js(?:\?.*)?$/,async route=>{
   const r=await route.fetch();await route.fulfill({response:r,body:await r.text()+`
    window.exportExpected=()=>{
     root.updateMatrixWorld(true);
     const meshes=[];
     root.traverseVisible(o=>{if(o.isMesh)meshes.push({points:[...posedPoints(o)],index:o.geometry.index?.count||o.geometry.attributes.position.count});});
     return meshes;
    };
    window.readExport=async bytes=>{
     const {scene:s}=await gltfLoader().parseAsync(Uint8Array.from(bytes).buffer,'');
     s.updateMatrixWorld(true);
     const meshes=[];
     s.traverse(o=>{if(o.isMesh)meshes.push({name:o.name,points:[...posedPoints(o)],index:o.geometry.index?.count||o.geometry.attributes.position.count,
      skin:!!o.isSkinnedMesh,morph:!!o.morphTargetInfluences,uv:!!o.geometry.attributes.uv,
      color:!!o.material.map,normal:!!o.material.normalMap});});
     return meshes;
    };
   `});
  });
  const status=s=>page.waitForFunction(s=>document.querySelector('#status').textContent.includes(s),s);
  const download=async()=>{const d=page.waitForEvent('download');await page.click('#export-glb');const f=await d;return {name:f.suggestedFilename(),data:fs.readFileSync(await f.path())};};
  const json=data=>{
   assert.equal(data.toString('ascii',0,4),'glTF');assert.equal(data.readUInt32LE(4),2);assert.equal(data.readUInt32LE(8),data.length);
   return JSON.parse(data.toString('utf8',20,20+data.readUInt32LE(12)));
  };
  await page.goto(process.env.POSER_URL||'http://127.0.0.1:9789');await status('pose controls');
  await page.uncheck('#base');await page.selectOption('#quality','0');
  await choosePose(page,'fight02');
  await page.selectOption('#anchor','wrist.R');
  await page.setInputFiles('#stl-file',{name:'prop.obj',mimeType:'text/plain',buffer:Buffer.from('v 0 0 0\nv 0.1 0 0\nv 0 0.1 0\nf 1 2 3\n')});
  await page.waitForFunction(()=>document.querySelector('#item-count').textContent.includes('1'));
  const expected=await page.evaluate(()=>window.exportExpected());
  const {name,data}=await download();assert.equal(name,'poser-makehuman.glb');
  const j=json(data);assert(!j.skins&&!j.animations&&!j.cameras);
  const imported=await page.evaluate(b=>window.readExport(b),[...data]);
  assert.equal(imported.length,expected.length);
  for(let k=0;k<expected.length;k++){
   const a=expected[k],b=imported[k];assert(!b.skin&&!b.morph);assert.equal(a.index,b.index);assert.equal(a.points.length,b.points.length);
   for(let i=0;i<a.points.length;i++)assert(Math.abs(a.points[i]*32/1700-b.points[i])<1e-7,'posed world point mismatch');
  }
  // Smooth/Fine applies actual geometry detail to the human; base is optional.
  await page.check('#base');await page.selectOption('#quality','1');
  const smooth=json((await download()).data);
  assert(smooth.nodes.some(n=>n.name==='Print base'));
  assert(smooth.accessors.some(a=>a.type==='SCALAR'&&a.count>j.accessors.filter(x=>x.type==='SCALAR').reduce((n,x)=>Math.max(n,x.count),0)));
  // Synthetic textured, skinned and morphed mesh tests native attributes,
  // matching geometry, reflection, material groups and embedded normal maps.
  const fixture=await page.evaluate(async()=>{
   const T=await import('three'),{GLTFExporter}=await import('three/addons/exporters/GLTFExporter.js');
   const g=new T.BufferGeometry();
   g.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,0,1,0,1,1,0],3));
   g.setAttribute('uv',new T.Float32BufferAttribute([0,0,1,0,0,1,1,1],2));
   g.setAttribute('uv1',g.attributes.uv.clone());
   g.setAttribute('color',new T.Float32BufferAttribute(new Array(12).fill(.5),3));
   g.setAttribute('skinIndex',new T.Uint16BufferAttribute(new Array(16).fill(0),4));
   g.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0],4));
   g.setIndex([0,1,2,2,1,3]);g.computeVertexNormals();
   g.setAttribute('tangent',new T.Float32BufferAttribute([1,0,0,1,1,0,0,1,1,0,0,1,1,0,0,1],4));
   g.morphAttributes.position=[new T.Float32BufferAttribute([0,0,0,0,0,0,0,.4,0,0,.4,0],3)];g.morphTargetsRelative=true;
   const tex=color=>{const c=document.createElement('canvas');c.width=c.height=4;const ctx=c.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,4,4);return new T.CanvasTexture(c);};
   const map=tex('#9a7241'),normalMap=tex('#8080ff');map.colorSpace=T.SRGBColorSpace;
   const mat=new T.MeshStandardMaterial({map,normalMap,vertexColors:true});
   const mesh=new T.SkinnedMesh(g,mat);mesh.name='Textured rig';
   const bone=new T.Bone();bone.name='Joint';mesh.add(bone);mesh.bind(new T.Skeleton([bone]));mesh.morphTargetInfluences[0]=.75;
   const scene=new T.Scene();scene.add(mesh);scene.updateMatrixWorld(true);
   return [...new Uint8Array(await new GLTFExporter().parseAsync(scene,{binary:true}))];
  });
  await page.setInputFiles('#glb-file',{name:'fixture.glb',mimeType:'model/gltf-binary',buffer:Buffer.from(fixture)});
  await page.waitForFunction(()=>document.querySelector('#figure-name').textContent==='Imported GLB');
  await page.uncheck('#base');await page.check('#glb-clay');await page.selectOption('#quality','0');
  const native=json((await download()).data);
  assert(!native.skins);assert(native.images.length>=2);assert(native.images.every(i=>Number.isInteger(i.bufferView)&&!i.uri));
  assert(native.materials.some(m=>m.normalTexture&&m.pbrMetallicRoughness.baseColorTexture));
  const p=native.meshes[0].primitives[0];assert(p.attributes.TEXCOORD_0!==undefined&&p.attributes.TEXCOORD_1!==undefined&&p.attributes.TANGENT!==undefined&&p.attributes.COLOR_0!==undefined);
  assert(!p.targets&&p.attributes.JOINTS_0===undefined&&p.attributes.WEIGHTS_0===undefined);
  assert.deepEqual(errors,[]);
  console.log('GLB toolbar download, posed geometry, equipment, print scale, base, refinement, embedded textures, UVs, tangents, vertex colours and static mesh checks passed.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
