const choosePose=require('./choose-pose.cjs');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route(/\/app\.js(?:\?.*)?$/,async route=>{
   const r=await route.fetch();await route.fulfill({response:r,body:await r.text()+`
   window.hairState=()=>accessories.map(a=>({name:a.name,id:a.source?.asset||a.catalog,hair:!!catalog[a.source?.asset]?.hair,textured:!!a.mesh.material.map,uv:!!a.mesh.geometry.attributes.uv,alpha:a.mesh.material.alphaTest,print:!!a.mesh.userData.printHairGeometry,vertices:a.mesh.geometry.attributes.position.count,sample:Array.from(a.mesh.geometry.attributes.position.array.slice(0,30)),finite:a.mesh.geometry.attributes.position.array.every(Number.isFinite)}));
   `});
  });
  await page.goto(process.env.POSER_URL||'http://127.0.0.1:9789');
  await page.waitForSelector('#clothing');
  await page.uncheck('#markers');await page.uncheck('#repair');await page.uncheck('#base');
  await page.click('[data-slot="Head"]');
  const ids=await page.locator('#catalog-items option').evaluateAll(opts=>opts.map(o=>o.value).filter(id=>id.startsWith('hair-')));
  assert.equal(ids.length,26);
  for(const id of ['hair-long', 'hair-elvs_double_mh_braid', 'hair-elvs_french_braid_variation', 'hair-elvs_unkempt_french_braid', 'hair-rehmanpolanski_hair_bun_brown', 'hair-toigo_blunt_bob', 'hair-toigo_curled_under_bob', 'hair-elvs_adrienne_hair', 'hair-elvs_hazel_hair', 'hair-elvs_keylth_hair', 'hair-elvs_lara_hair', 'hair-elvs_that_80s_babe_hair', 'hair-elvs_short_daisy_hair', 'hair-punkduck_alpha7_curly', 'hair-punkduck_alpha7_long'])assert(ids.includes(id),id);
  const get=()=>page.evaluate(()=>window.hairState());
  const equip=async id=>{
   await page.selectOption('#catalog-items',id);await page.click('#equip-catalog');
   await page.waitForFunction(id=>window.hairState().some(a=>a.id===id),id,{timeout:20000});
   await page.waitForFunction(()=>!document.querySelector('#equip-catalog').disabled);
  };
  await equip('hat');
  for(const id of ids){
   await equip(id);
   const state=await get(),hair=state.filter(a=>a.hair);
   assert.equal(hair.length,1);assert.equal(hair[0].id,id);
   assert(hair[0].finite&&hair[0].vertices>100);
   assert(hair[0].textured&&hair[0].uv&&hair[0].print,id);
   assert(state.some(a=>a.id==='hat'));
   console.log(id,hair[0].vertices);
  }
  const texturedId='hair-mh-long01';await equip(texturedId);
  const before=(await get()).find(a=>a.hair);assert(before.textured&&before.alpha>0);
  await page.selectOption('#shape-preset','Dwarf');
  const after=(await get()).find(a=>a.hair);
  assert(after.finite);assert.notDeepEqual(after.sample,before.sample);
  await choosePose(page,'run01');
  const download=async selector=>{const result=page.waitForEvent('download');await page.click(selector);return fs.readFileSync(await (await result).path());};
  const saved=JSON.parse(await download('#save')),stl=await download('#export');
  assert.equal(saved.accessories.length,2);assert(saved.accessories.find(a=>a.source?.asset===texturedId).source.mapping);assert.equal(saved.accessories.find(a=>a.source?.asset===texturedId).hairRelief,.12);assert(stl.length>84);
  await page.locator('#project-file').setInputFiles({name:'hair.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(saved))});
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');
  assert.equal((await download('#export')).length,stl.length);
  assert((await get()).find(a=>a.id===texturedId).textured);
  await page.click('[data-slot="Head"]');
  await page.locator('#accessories button').filter({hasText:'Hair ·'}).click();
  await page.getByRole('button',{name:'Remove item',exact:true}).click();
  assert.equal((await get()).length,1);assert.equal((await get())[0].id,'hat');
  assert.deepEqual(errors,[]);console.log('Hair replacement, morphs, project and STL roundtrips passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
