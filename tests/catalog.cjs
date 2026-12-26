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
   window.dimensions=()=>new T.Box3().setFromObject(activeAccessory.mesh,true).getSize(new T.Vector3()).toArray();
   window.wall=()=>{const a=activeAccessory,p=a.mesh.geometry.attributes.position,n=p.count/2;return new T.Vector3().fromBufferAttribute(p,0).distanceTo(new T.Vector3().fromBufferAttribute(p,n));};
   window.gripAnchor=()=>accessories.filter(a=>a.catalog&&catalog[a.catalog].hands).map(a=>{
    const side=a.joint.slice(-1), frame=bodyRig.frames.get(a.joint),origin=a.mesh.userData.fitPosition.clone().applyMatrix4(frame);
    const point=id=>new T.Vector3().setFromMatrixPosition(bodyRig.frames.get(id+'.'+side));
    const middle=point('finger3-1'),wrist=point('wrist'),index=point('finger2-1'),little=point('finger5-1');
    const across=index.clone().sub(little).normalize(),palm=middle.clone().sub(wrist).addScaledVector(across,-middle.clone().sub(wrist).dot(across));
    const normal=new T.Vector3(0,0,1).transformDirection(a.mesh.userData.fitBasis.clone().premultiply(frame));
    palm.addScaledVector(normal,-palm.dot(normal));
    const length=palm.length(),offset=origin.clone().sub(index.clone().lerp(little,.5));
    return {joint:a.joint,proximal:-offset.dot(palm.normalize())/length,palmar:offset.dot(normal)/length,anchor:a.mesh.userData.fitPosition.toArray()};
   });
   window.thumb=side=>joints.find(j=>j.id==='finger1-1.'+side).values.slice();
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
  const anchors={};
  async function checkGrip(){
   const metrics=await page.evaluate(()=>window.gripAnchor());
   for(const a of metrics){
    assert(a.proximal>.09&&a.proximal<.13,'shaft is proximal to knuckle line');
    assert(a.palmar>.22&&a.palmar<.26,'shaft offset scales with palm length');
   }
   return metrics;
  }
  // Inspect each asset independently, including both hand anchors.
  for(const [s,ids] of Object.entries({
   Head:['helmet','hat','hood'],Torso:['breastplate','leather'],Shoulders:['pauldron'],
   Back:['backpack','quiver','cloak'],'Left hand':['sword','dagger','axe','bow','spear','staff','shield'],
   'Right hand':['sword','dagger','axe','bow','spear','staff','shield']
  })){
   for(const id of ids){
    await equip(s,id);
    const [a]=await page.evaluate(()=>window.equipped());
    assert(a.vertices>100&&a.finite,id);
    if(s.endsWith(' hand')){
     assert.equal(a.joint,s==='Left hand'?'wrist.L':'wrist.R');
     const side=s==='Left hand'?'L':'R';
     assert((await page.evaluate(side=>window.grip(side),side)).every(x=>x<0));
     assert.deepEqual(await page.evaluate(side=>window.thumb(side),side),side==='L'?[5,30,-5]:[-5,-30,-5]);
     const [grip]=await checkGrip();
     if(anchors[side])assert.deepEqual(grip.anchor,anchors[side],'all props share the same anchor');
     else anchors[side]=grip.anchor;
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
  for(const [label,index,value] of [['Y height',1,1.25],['X width',0,.75],['Z depth',2,1.5]]){
   await page.getByRole('slider',{name:label,exact:true}).fill(String(value));
   const scaled=await page.evaluate(()=>window.dimensions());
   assert(Math.abs(scaled[index]/original[index]-value)<1e-5,label+' relative scaling');
   for(const k of [0,1,2])if(k!==index)assert(Math.abs(scaled[k]/original[k]-(k===1&&label!=='Y height'?1.25:k===0&&label==='Z depth'?.75:1))<1e-5,label+' independent axis '+k);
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
  await checkGrip();
  const shaped=await page.evaluate(()=>window.equipped());assert(shaped.every(a=>a.finite));
  assert.notDeepEqual(shaped.map(a=>a.position),items.map(a=>a.position));
  await page.getByRole('button',{name:'Right forearm (Right elbow)',exact:true}).click();
  await page.locator('#sliders input').nth(2).fill('-60');
  const saved=JSON.parse(await download('#save')),expected=await download('#export');
  assert.equal(saved.accessories.length,7);
  assert.deepEqual(saved.accessories.find(a=>a.catalog==='sword').dimensions,[1,1,1]);
  assert.notDeepEqual(saved.accessories.find(a=>a.catalog==='sword').figureStretch,[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
  assert.equal(saved.accessories.find(a=>a.source?.cut==='Breastplate').thickness,.018);assert.equal(saved.pose['lowerarm01.R'][2],-60);
  await page.locator('#project-file').setInputFiles({name:'catalog.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(saved))});
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');
  const actual=await download('#export');assert.equal(actual.length,expected.length);
  let max=0;
  for(let i=96;i<actual.length;i+=50)for(let k=i;k<i+36;k+=4)max=Math.max(max,Math.abs(actual.readFloatLE(k)-expected.readFloatLE(k)));
  assert(max<.001,'roundtrip vertex delta '+max);
  // Legacy catalog projects get the updated defaults but retain a custom clearance.
  for(const a of saved.accessories){delete a.dimensions;delete a.thickness;delete a.figureStretch;}
  for(const side of ['L','R'])for(let f=1;f<=5;f++)for(let n=1;n<=3;n++)saved.pose['finger'+f+'-'+n+'.'+side]=[0,0,-(f===1?[20,28,22]:[50,80,60])[n-1]];
  saved.pose['finger3-2.L'][2]=-70; // customized left grip must not migrate
  saved.accessories.find(a=>a.source?.cut==='Breastplate').clearance=.035;
  saved.accessories.find(a=>a.source?.cut==='Cloak').clearance=.014;
  await page.locator('#project-file').setInputFiles({name:'old-catalog.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(saved))});
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');
  const migrated=JSON.parse(await download('#save')).accessories;
  assert.deepEqual(migrated.find(a=>a.catalog==='sword').dimensions,[1,1,1]);
  assert.equal(migrated.find(a=>a.source?.cut==='Breastplate').clearance,.017);
  assert.equal(migrated.find(a=>a.source?.cut==='Cloak').clearance,.014);
  assert.equal(migrated.find(a=>a.source?.cut==='Breastplate').thickness,.011);
  assert.deepEqual(await page.evaluate(()=>window.thumb('R')),[-5,-30,-5],'old untouched grip upgrades');
  assert.deepEqual(await page.evaluate(()=>window.thumb('L')),[0,0,-20],'edited grip preserved');
  await slot('Left hand');await page.getByRole('button',{name:/Shield · /}).click();
  await page.getByRole('button',{name:'Grip item',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.thumb('L')),[5,30,-5]);
  await checkGrip();
  assert.deepEqual(errors,[]);
  console.log('All catalog items, grips, anchors, shape changes and STL/project roundtrip passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
