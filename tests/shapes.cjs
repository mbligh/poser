const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:850}});
  const errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e);});
  // Read raw HM08 positions before posing, export or print processing.
  await page.route('**/app.js*',async route=>{
   const response=await route.fetch();
   await route.fulfill({response,body:await response.text()+'\nwindow.Vec=T.Vector3;window.clayRig=()=>bodyRig;window.switchTopology=chooseTopology;window.clayPositions=()=>bodyRig.mesh.geometry.attributes.position.array;'});
  });
  await page.goto(process.env.POSER_URL||'http://127.0.0.1:9789');
  const preset=page.locator('#shape-preset');
  await preset.waitFor({timeout:20000});
  await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('pose controls'));
  assert.equal(await page.locator('#shape-muscle-layer').inputValue(),'100');
  // The reference hashes below describe unsculpted HM08.
  await preset.selectOption('Human');
  assert.equal(await page.locator('[data-model]').count(),1);
  assert.equal(await page.locator('[data-model]').getAttribute('data-model'),'makehuman');
  assert.equal(await page.textContent('#figure-name'),'MakeHuman · anatomical');
  assert.equal(await preset.inputValue(),'Human');
  // Reference position hashes from the last pre-Genesis version e7b4834.
  // Check endpoints and combined settings so Slender cannot couple to Build.
  const original={
   "50/50/50": "20ef3533fa81f92bf550425e493fd9a9615f6a367a6179350ab2c5e6b82cb212",
   "0/50/50": "96074dd4940d0e8705115b6d0ff1871cacf4b82c41fae8a06b4047e6d9a8a4b1",
   "100/50/50": "8da3bc7d59d1ba4644c5d1116c2760cbbaefe72f5dfa136be924b1bfc9147730",
   "50/0/50": "10d87fb36358dabd5a8f77ea124a57f8e2a0004b22d1224102c6714bff9f7c57",
   "50/100/50": "05c1bc3f50459b68adee5bc2789af6bc0a971bd1035eee2ae45fe996124141af",

};
  const actual=await page.evaluate(async cases=>{
   const result={};
   for(const key of [...cases,'50/50/50']){
    const values=key.split('/');
    for(const [i,name] of ['gender','build','muscle'].entries()){
     const input=document.querySelector('#shape-'+name);
     input.value=values[i];input.dispatchEvent(new Event('input',{bubbles:true}));
    }
    const digest=await crypto.subtle.digest('SHA-256',window.clayPositions());
    result[key]=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
   }
   return result;
  },Object.keys(original));
  assert.deepEqual(actual,original);
  // Measure the actual closed HM08 mesh, not a proxy of the slider value.
  const volumeResults=await page.evaluate(()=>{
   const {base,points,indices,restIndex,pivots}=window.clayRig(),index=restIndex.array;
   const set=(id,value)=>{
    const input=document.querySelector('#shape-'+id);
    input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));
   };
   function volume(){
    let v=0;
    const a=new window.Vec(),b=new window.Vec(),c=new window.Vec();
    for(let i=0;i<index.length;i+=3){
     a.fromArray(points,3*indices[index[i]]);
     b.fromArray(points,3*indices[index[i+1]]);
     c.fromArray(points,3*indices[index[i+2]]);
     v+=a.dot(b.cross(c))/6;
    }
    return Math.abs(v);
   }
   const joint=id=>pivots.find(p=>(p.bone.userData.name||p.bone.name)===id).morphed.clone();
   const sections=()=>{
    const knee=joint('lowerleg01.L'),hip=joint('upperleg01.L'),ankle=joint('foot.L'),
     wrist=joint('wrist.L'),elbow=joint('lowerarm01.L');
    return [[knee,ankle.clone().sub(hip),.12],[ankle,ankle.clone().sub(knee),.09],[wrist,wrist.clone().sub(elbow),.08]]
     .map(([center,axis,limit])=>{
      axis.normalize();
      const ps=[new window.Vec(),new window.Vec(),new window.Vec()];
      let perimeter=0;
      for(let i=0;i<index.length;i+=3){
       for(let k=0;k<3;k++)ps[k].fromArray(points,3*indices[index[i+k]]);
       const distance=ps.map(p=>p.clone().sub(center).dot(axis)),hits=[];
       for(let k=0;k<3;k++){
        const n=(k+1)%3,a=distance[k],b=distance[n];
        if((a<0)!==(b<0))hits.push(ps[k].clone().lerp(ps[n],a/(a-b)));
       }
       if(hits.length===2&&hits.every(p=>p.distanceTo(center)<limit))perimeter+=hits[0].distanceTo(hits[1]);
      }
      return perimeter;
     });
   };
   const output=[];
   for(const gender of [0,50,100])for(const build of [0,50,100]){
    set('gender',gender);set('build',build);set('muscle',50);
    const neutral=volume(),reference=points.slice(),bones=pivots.map(p=>p.morphed.clone());
    const jointNeutral=build===50?sections():null;
    const percentages=[];
    for(const muscle of [0,100]){
     set('muscle',muscle);percentages.push(100*(volume()/neutral-1));
     for(const id of indices){
      const i=3*id,x=Math.abs(base[i]),y=base[i+1];
      // No change at the fingertips, sole or head.
      if(y<-.80||x>.49||y>.62)
       for(let k=0;k<3;k++)if(points[i+k]!==reference[i+k])throw Error('Muscularity moved protected anatomy');
     }
     if(pivots.some((p,i)=>p.morphed.distanceTo(bones[i])>1e-9))throw Error('Muscularity moved joint pivots');
     if(jointNeutral){
      const changes=sections().map((v,i)=>100*(v/jointNeutral[i]-1));
      if(changes.some(v=>!Number.isFinite(v)||Math.sign(muscle-50)*v<1||Math.abs(v)>7))
       throw Error('Unexpected joint circumference '+JSON.stringify({gender,muscle,changes}));
     }
    }
    set('muscle',50);
    if(!points.every((v,i)=>v===reference[i]))throw Error('Muscle reset drift');
    output.push([gender,build,...percentages]);
   }
   set('gender',50);set('build',50);return output;
  });
  console.log('Volume endpoints (%)',volumeResults);
  for(const [gender,build,slender,muscular] of volumeResults){
   assert(slender< -3&&slender> -7&&muscular>3&&muscular<7,JSON.stringify([gender,build,slender,muscular]));
  }
  // Compare at identical slider settings. Muscle proxies already have relief.
  const layer=await page.evaluate(async()=>{
   const set=(key,value)=>{
    const input=document.querySelector('#shape-'+key);
    input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));
   };
   const stats=[];
   for(const [gender,id] of [[0,'female_muscle_13442'],[100,'male_muscle_13290']]){
    set('gender',gender);set('muscle',100);
    const before=window.clayPositions().slice();
    set('muscle-layer',100);
    const after=window.clayPositions().slice();
    // Identify zones by rest coordinates so the same checks cover both builds.
    const {base,indices}=window.clayRig();
    for(const side of [-1,1]){
     let quad=0,hamstring=0,calf=0;
     for(let j=0;j<indices.length;j++){
      const i=3*j,k=3*indices[j],y=base[k+1];
      if(side*base[k]<=0||y>=0)continue;
      const dz=after[i+2]-before[i+2];
      if(y<-.1&&y>-.30){
       quad=Math.max(quad,dz);
       hamstring=Math.max(hamstring,-dz);
      }
      if(y<-.44&&y>-.60)calf=Math.max(calf,-dz);
      // The new upper anterior thigh support intentionally reaches the hip.
      if(y<-.72||Math.abs(y+.369)<.005||(y>-.015&&(Math.abs(base[k])<=.06||base[k+2]<=.015))){
       for(let n=i;n<i+3;n++)if(after[n]!==before[n])throw Error('Layer moved a leg joint');
      }
     }
     if(quad<.004||hamstring<.003||calf<.005)throw Error(JSON.stringify({side,gender,quad,hamstring,calf}));
    }
    await window.switchTopology(id);
    const corrected=window.clayPositions().slice();
    set('muscle-layer',0);
    const off=window.clayPositions();
    let low=0,high=0,arm=0,leg=0;
    for(let i=0;i<before.length;i+=3){
     const x=Math.abs(before[i]),y=before[i+1],dz=after[i+2]-before[i+2];
     if(y>.14&&y<.32&&x<.10){low=Math.min(low,dz);high=Math.max(high,dz);}
     if(y<-.10)leg=Math.max(leg,Math.abs(dz));
     if(y>.33&&x>.14)arm=Math.max(arm,corrected[i+2]-off[i+2]);
     for(let k=i;k<i+3;k++){
      if(y<.29&&corrected[k]!==off[k])throw Error('Doubled proxy relief');
     }
    }
    stats.push({low,high,arm,leg});
    set('muscle-layer',100);
    await window.switchTopology('');
    if(!window.clayPositions().every((v,i)=>v===after[i]))throw Error('Topology switch lost relief');
    set('muscle-layer',0);
    // A sculpted proxy deliberately skips HM08-only posterior relaxation.
    // Compare reset against the same HM08 topology, not its hidden proxy source.
    if(!window.clayPositions().every((v,i)=>v===before[i]))throw Error('Layer reset changed geometry');
   }
   set('gender',50);set('muscle',50);
   return stats;
  });
  for(const {low,high,arm,leg} of layer)assert(low<-.001&&high>.001&&arm>.004&&leg>.001,JSON.stringify(layer));
  // Measure the sharpest local fold between adjacent faces in the two
  // problem regions. Identify edges by HM08 ID across texture seams.
  const folds=await page.evaluate(()=>{
   const {base,points,restIndex,indices}=window.clayRig();
   const set=(id,value)=>{
    const input=document.querySelector('#shape-'+id);
    input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));
   };
   function peak(arm,side=1){
    const edges=new Map(),index=restIndex.array;
    let max=0;
    for(let i=0;i<index.length;i+=3){
     const ids=[indices[index[i]],indices[index[i+1]],indices[index[i+2]]];
     const [a,b,c]=ids.map(id=>new window.Vec().fromArray(points,3*id));
     const n=b.sub(a).cross(c.sub(a)).normalize();
     for(let k=0;k<3;k++){
      const u=ids[k],v=ids[(k+1)%3],key=Math.min(u,v)*base.length+Math.max(u,v);
      const [x,y,z]=[0,1,2].map(j=>(base[3*u+j]+base[3*v+j])/2);
      if(!(arm?side*x>.217&&side*x<.30&&y>.36&&y<.52&&z<.035:x>.03&&x<.135&&y>.365&&y<.46&&z>.12))continue;
      if(edges.has(key))max=Math.max(max,n.angleTo(edges.get(key)));
      edges.set(key,n);
     }
    }
    return max*180/Math.PI;
   }
   const result=[];
   set('muscle',100);set('muscle-layer',100);
   for(const gender of [100,0]){
    set('gender',gender);
    const before=points.slice(),arms=[peak(true),peak(true,-1)],chest=peak(false);
    set('elasticity',100);
    result.push({gender,arms,soft:[peak(true),peak(true,-1)],chest:[chest,peak(false)]});
    set('elasticity',0);
    if(!points.every((v,i)=>v===before[i]))throw Error('Elasticity reset drift');
   }
   // The same rounded relief should survive full skin elasticity, even
   // over an existing muscle layer. Compare against each setting's own base.
   function relief(elasticity){
    set('elasticity',elasticity);
    const before=points.slice();
    set('abs',100);
    const offsets=points.map((v,i)=>v-before[i]);
    set('abs',0);
    if(!points.every((v,i)=>v===before[i]))throw Error('Definition reset drift');
    return offsets;
   }
   const raw=relief(0),soft=relief(100);
   if(!raw.some(v=>v>.005)||!raw.every((v,i)=>Math.abs(v-soft[i])<1e-6))
    throw Error('Skin elasticity changed abdominal definition');
   return result;
  });
  console.log('Peak fold angles before/after elasticity',folds);
  // The old arm relief peaked at 48 degrees on both figures. The rounded
  // layer must pass even with elasticity off, including the mirrored arm.
  for(const {gender,arms,soft,chest} of folds){
   for(const angle of [...arms,...soft])assert(angle>0&&angle<39,angle);
   if(!gender)assert(chest[1]<=chest[0]+1);
  }
  await page.locator('#shape-muscle-layer').fill('65');
  await page.locator('#shape-elasticity').fill('80');
  await preset.selectOption('Human');
  assert.equal(await page.locator('#shape-muscle-layer').inputValue(),'0');
  assert.equal(await page.locator('#shape-elasticity').inputValue(),'0');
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
  for(const id of ['gender','build','muscle','age','hero','ears','stature','abs','muscle-layer','elasticity']){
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
  assert.equal(saved.muscleLayer,57);
  assert.equal(saved.elasticity,57);
  assert.equal(saved.detailShape['head/head-scale-horiz'],75);
  assert.equal(saved.detailShape['armslegs/upperlegs-height'],50);
  async function open(project){
   await page.locator('#project-file').setInputFiles({name:'test.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
   await page.waitForFunction(()=>document.querySelector('#status').textContent==='Project loaded');
  }
  await open(saved);
  assert.equal(await preset.inputValue(),'Custom');
  assert(delta(expected,await geometry())<.001);
  delete saved.elasticity;delete saved.muscleLayer;delete saved.shape;delete saved.detailShape;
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
