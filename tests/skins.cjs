const choosePose=require('./choose-pose.cjs');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
(async()=>{
 const dir=path.resolve(__dirname,'../vendor/bundled/skins'),catalog=JSON.parse(fs.readFileSync(path.join(dir,'catalog.json')));
 assert.equal(catalog.length,56);
 assert.deepEqual(Object.fromEntries([...new Set(catalog.map(s=>s.pack))].map(pack=>[pack,catalog.filter(s=>s.pack===pack).length])),{'Natural female':23,'Natural male':13,'Fantasy and other':20});
 for(const s of catalog){
  assert.equal(s.license,'CC0');const bytes=fs.readFileSync(path.join(dir,s.id+'.bin'));
  for(const name of ['map','normalMap','bumpMap'])if(s[name]){
   const [offset,length]=s[name];assert(offset>=0&&length>12&&offset+length<=bytes.length);
   assert.equal(bytes.toString('ascii',offset,offset+4),'RIFF');assert.equal(bytes.toString('ascii',offset+8,offset+12),'WEBP');
  }
 }
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route(/\/app\.js(?:\?.*)?$/,async route=>{
   const r=await route.fetch();await route.fulfill({response:r,body:await r.text()+`
    window.skinState=()=>{const mesh=bodyRig?.mesh,g=mesh?.geometry,preview=detailPreview?.children[0]?.geometry;return {supported:bodyRig?.skinSupported,appearance:bodyRig?.appearance,uv:g?.attributes.uv?.count,vertices:g?.attributes.position.count,finite:g?.attributes.position.array.every(Number.isFinite),textured:Array.isArray(mesh?.material),eyePhysical:mesh?.material?.[1]?.isMeshPhysicalMaterial,eyeClearcoat:mesh?.material?.[1]?.clearcoat,normal:!!mesh?.material?.[0]?.normalMap,bump:!!mesh?.material?.[0]?.bumpMap,preview:preview?{uv:preview.attributes.uv?.count,vertices:preview.attributes.position.count,finite:preview.attributes.uv?.array.every(Number.isFinite),groups:preview.groups}:null,hair:accessories.find(a=>catalog[a.source?.asset]?.hair)?.mesh.material.color.getHexString()};};
   `});
  });
  await page.goto(process.env.POSER_URL||'http://127.0.0.1:9789');
  await page.waitForSelector('#appearance');await page.waitForFunction(()=>document.querySelector('#skin-select').options.length===57);
  await page.uncheck('#base');await page.uncheck('#repair');await page.uncheck('#markers');
  const state=()=>page.evaluate(()=>window.skinState());
  assert((await state()).supported);assert.equal((await state()).uv,(await state()).vertices);
  const download=async selector=>{const result=page.waitForEvent('download');await page.click(selector);return fs.readFileSync(await (await result).path());};
  const plain=await download('#export');
  for(const [id,map] of [['toigo_light_skin_female_freckles',null],['mindfront_aksel_skin','normal'],['sohh_female_zombie_skin','bump']]){
   await page.selectOption('#skin-select',id);await page.waitForFunction(id=>window.skinState().appearance.skin===id,id);
   const s=await state();assert(s.textured&&s.finite);if(map)assert(s[map]);
  }
  const textured=await download('#export');assert.deepEqual(textured,plain,'skin-only change leaves STL unchanged');
  await page.check('#clay-view');assert(!(await state()).textured);await page.uncheck('#clay-view');assert((await state()).textured);
  await page.selectOption('#shape-preset','Dwarf');await choosePose(page,'run01');
  assert.equal(await page.locator('#eye-picker button').count(),9);await page.click('#eye-picker [data-eye="bluegreen"]');await page.waitForFunction(()=>window.skinState().appearance.eye==='bluegreen');assert((await state()).eyePhysical);assert.equal((await state()).eyeClearcoat,1);await page.locator('#hair-color').fill('#bd905e');
  await page.click('[data-slot="Head"]');await page.selectOption('#catalog-items','hair-quiff');await page.click('#equip-catalog');
  await page.waitForFunction(()=>window.skinState().hair==='bd905e');
  for(const quality of ['1','2']){
   await page.selectOption('#quality',quality);await page.click('#preview-detail');await page.waitForFunction(()=>window.skinState().preview?.uv);
   const p=(await state()).preview;assert(p.finite&&p.uv===p.vertices);assert.equal(p.groups.reduce((n,g)=>n+g.count,0),p.vertices);
   await page.click('#preview-detail');
  }
  const saved=JSON.parse(await download('#save'));assert.equal(saved.appearance.skin,'sohh_female_zombie_skin');assert.equal(saved.appearance.eye,'bluegreen');assert.equal(saved.appearance.hair,'#bd905e');
  await page.locator('#project-file').setInputFiles({name:'skin.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(saved))});
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');
  const restored=await state();assert(restored.textured&&restored.bump&&restored.hair==='bd905e');assert.deepEqual(restored.appearance,saved.appearance);
  await page.selectOption('#skin-select','');await page.waitForFunction(()=>!window.skinState().appearance.skin);assert(!(await state()).textured);
  assert.deepEqual(errors,[]);console.log('56 skin assets, 3 packs, UVs, normal/bump maps, clay toggle, unchanged STL, morphs, detail and project roundtrip passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
