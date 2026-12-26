const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:850}});
  const errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e);});
  await page.route(/\/app\.js(?:\?.*)?$/,async route=>{
   const response=await route.fetch();
   await route.fulfill({response,body:await response.text()+`
    window.rims=()=>accessories.filter(a=>a.source?.cut).map(a=>{
     const g=a.mesh.geometry,p=g.attributes.position,n=p.count/2,ids=new Set();
     for(let i=0;i<g.index.count;i+=3){
      const tri=Array.from(g.index.array.subarray(i,i+3));
      if(tri.some(j=>j<n)&&tri.some(j=>j>=n))tri.forEach(j=>ids.add(j));
     }
     return [a.name,[...ids].map(i=>[p.getX(i),p.getY(i)])];
    });`});
  });
  await page.goto(process.env.POSER_URL||'http://127.0.0.1:9789');
  page.setDefaultTimeout(12000);
  const slot=name=>page.click('[data-slot="'+name+'"]');
  async function download(selector){
   const result=page.waitForEvent('download');
   await page.click(selector);
   return fs.readFileSync(await (await result).path());
  }
  const file=(name,text)=>({name,mimeType:'application/octet-stream',buffer:Buffer.from(text)});
  await page.waitForSelector('#slots button');
  assert.equal(await page.locator('#slots button').count(),8);
  await slot('Left hand');
  assert.equal(await page.inputValue('#anchor'),'wrist.L');
  await page.waitForSelector('#clothing');
  await page.uncheck('#repair');await page.uncheck('#base');
  const bare=await download('#export');
  await slot('Head');
  for(const [cut,name] of [['Trousers','Legs'],['Shirt','Torso'],['Boots','Feet']]){
   assert.equal(await page.locator('#cuts button:visible').count(),3);
   await page.click('[data-cut="'+cut+'"]');
   assert.equal(await page.getAttribute('#slots .active','data-slot'),name);
   if(cut==='Trousers'&&process.env.SCREENSHOT){
    await page.uncheck('#markers');
    await page.screenshot({path:process.env.SCREENSHOT+'.trousers.png'});
   }
  }
  const rims=await page.evaluate(()=>window.rims());
  assert.equal(rims.length,3);
  for(const [cut,points] of rims){
   const seen=new Set();
   for(const [x,y] of points){
    const plane=cut==='Boots' ? -.54 : cut==='Trousers' ? (y<0 ? -.67 : .175) :
     y<.15 ? .058 : y>.5 ? .595 : Math.abs(x)+.025;
    assert(Math.abs(y-plane)<1e-6,cut+' rim at '+[x,y]);
    seen.add(y<-.6?Math.sign(x)+' cuff':cut==='Shirt'&&y>.15&&y<.5?Math.sign(x)+' sleeve':String(plane));
   }
   assert.equal(seen.size,{Trousers:3,Shirt:4,Boots:1}[cut]);
  }
  await slot('Right hand');
  await page.click('[data-cut="Trousers"]');
  assert.equal(await page.textContent('#item-count'),'3 equipped');
  assert.equal(await page.getAttribute('#slots .active','data-slot'),'Legs');
  await page.uncheck('#markers');
  if(process.env.SCREENSHOT)await page.screenshot({path:process.env.SCREENSHOT});
  const dressed=await download('#export');
  assert(dressed.length>bare.length);
  await page.selectOption('#shape-preset','Dwarf');
  const torso=page.locator('#detail-controls > details').filter({has:page.locator('summary',{hasText:/^Torso$/})});
  await torso.locator('summary').first().click();
  const beforeDetail=await download('#export');
  await page.locator('[data-detail="torso/torso-scale-horiz"]').fill('70');
  const afterDetail=await download('#export');
  assert(!beforeDetail.subarray(bare.length).equals(afterDetail.subarray(bare.length)));
  assert.equal(beforeDetail.length,afterDetail.length);
  const dwarf=await download('#export');
  assert(!dwarf.subarray(bare.length).equals(dressed.subarray(bare.length)));
  await page.getByRole('button',{name:'Left upper leg (Left hip)',exact:true}).click();
  await page.locator('#sliders input').first().fill('35');
  assert(!(await download('#export')).subarray(bare.length).equals(dwarf.subarray(bare.length)));
  await slot('Back');
  await page.setInputFiles('#clothes-file',[
   file('test.mhclo','obj_file test.obj\nverts 0\n15328\n15329\n15330 15329 15328 0.8 0.1 0.1 0 0 0.1'),
   file('test.obj','v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3')]);
  await page.waitForSelector('#accessories button');
  await slot('Right hand');
  await page.setInputFiles('#stl-file',file('prop.stl','solid prop\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid prop'));
  await page.waitForSelector('#accessory-edit input');
  await page.getByRole('slider',{name:'X width',exact:true}).fill('1.5');
  await page.getByRole('slider',{name:'Z depth',exact:true}).fill('0.75');
  const saved=JSON.parse(await download('#save')),expected=await download('#export');
  assert.equal(saved.accessories.length,5);
  assert.equal(saved.accessories[4].joint,'wrist.R');assert.notDeepEqual(saved.accessories[4].figureStretch,[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
  delete saved.accessories[4].slot;
  await page.setInputFiles('#project-file',file('test.json',JSON.stringify(saved)));
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');
  assert.equal(await page.textContent('#item-count'),'5 equipped');
  const actual=await download('#export');
  assert.equal(actual.length,expected.length);
  let max=0;
  for(let i=96;i<actual.length;i+=50)for(let k=i;k<i+36;k+=4)
   max=Math.max(max,Math.abs(actual.readFloatLE(k)-expected.readFloatLE(k)));
  assert(max<.001,'Largest vertex change in mm '+max);
  await slot('Torso');await page.click('#accessories button');await page.getByRole('button',{name:'Remove item',exact:true}).click();
  assert.equal(await page.textContent('#item-count'),'4 equipped');
  assert.deepEqual(errors,[]);
  console.log('Equipment, pose, shape, STL and project round trip passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
