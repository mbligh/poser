const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route(/\/app\.js(?:\?.*)?$/,async route=>{
   const response=await route.fetch();
   await route.fulfill({response,body:await response.text()+`
   window.equipped=()=>accessories.map(a=>({id:a.catalog||a.source?.cut,name:a.name,joint:a.joint,position:a.mesh.position.toArray(),vertices:a.mesh.geometry.attributes.position.count,finite:a.mesh.geometry.attributes.position.array.every(Number.isFinite)}));
   window.dimensions=()=>{const a=activeAccessory,g=a.mesh.geometry.clone();g.applyMatrix4(a.mesh.userData.fitBasis.clone().invert());g.computeBoundingBox();const result=g.boundingBox.getSize(new T.Vector3()).toArray();g.dispose();return result;};
   window.wall=()=>{const a=activeAccessory,p=a.mesh.geometry.attributes.position,n=p.count/2;return new T.Vector3().fromBufferAttribute(p,0).distanceTo(new T.Vector3().fromBufferAttribute(p,n));};
   window.grip=side=>joints.filter(j=>j.id.startsWith('finger')&&j.id.endsWith('.'+side)).map(j=>j.values[2]);`});
  });
  await page.goto(process.env.POSER_URL||'http://127.0.0.1:9789');
  await page.waitForSelector('#clothing');
  await page.uncheck('#markers');await page.uncheck('#repair');await page.uncheck('#base');
  const slot=s=>page.click('[data-slot="'+s+'"]');
  const equip=async(s,id)=>{
   await slot(s);await page.selectOption('#catalog-items',id);await page.click('#equip-catalog');
   await page.waitForFunction(id=>window.equipped().some(a=>a.id===id||a.name===id),({breastplate:'Breastplate',leather:'Leather armour',cloak:'Cloak'})[id]||id);
  };
  const remove=async()=>page.getByRole('button',{name:'Remove item',exact:true}).click();
  async function download(selector){
   const result=page.waitForEvent('download');await page.click(selector);
   return fs.readFileSync(await (await result).path());
  }
  // Inspect each asset independently, including both hand anchors.
  for(const [s,ids] of Object.entries({
   Head:['helmet','hat','hood'],Torso:['breastplate','leather'],Shoulders:['pauldron'],
   Back:['backpack','quiver','cloak'],'Left hand':['sword','dagger','axe','bow','spear','staff','shield'],
   'Right hand':['sword','shield']
  })){
   for(const id of ids){
    await equip(s,id);
    const [a]=await page.evaluate(()=>window.equipped());
    assert(a.vertices>100&&a.finite,id);
    if(s.endsWith(' hand')){
     assert.equal(a.joint,s==='Left hand'?'wrist.L':'wrist.R');
     assert((await page.evaluate(side=>window.grip(side),s==='Left hand'?'L':'R')).every(x=>x<0));
    }
    if(process.env.SCREENSHOT)await page.screenshot({path:process.env.SCREENSHOT+'-'+s.replace(/ /g,'-')+'-'+id+'.png'});
    await remove();
   }
  }
  await equip('Head','helmet');await equip('Torso','breastplate');await equip('Back','cloak');
  await equip('Shoulders','pauldron');await page.selectOption('#anchor','upperarm01.R');
  await slot('Shoulders');await page.selectOption('#anchor','upperarm01.L');await page.selectOption('#catalog-items','pauldron');await page.click('#equip-catalog');
  await equip('Left hand','shield');await equip('Right hand','sword');
  const original=await page.evaluate(()=>window.dimensions());
  for(const [label,index,value] of [['Length',1,1.25],['Width',0,.75],['Depth',2,1.5]]){
   await page.getByRole('slider',{name:label,exact:true}).fill(String(value));
   const scaled=await page.evaluate(()=>window.dimensions());
   assert(Math.abs(scaled[index]/original[index]-value)<1e-5,label+' relative scaling');
   for(const k of [0,1,2])if(k!==index)assert(Math.abs(scaled[k]/original[k]-(k===1&&label!=='Length'?1.25:k===0&&label==='Depth'?.75:1))<1e-5,label+' independent axis '+k);
  }
  await slot('Torso');await page.getByRole('button',{name:'Breastplate · Fitted',exact:true}).click();
  assert(Math.abs(await page.evaluate(()=>window.wall())-.011)<1e-5,'thin armor wall');
  await page.getByRole('slider',{name:'Thickness (model mm)',exact:true}).fill('18');
  assert(Math.abs(await page.evaluate(()=>window.wall())-.018)<1e-5,'wall thickness adjustment');
  let items=await page.evaluate(()=>window.equipped());assert.equal(items.length,7);
  assert(items.some(a=>a.joint==='upperarm01.R')&&items.some(a=>a.joint==='upperarm01.L'));
  if(process.env.SCREENSHOT)await page.screenshot({path:process.env.SCREENSHOT+'-full.png'});
  const initial=await download('#export');assert(initial.length>1371084);
  await page.selectOption('#shape-preset','Dwarf');
  const shaped=await page.evaluate(()=>window.equipped());assert(shaped.every(a=>a.finite));
  assert.notDeepEqual(shaped.map(a=>a.position),items.map(a=>a.position));
  await page.getByRole('button',{name:'Right forearm (Right elbow)',exact:true}).click();
  await page.locator('#sliders input').nth(2).fill('-60');
  const saved=JSON.parse(await download('#save')),expected=await download('#export');
  assert.equal(saved.accessories.length,7);
  assert.deepEqual(saved.accessories.find(a=>a.catalog==='sword').dimensions,[.75,1.25,1.5]);
  assert.equal(saved.accessories.find(a=>a.source?.cut==='Breastplate').thickness,.018);assert.equal(saved.pose['lowerarm01.R'][2],-60);
  await page.locator('#project-file').setInputFiles({name:'catalog.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(saved))});
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');
  const actual=await download('#export');assert.equal(actual.length,expected.length);
  let max=0;
  for(let i=96;i<actual.length;i+=50)for(let k=i;k<i+36;k+=4)max=Math.max(max,Math.abs(actual.readFloatLE(k)-expected.readFloatLE(k)));
  assert(max<.001,'roundtrip vertex delta '+max);
  // Legacy catalog projects get the updated defaults but retain a custom clearance.
  for(const a of saved.accessories){delete a.dimensions;delete a.thickness;}
  saved.accessories.find(a=>a.source?.cut==='Breastplate').clearance=.035;
  saved.accessories.find(a=>a.source?.cut==='Cloak').clearance=.014;
  await page.locator('#project-file').setInputFiles({name:'old-catalog.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(saved))});
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');
  const migrated=JSON.parse(await download('#save')).accessories;
  assert.deepEqual(migrated.find(a=>a.catalog==='sword').dimensions,[1,1,1]);
  assert.equal(migrated.find(a=>a.source?.cut==='Breastplate').clearance,.017);
  assert.equal(migrated.find(a=>a.source?.cut==='Cloak').clearance,.014);
  assert.equal(migrated.find(a=>a.source?.cut==='Breastplate').thickness,.011);
  assert.deepEqual(errors,[]);
  console.log('All catalog items, grips, anchors, shape changes and STL/project roundtrip passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
