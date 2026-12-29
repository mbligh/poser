const choosePose=require('./choose-pose.cjs');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')console.error(m.text());});
  await page.route(/\/app\.js(?:\?.*)?$/,async route=>{
   const response=await route.fetch();
   await route.fulfill({response,body:await response.text()+`
   window.community=()=>accessories.map(a=>({id:a.source?.asset,vertices:a.mesh.geometry.attributes.position.count,finite:a.mesh.geometry.attributes.position.array.every(Number.isFinite),sample:Array.from(a.mesh.geometry.attributes.position.array.slice(0,30)),bound:a.mesh.geometry.boundingBox.getSize(new T.Vector3()).toArray()}));
   `});
  });
  await page.goto(process.env.POSER_URL||'http://127.0.0.1:9789');
  await page.waitForSelector('#clothing');
  await page.uncheck('#markers');await page.uncheck('#repair');await page.uncheck('#base');
  const equip=async(slot,id)=>{
   await page.click('[data-slot="'+slot+'"]');await page.selectOption('#catalog-items',id);await page.click('#equip-catalog');
   await page.waitForFunction(id=>window.community().some(a=>a.id===id),id,{timeout:15000});
   const found=(await page.evaluate(()=>window.community())).find(a=>a.id===id);
   assert(found.finite&&found.vertices>100&&found.bound.every(n=>n>0&&n<2),JSON.stringify(found));
   console.log(id,found.vertices,found.bound);
  };
  for(const [slot,id] of [['Torso','viking-tunic'],['Legs','viking-pants'],['Feet','viking-boots'],['Head','warrior-helmet']])await equip(slot,id);
  if(process.env.SCREENSHOT)await page.screenshot({path:process.env.SCREENSHOT+'-viking.png'});
  const original=await page.evaluate(()=>window.community());
  await page.selectOption('#shape-preset','Dwarf');
  const shaped=await page.evaluate(()=>window.community());
  assert(shaped.every(a=>a.finite));assert(shaped.every((a,i)=>JSON.stringify(a.sample)!==JSON.stringify(original[i].sample)));
  await choosePose(page,'run01');
  const download=async(selector)=>{const result=page.waitForEvent('download');await page.click(selector);return fs.readFileSync(await (await result).path());};
  const saved=JSON.parse(await download('#save')),stl=await download('#export');
  assert.equal(saved.accessories.length,4);assert(saved.accessories.every(a=>a.source.mapping&&a.source.obj));assert(stl.length>84);
  await page.locator('#project-file').setInputFiles({name:'community.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(saved))});
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');
  const reloaded=await download('#export');assert.equal(reloaded.length,stl.length);
  for(const [slot,id] of [['Torso','viking-tunic'],['Legs','viking-pants'],['Feet','viking-boots'],['Head','warrior-helmet']]){
   await page.click('[data-slot="'+slot+'"]');await page.locator('#accessories button').first().click();await page.getByRole('button',{name:'Remove item',exact:true}).click();
  }
  await page.selectOption('#shape-preset','Human');await choosePose(page,'neutral');
  await equip('Torso','monk-robe');await equip('Head','monk-hood');
  if(process.env.SCREENSHOT)await page.screenshot({path:process.env.SCREENSHOT+'-monk.png'});
  await page.getByRole('button',{name:'Remove item',exact:true}).click();await equip('Back','monk-hood-off');
  await page.click('[data-slot="Head"]');
  await page.locator('#stl-file').setInputFiles({name:'test.obj',mimeType:'text/plain',buffer:Buffer.from('v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 3 1 4\n')});
  await page.getByRole('button',{name:'test.obj · Head',exact:true}).waitFor();
  const imported=JSON.parse(await download('#save')).accessories.find(a=>a.name==='test.obj');
  assert.equal(Buffer.from(imported.data,'base64').length,84+4*50);
  await page.getByRole('button',{name:'Remove item',exact:true}).click();
  const glb=fs.readFileSync(require('node:path').resolve(__dirname,'../vendor/bundled/MakeHuman.glb'));
  await page.locator('#stl-file').setInputFiles({name:'test.glb',mimeType:'model/gltf-binary',buffer:glb});
  await page.getByRole('button',{name:'test.glb · Head',exact:true}).waitFor();
  const importedGLB=JSON.parse(await download('#save')).accessories.find(a=>a.name==='test.glb');
  assert(Buffer.from(importedGLB.data,'base64').length>84);
  assert.deepEqual(errors,[]);console.log('Community assets and rigid imports passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
