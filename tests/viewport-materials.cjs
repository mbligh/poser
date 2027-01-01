// Run against ./serve with the bundled assets and Playwright/Chromium.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&m.text().includes('THREE.WebGLProgram'))errors.push(m.text());});
  await page.route(/\/app\.js(?:\?.*)?$/,async route=>{
   const r=await route.fetch();await route.fulfill({response:r,body:await r.text()+`
    const testMesh=()=>kind==='glb'?[...glbMaterials.keys()][0]:(activeTopology()||bodyRig.mesh);
    const testMat=()=>{const m=testMesh().material;return Array.isArray(m)?m[0]:m;};
    window.diagnosticTest={
     ready:()=>!!model&&!loading,
     source:()=>({map:!!testMat().map,normal:!!testMat().normalMap,bump:!!testMat().bumpMap}),
     capture:()=>renderViewport(()=>{
      const m=testMat();return {type:m.type,map:!!m.map,normal:!!m.normalMap,bump:!!m.bumpMap,image:renderer.domElement.toDataURL()};
     }),
     prepareImported(){
      // The bundled GLB is an actual rigged import, but has no skin maps.
      // Assign synthetic maps to its original material to test the GLB path.
      const m=testMat(),tex=rgba=>{const t=new T.DataTexture(new Uint8Array(rgba),2,2);t.needsUpdate=true;return t;};
      m.map=tex([120,80,50,255,90,150,90,255,100,80,50,255,120,70,100,255]);
      m.normalMap=tex([160,128,240,255,96,128,240,255,160,128,240,255,96,128,240,255]);
      m.bumpMap=tex([10,10,10,255,240,240,240,255,10,10,10,255,240,240,240,255]);m.needsUpdate=true;
     }
    };
   `});
  });
  await page.goto(process.env.POSER_URL||'http://127.0.0.1:9789');
  await page.waitForFunction(()=>window.diagnosticTest?.ready());
  await page.selectOption('#skin-select','xhado84_young_asian_female_body_suit_gold');
  await page.waitForFunction(()=>{const m=window.diagnosticTest.source();return m.map&&m.normal&&m.bump;});
  async function check(panel){
   const control=key=>page.locator('#'+panel+' [data-viewport-material="'+key+'"]');
   const capture=()=>page.evaluate(()=>window.diagnosticTest.capture());
   for(const key of ['normalMaps','bumpMaps','lighting'])assert(await control(key).isChecked());
   const original=await capture();
   assert(original.map&&original.normal&&original.bump);
   await control('normalMaps').uncheck();let s=await capture();assert(!s.normal&&s.bump);
   await control('normalMaps').check();await control('bumpMaps').uncheck();s=await capture();assert(s.normal&&!s.bump);
   await control('lighting').uncheck();s=await capture();
   assert.equal(s.type,'MeshBasicMaterial');assert(s.map&&!s.normal&&!s.bump);assert.notEqual(s.image,original.image);
   await control('lighting').check();s=await capture();assert(s.normal&&!s.bump);
   await control('bumpMaps').check();s=await capture();assert(s.normal&&s.bump&&s.type===original.type);
   assert.deepEqual(await page.evaluate(()=>window.diagnosticTest.source()),{map:true,normal:true,bump:true});
  }
  assert.equal(await page.inputValue('#topology-select'),'hm08_detailed');
  await check('appearance');
  await page.selectOption('#topology-select','');
  await page.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('Topology:'));
  await check('appearance');
  await page.locator('#glb-file').setInputFiles(path.resolve(__dirname,'../vendor/bundled/MakeHuman.glb'));
  await page.waitForFunction(()=>window.diagnosticTest.ready()&&!document.querySelector('#glb-appearance').hidden);
  await page.evaluate(()=>window.diagnosticTest.prepareImported());
  await check('glb-appearance');
  assert.deepEqual(errors,[]);
  console.log('HM08 Detailed, HM08 Standard and imported GLB viewport diagnostic controls passed.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
