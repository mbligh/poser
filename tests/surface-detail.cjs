const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
  await page.route(/\/app\.js(?:\?.*)?$/,async route=>{
   const response=await route.fetch();
   await route.fulfill({response,body:await response.text()+`
    window.inspectDetail=()=>{
     const meshes=detailPreview?.children||[],results=meshes.map(m=>({faces:(m.geometry.index?.count||m.geometry.attributes.position.count)/3,points:m.geometry.attributes.position.count,finite:m.geometry.attributes.position.array.every(Number.isFinite)}));
     return {editing:root.visible,results,folds:accessories.filter(a=>a.folds).map(a=>a.folds)};
    };
    window.sampleDetail=i=>Array.from(detailPreview.children[i].geometry.attributes.position.array);
    window.foldResponse=()=>{
     const a=accessories.find(a=>a.source?.cut==='Trousers'),o=a.mesh,points=new Float32Array(o.geometry.attributes.position.count*3),v=new T.Vector3();
     for(let i=0;i<points.length/3;i++)o.getVertexPosition(i,v).applyMatrix4(o.matrixWorld).toArray(points,i*3);
     const scale=o.getWorldScale(v).x, neutral=detailedGarment(o,points,1,'Trousers',a.folds,{},scale),bent=detailedGarment(o,points,1,'Trousers',a.folds,{'lowerleg01.L':[0,0,-100],'lowerleg01.R':[0,0,-100]},scale);
     const p=neutral.attributes.position.array,q=bent.attributes.position.array;
     let delta=0;for(let i=0;i<p.length;i++)delta=Math.max(delta,Math.abs(p[i]-q[i]));
     neutral.dispose();bent.dispose();return delta;
    };
    window.clothTopology=i=>{
     const g=detailPreview.children[i].geometry,idx=g.index.array,edges=new Map();
     for(let j=0;j<idx.length;j+=3)for(const [a,b] of [[idx[j],idx[j+1]],[idx[j+1],idx[j+2]],[idx[j+2],idx[j]]]){
       const key=Math.min(a,b)*g.attributes.position.count+Math.max(a,b);
       edges.set(key,(edges.get(key)||0)+1);
     }
     return [...edges.values()].filter(n=>n!==2).length;
    };
   `});
  });
  await page.goto(process.env.POSER_URL||'http://127.0.0.1:9789');
  await page.waitForSelector('#clothing');
  await page.uncheck('#base');await page.uncheck('#markers');await page.uncheck('#repair');
  const inspect=()=>page.evaluate(()=>window.inspectDetail());
  const quality=async q=>page.selectOption('#quality',String(q));
  const preview=async q=>{await quality(q);await page.click('#preview-detail');await page.waitForFunction(()=>window.inspectDetail().results.length>0);const state=await inspect();assert(!state.editing&&state.results.every(o=>o.finite));return state;};
  const download=async selector=>{const result=page.waitForEvent('download');await page.click(selector);return fs.readFileSync(await (await result).path());};
  await quality(0);const draft=await download('#export'),draftCount=draft.readUInt32LE(80);
  const smooth=await preview(1);assert(smooth.results[0].faces>draftCount*3.8);
  if(process.env.SCREENSHOT)await page.screenshot({path:process.env.SCREENSHOT+'-body.png'});
  const fine=await preview(2);assert.equal(fine.results[0].faces,smooth.results[0].faces*4);
  await page.click('#preview-detail');assert((await inspect()).editing);
  await page.click('[data-cut="Shirt"]');await page.click('[data-cut="Trousers"]');
  await page.getByRole('button',{name:'Stride',exact:true}).click();
  assert(await page.evaluate(()=>window.foldResponse())>.003,'bend increases geometric folds independent of skinning');
  const folded=await preview(2);assert.equal(folded.results.length,3);
  for(const i of [1,2])assert.equal(await page.evaluate(i=>window.clothTopology(i),i),0,'garment shell remains closed');
  if(process.env.SCREENSHOT)await page.screenshot({path:process.env.SCREENSHOT+'-folded.png'});
  const foldedPoints=await page.evaluate(()=>window.sampleDetail(2));
  const detailed=await download('#export');assert.equal(detailed.readUInt32LE(80),folded.results.reduce((n,m)=>n+m.faces,0));
  await page.click('[data-cut="Trousers"]');
  await page.getByRole('slider',{name:'Fold depth (model mm)',exact:true}).fill('0');
  await page.getByRole('slider',{name:'Fabric texture (model mm)',exact:true}).fill('0');
  await preview(2);const smoothPoints=await page.evaluate(()=>window.sampleDetail(2));
  assert.equal(smoothPoints.length,foldedPoints.length);
  let delta=0;for(let i=0;i<smoothPoints.length;i++)delta=Math.max(delta,Math.abs(smoothPoints[i]-foldedPoints[i]));
  assert(delta>.005,'folds change actual 3D geometry');
  if(process.env.SCREENSHOT)await page.screenshot({path:process.env.SCREENSHOT+'-smooth-clothes.png'});
  await page.click('#preview-detail');
  await page.getByRole('slider',{name:'Fold depth (model mm)',exact:true}).fill('28');
  await page.getByRole('slider',{name:'Fold density',exact:true}).fill('6');
  await preview(1);
  const saved=JSON.parse(await download('#save')),before=await download('#export');
  assert.equal(saved.print.quality,1);assert.equal(saved.accessories.find(a=>a.name==='Trousers').folds.depth,28);
  await page.locator('#project-file').setInputFiles({name:'detail.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(saved))});
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');
  const after=await download('#export');assert.equal(after.length,before.length);
  let max=0;for(let i=96;i<after.length;i+=50)for(let k=i;k<i+36;k+=4)max=Math.max(max,Math.abs(after.readFloatLE(k)-before.readFloatLE(k)));
  assert(max<.001,'detail export roundtrip '+max);
  assert.deepEqual(errors,[]);
  console.log('Subdivision levels, watertight garment shells, real geometric folds, preview and STL counts, saved detail passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
