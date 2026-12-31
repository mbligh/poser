const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict');

(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  for(const missingPanel of [false,true]){
   const page=await browser.newPage();
   const errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   page.on('console',entry=>{if(entry.type()==='error')errors.push(entry.text());});
   const url=process.env.POSER_URL||'http://127.0.0.1:9789/';
   if(missingPanel)await page.route(new URL(url).href,async route=>{
    const response=await route.fetch();
    await route.fulfill({response,body:(await response.text()).replace('<div id="muscle-controls"></div>','')});
   });
   await page.route('**/app.js*',async route=>{
    const response=await route.fetch();
    await route.fulfill({response,body:await response.text()+'\nwindow.baseThickness=()=>base.scale.y;window.muscleState=()=>({layer:bodyRig.muscleLayer,points:bodyRig.points.slice()});'});
   });
   await page.goto(url);
   await page.waitForFunction(()=>/pose controls|Cannot read properties/.test(document.querySelector('#status').textContent));
   assert.match(await page.textContent('#status'),/pose controls/);
   assert.equal(await page.inputValue('#topology-select'),'hm08_detailed');
   assert.equal(await page.locator('#markers').isChecked(),false);
   assert.equal(await page.locator('#ik').count(),0);
   assert.equal(await page.locator('#blender-eye-tint').count(),0);
   assert.equal(await page.locator('#muscle-controls').count(),1);
   assert.equal(await page.locator('#shape-muscle-layer').inputValue(),'100');
   const sculpted=await page.evaluate(()=>window.muscleState());
   assert.equal(sculpted.layer,100);
   await page.locator('#shape-muscle-layer').fill('0');
   assert.notDeepEqual((await page.evaluate(()=>window.muscleState())).points,sculpted.points);
   await page.locator('#shape-muscle-layer').fill('100');
   assert.deepEqual(await page.evaluate(()=>window.muscleState()),sculpted);
   assert.equal(await page.locator('#shape-elasticity').count(),1);
   const [actual,expected]=await page.evaluate(()=>[window.baseThickness(),
    1.7*document.querySelector('#thickness').value/document.querySelector('#height').value]);
   assert(Math.abs(actual-expected)<1e-8);
   assert.deepEqual(errors,[]);
   console.log(missingPanel?'Recovered panel':'Normal startup','base thickness',actual);
   await page.close();
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
