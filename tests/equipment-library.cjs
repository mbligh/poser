const choosePose=require('./choose-pose.cjs');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
const url=process.env.POSER_URL||'http://127.0.0.1:9789';
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const errors=[];
 async function open(){
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  page.on('pageerror',e=>errors.push(e.message));
  await page.route(/\/app\.js(?:\?.*)?$/,async route=>{
   const response=await route.fetch();await route.fulfill({response,body:await response.text()+`
    window.libState=()=>({matrix:activeAccessory?.mesh.matrix.toArray(),name:activeAccessory?.name,grip:activeAccessory?.savedGrip,fingers:Object.fromEntries(joints.filter(j=>j.id.startsWith('finger')&&j.id.endsWith('.R')).map(j=>[j.id,j.values.slice()]))});
    window.customGrip=()=>{for(const j of joints.filter(j=>j.id.startsWith('finger')&&j.id.endsWith('.R'))){j.values=(j.id.startsWith('finger1')?[3,-25,-15]:[0,0,-40]).map((v,i)=>angleLimit(j,i,v));apply(j);}align();};
    window.selectItem=()=>{chooseSlot('Right hand');};
   `});
  });
  await page.goto(url);await page.waitForSelector('#clothing');await page.click('[data-slot="Right hand"]');
  return page;
 }
 async function clickSaved(page,name,action='equip-library'){
  await page.selectOption('#library-items',{label:name});await page.click('#'+action);
 }
 async function download(page,id){
  const result=page.waitForEvent('download');await page.click('#'+id);return fs.readFileSync(await (await result).path());
 }
 try{
  const page=await open();
  await page.locator('#stl-file').setInputFiles({name:'test-sword.obj',mimeType:'text/plain',buffer:Buffer.from('v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 3\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 3 1 4\n')});
  await page.getByRole('button',{name:'test-sword.obj · Right hand',exact:true}).waitFor();
  await page.getByRole('slider',{name:'Size',exact:true}).fill('1.35');
  await page.getByRole('slider',{name:'X offset',exact:true}).fill('0.2');
  await page.getByRole('slider',{name:'X width',exact:true}).fill('1.5');
  await page.locator('#accessory-edit').getByRole('slider',{name:'Z rotation',exact:true}).fill('45');
  await page.evaluate(()=>window.customGrip());
  const before=await page.evaluate(()=>window.libState());
  const name='Test sword '+Date.now();
  await page.getByRole('button',{name:'Save to equipment library',exact:true}).click();
  await page.locator('#equipment-name').fill(name);
  await page.locator('#confirm-equipment').click();
  await page.waitForFunction(name=>document.querySelector('#status').textContent==='Saved '+name+' to equipment library',name);
  const exportData=await download(page,'export-library');
  const record=JSON.parse(exportData);assert.equal(record.item.name,name);assert.equal(record.item.joint,'wrist.R');assert.deepEqual(record.grip,before.fingers);
  await page.close();
  // New browser context, load the item onto a different pose.
  const fresh=await open();
  await fresh.selectOption('#shape-preset','Dwarf');await choosePose(fresh,'fight02');await fresh.click('[data-slot="Right hand"]');
  await fresh.waitForFunction(name=>[...document.querySelector('#library-items').options].some(o=>o.text===name),name);
  await clickSaved(fresh,name);
  await fresh.getByRole('button',{name:name+' · Right hand',exact:true}).waitFor();
  const after=await fresh.evaluate(()=>window.libState());
  assert.deepEqual(after.grip,before.fingers);assert.deepEqual(after.fingers,before.fingers);
  assert(after.matrix.every((v,i)=>Math.abs(v-before.matrix[i])<1e-7),'local transform changed');
  // Optional grip can be omitted when making another copy.
  await fresh.getByRole('button',{name:'Save to equipment library',exact:true}).click();
  await fresh.locator('#equipment-name').fill(name+' no grip');
  await fresh.locator('#equipment-grip').uncheck();await fresh.locator('#confirm-equipment').click();
  await fresh.waitForFunction(name=>document.querySelector('#status').textContent==='Saved '+name+' no grip to equipment library',name);
  assert.equal(JSON.parse(await download(fresh,'export-library')).grip,null);
  // Project copies remain portable even after the library entry is deleted.
  const project=await download(fresh,'save');assert(JSON.parse(project).accessories[0].data);
  fresh.on('dialog',d=>d.accept());
  await clickSaved(fresh,name,'delete-library');
  await fresh.waitForFunction(name=>![...document.querySelector('#library-items').options].some(o=>o.text===name),name);
  await fresh.locator('#project-file').setInputFiles({name:'project.json',mimeType:'application/json',buffer:project});
  await fresh.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');
  assert.deepEqual((await fresh.evaluate(()=>window.libState())).grip,before.fingers);
  await fresh.locator('#library-file').setInputFiles({name:'sword.poser-equipment.json',mimeType:'application/json',buffer:exportData});
  await fresh.waitForFunction(name=>document.querySelector('#status').textContent==='Imported '+name+' to equipment library',name);
  await clickSaved(fresh,name,'delete-library');
  await fresh.waitForFunction(name=>![...document.querySelector('#library-items').options].some(o=>o.text===name),name);
  await clickSaved(fresh,name+' no grip','delete-library');
  await fresh.waitForFunction(name=>![...document.querySelector('#library-items').options].some(o=>o.text===name+' no grip'),name);
  // Fitted garment and built-in catalog item preserve their editable source.
  for(const [slot,id,name] of [['Torso','viking-tunic','Saved tunic'],['Head','hat','Saved hat']]){
   await fresh.click('[data-slot="'+slot+'"]');await fresh.selectOption('#catalog-items',id);await fresh.click('#equip-catalog');
   await fresh.getByRole('button',{name:'Save to equipment library',exact:true}).click();
   await fresh.locator('#equipment-name').fill(name);await fresh.locator('#confirm-equipment').click();
   await fresh.waitForFunction(name=>document.querySelector('#status').textContent==='Saved '+name+' to equipment library',name);
   const item=JSON.parse(await download(fresh,'export-library')).item;
   assert(id==='hat'?item.catalog===id:!!item.source.mapping);
   await fresh.getByRole('button',{name:'Remove item',exact:true}).click();
   await clickSaved(fresh,name);
   await fresh.getByRole('button',{name:new RegExp('^'+name+' ·')}).waitFor();
   await clickSaved(fresh,name,'delete-library');
   await fresh.waitForFunction(name=>![...document.querySelector('#library-items').options].some(o=>o.text===name),name);
  }
  assert.deepEqual(errors,[]);console.log('Equipment library passed: saved and re-equipped with identical local transform, optional grip, export/import, project and deletion.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
