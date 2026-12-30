const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:850}});
  const errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e);});
  await page.goto(process.env.POSER_URL||'http://127.0.0.1:9789');
  const preset=page.locator('#shape-preset');
  await preset.waitFor({timeout:20000});
  assert.equal(await page.locator('[data-model]').count(),1);
  assert.equal(await page.locator('[data-model]').getAttribute('data-model'),'makehuman');
  assert.equal(await page.textContent('#figure-name'),'MakeHuman · anatomical');
  assert.equal(await preset.inputValue(),'Human');
  await page.uncheck('#repair');await page.uncheck('#base');
  async function download(selector){
   const result=page.waitForEvent('download');
   await page.click(selector);
   return fs.readFileSync(await (await result).path());
  }
  async function geometry(){
   const file=await download('#export'),n=file.readUInt32LE(80);
   assert(n>10000);assert.equal(file.length,84+50*n);
   const vertices=new Float32Array(n*9);
   let low=Infinity,high=-Infinity;
   for(let i=0;i<n;i++)for(let k=0;k<9;k++){
    const x=file.readFloatLE(96+i*50+k*4);
    assert(Number.isFinite(x));vertices[i*9+k]=x;
    if(k%3===2){low=Math.min(low,x);high=Math.max(high,x);}
   }
   assert(Math.abs(low)<.001);
   return {vertices,height:high-low};
  }
  const delta=(a,b)=>a.vertices.reduce((d,v,i)=>Math.max(d,Math.abs(v-b.vertices[i])),0);
  const human=await geometry();
  assert(Math.abs(human.height-32)<.01);
  for(const name of ['Elf','Dwarf','Orc','Halfling','Human']){
   await preset.selectOption(name);
   const shape=await geometry();
   console.log(name,shape.height,'mm');
   assert((await page.textContent('#standing-height')).includes(shape.height.toFixed(1)+' mm'));
   if(name==='Human')assert(delta(shape,human)<.001);
   else if(['Dwarf','Halfling'].includes(name))assert(shape.height<30);
   else assert(shape.height>33);
  }
  await page.getByRole('button',{name:'Left forearm (Left elbow)',exact:true}).click();
  await page.locator('#sliders input').nth(2).fill('-75');
  const posed=await geometry();
  assert(delta(posed,human)>1);
  await preset.selectOption('Dwarf');
  assert.equal(await page.locator('#sliders input').nth(2).inputValue(),'-75');
  for(const id of ['gender','build','muscle','age','hero','ears','stature','abs']){
   const before=await geometry();
   await page.locator('#shape-'+id).fill('57');
   assert(delta(before,await geometry())>.001,id);
  }
  assert.equal(await preset.inputValue(),'Custom');
  const section=page.locator('#detail-controls > details').filter({has:page.locator('summary', {hasText:/^Head$/})});
  assert(await section.count()===1);
  await section.locator('summary').first().click();
  assert.equal(await page.locator('#shape-controls input').count(),8);
  const detailed=page.locator('[data-detail="head/head-scale-horiz"]');
  assert(await detailed.isVisible());
  const beforeDetail=await geometry();
  await detailed.fill('75');
  assert(delta(beforeDetail,await geometry())>.001);
  const legs=page.locator('#detail-controls > details').filter({has:page.locator('summary',{hasText:/^Arms and legs$/})});
  await legs.locator('summary').first().click();
  await page.locator('[data-detail="armslegs/upperlegs-height"]').fill('50');
  assert.equal(await page.locator('#sliders input').nth(2).inputValue(),'-75');
  const saved=JSON.parse(await download('#save')),expected=await geometry();
  assert.equal(saved.pose['lowerarm01.L'][2],-75);
  assert.equal(saved.shape.ears,57);
  assert.equal(saved.detailShape['head/head-scale-horiz'],75);
  assert.equal(saved.detailShape['armslegs/upperlegs-height'],50);
  async function open(project){
   await page.locator('#project-file').setInputFiles({name:'test.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
   await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');
  }
  await open(saved);
  assert.equal(await preset.inputValue(),'Custom');
  assert(delta(expected,await geometry())<.001);
  delete saved.shape;delete saved.detailShape;
  await open(saved);
  assert.equal(await preset.inputValue(),'Human');
  assert(delta(posed,await geometry())<.001);
  await page.selectOption('#shape-preset','Dwarf');
  await page.locator('#detail-controls > details').first().locator('summary').first().click();
  await page.locator('[data-detail="head/head-scale-horiz"]').fill('-50');
  await page.getByRole('button',{name:'Reset detailed adjustments'}).click();
  assert.equal(await preset.inputValue(),'Dwarf');
  assert.deepEqual(errors,[]);
  console.log('Shape edits, pose retention, STL and old/new project round trips passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
