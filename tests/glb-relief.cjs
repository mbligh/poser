const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');

// Small self-contained rigged tetrahedron with a synthetic sinusoidal tangent
// normal map and brown base colour. No external asset or encoder needed.
function fixture(){
 const chunks=[],views=[];
 function add(b){const data=Buffer.from(b.buffer,b.byteOffset,b.byteLength),offset=chunks.reduce((n,x)=>n+x.length,0);views.push({buffer:0,byteOffset:offset,byteLength:data.length});chunks.push(data,Buffer.alloc((4-data.length%4)%4));return views.length-1;}
 add(new Float32Array([-1,-1,-1,1,-1,-1,0,1,-1,0,0,1]));
 add(new Float32Array([0,0,1,0,.5,1,.5,.5]));
 add(new Uint8Array(16));
 add(new Float32Array([1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0]));
 add(new Uint16Array([0,2,1,0,1,3,1,2,3,2,0,3]));
 add(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAATUlEQVR4nO3NoRGAMBQE0QX5zZ/UgkyKozhoBZuJiaYAFDPgduWJe8u2X4VoZGUUZidO8mB0ZiEq2d7sz5+VnxMQEBAQEBAQEBAQ+Kob448f9JNAUCMAAAAASUVORK5CYII=','base64'));
 add(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOYFmoEAAKiAR5tCAl1AAAAAElFTkSuQmCC','base64'));
 const bin=Buffer.concat(chunks),json={
  asset:{version:'2.0'},scene:0,scenes:[{nodes:[0,1]}],nodes:[{mesh:0,skin:0},{name:'Joint'}],skins:[{joints:[1]}],
  meshes:[{primitives:[{attributes:{POSITION:0,TEXCOORD_0:1,JOINTS_0:2,WEIGHTS_0:3},indices:4,material:0}]}],
  materials:[{pbrMetallicRoughness:{baseColorTexture:{index:1},metallicFactor:0,roughnessFactor:.75},normalTexture:{index:0}}],
  images:[{bufferView:5,mimeType:'image/png'},{bufferView:6,mimeType:'image/png'}],textures:[{source:0},{source:1}],
  buffers:[{byteLength:bin.length}],bufferViews:views,accessors:[
   {bufferView:0,componentType:5126,count:4,type:'VEC3',min:[-1,-1,-1],max:[1,1,1]},
   {bufferView:1,componentType:5126,count:4,type:'VEC2'},
   {bufferView:2,componentType:5121,count:4,type:'VEC4'},
   {bufferView:3,componentType:5126,count:4,type:'VEC4'},
   {bufferView:4,componentType:5123,count:12,type:'SCALAR'}
  ]
 };
 const raw=Buffer.from(JSON.stringify(json)),padded=Buffer.alloc(Math.ceil(raw.length/4)*4,32);raw.copy(padded);
 const header=Buffer.alloc(12),jh=Buffer.alloc(8),bh=Buffer.alloc(8);
 header.write('glTF');header.writeUInt32LE(2,4);header.writeUInt32LE(28+padded.length+bin.length,8);
 jh.writeUInt32LE(padded.length);jh.write('JSON',4);bh.writeUInt32LE(bin.length);bh.writeUInt32LE(0x004e4942,4);
 return Buffer.concat([header,jh,padded,bh,bin]);
}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:850}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'){errors.push(m.text());console.error(m.text());}});
  page.setDefaultTimeout(90000);
  await page.route(/\/app\.js(?:\?.*)?$/,async route=>{
   const r=await route.fetch();await route.fulfill({response:r,body:await r.text()+`
    window.glbState=()=>({materials:[...glbMaterials.keys()].map(o=>({color:!!o.material.map,normal:!!o.material.normalMap,vertices:o.geometry.attributes.position.count})),
      preview:detailPreview?.children.map(o=>({color:!!o.material.map,normal:!!o.material.normalMap,triangles:(o.geometry.index?.count||o.geometry.attributes.position.count)/3,finite:o.geometry.attributes.position.array.every(Number.isFinite)}))});
    window.previewSTL=()=>{const group=new T.Group(),mm=num('height')/1.7;
     for(const mesh of detailPreview.children){const g=mesh.geometry.clone();g.rotateX(Math.PI/2);g.scale(mm,mm,mm);group.add(new T.Mesh(g));}
     const data=new STLExporter().parse(group,{binary:true});disposable(group);return b64(data.buffer);
    };
   `});
  });
  const status=s=>page.waitForFunction(s=>document.querySelector('#status').textContent.includes(s),s);
  const download=async id=>{const d=page.waitForEvent('download');await page.click(id);return fs.readFileSync(await(await d).path());};
  const file=(name,buffer)=>({name,buffer,mimeType:'application/octet-stream'});
  const compareGeometry=(a,b)=>{
   assert.equal(a.length,b.length);const n=a.readUInt32LE(80);
   assert.equal(b.readUInt32LE(80),n);
   for(let i=0;i<n;i+=Math.max(1,Math.floor(n/2000)))for(let v=0;v<9;v++){
    const off=84+50*i+12+4*v;
    assert(Math.abs(a.readFloatLE(off)-b.readFloatLE(off))<.0001);
   }
  };
  for(const {name,buffer} of [{name:'normal-map.glb',buffer:fixture()},...process.argv.slice(2).map(p=>({name:path.basename(p),buffer:fs.readFileSync(p)}))]){
   await page.goto(process.env.POSER_URL||'http://127.0.0.1:9789');await status('pose controls');
   await page.setInputFiles('#glb-file',file(name,buffer));
   await page.waitForFunction(()=>document.querySelector('#figure-name').textContent==='Imported GLB');
   await page.locator('#glb-relief').waitFor();
   const initial=await page.evaluate(()=>window.glbState());assert(initial.materials.some(m=>m.color&&m.normal));
   await page.check('#glb-clay');
   assert((await page.evaluate(()=>window.glbState())).materials.every(m=>!m.color&&m.normal));
   await page.uncheck('#base');await page.uncheck('#repair');await page.selectOption('#quality','0');
   const draft=await download('#export'),orig=draft.readUInt32LE(80);
   await page.selectOption('#quality','1');await page.locator('#glb-relief').fill('0');
   compareGeometry(await download('#export'),draft);
   await page.locator('#glb-relief').fill('0.15');await page.click('#preview-detail');await status('Detail preview');
   const detail=await page.evaluate(()=>window.glbState());
   assert(detail.preview.every(m=>m.finite&&!m.normal&&!m.color));assert.deepEqual(detail.materials.map(m=>m.vertices),initial.materials.map(m=>m.vertices));
   const preview=Buffer.from(await page.evaluate(()=>window.previewSTL()),'base64');
   const smooth=await download('#export'),n=smooth.readUInt32LE(80);
   assert(n>orig);compareGeometry(preview,smooth);
   // Compare preview and exported triangle coordinates (float transform order
   // can cause a few ULPs of difference). No lighting/texture is involved.

   await page.locator('#glb-relief').fill('0.3');const strong=await download('#export');
   assert.equal(strong.length,smooth.length);
   let change=0;for(let i=0;i<n;i+=Math.max(1,Math.floor(n/4000)))for(let v=0;v<9;v++){
    const off=84+50*i+12+4*v,a=smooth.readFloatLE(off),b=strong.readFloatLE(off);
    assert(Number.isFinite(a)&&Number.isFinite(b));change=Math.max(change,Math.abs(a-b));
   }
   assert(change>.005,'strength must change actual vertex coordinates');
   const saved=JSON.parse(await download('#save'));assert.deepEqual(saved.glbAppearance,{clay:true,relief:.3});
   await page.setInputFiles('#project-file',file('relief.json',Buffer.from(JSON.stringify(saved))));await status('Project loaded');
   assert.equal(await page.locator('#glb-relief').inputValue(),'0.3');assert(await page.locator('#glb-clay').isChecked());
   compareGeometry(await download('#export'),strong);
   await page.uncheck('#glb-clay');await page.click('#preview-detail');await status('Detail preview');
   assert((await page.evaluate(()=>window.glbState())).preview.some(m=>m.color&&!m.normal));
   // Fine uses a different adaptive refinement budget and is the
   // intended print setting; verify the real high-density STL too.
   await page.check('#glb-clay');await page.selectOption('#quality','2');
   const fine=await download('#export'),fineCount=fine.readUInt32LE(80);
   assert(fineCount>=n);assert.equal(fine.length,84+50*fineCount);
   for(let i=0;i<fineCount;i++)for(let v=0;v<9;v++)assert(Number.isFinite(fine.readFloatLE(84+50*i+12+4*v)));
   console.log(name+': '+orig+' → '+n+' Smooth / '+fineCount+' Fine triangles; strength changed coordinates by '+change.toFixed(3)+' mm; preview, export and project roundtrip passed.');
  }
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
