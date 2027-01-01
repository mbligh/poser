const assert=require('node:assert/strict'),fs=require('node:fs'),zlib=require('node:zlib'),path=require('node:path');
(async()=>{
 const root=path.resolve(__dirname,'..');
 const mod=await import('data:text/javascript;base64,'+fs.readFileSync(path.join(root,'detail-shapes.js')).toString('base64'));
 const pack=JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(root,'vendor/bundled/detail-shapes-v1.bin'))));
 const sections=mod.detailControls(pack.groups),fields=sections.flatMap(s=>[...s.primary,...s.separate]);
 assert.equal(fields.length,new Set(fields.map(f=>f.id)).size,'duplicate control IDs');
 assert.equal(new Set(fields.flatMap(f=>[...f.low,...f.high])).size,Object.keys(pack.data).length,'unmapped targets');
 for(const [key,data] of Object.entries(pack.data)){
  assert(data.length>0&&data.length%4===0,key);
  for(let i=0;i<data.length;i+=4)assert(data[i]>=0&&data[i]<pack.count+pack.bones,key);
 }
 const details={fields:new Map(fields.map(f=>[f.id,f])),data:pack.data},length=(pack.count+pack.bones)*3;
 for(const f of fields){
  for(const value of f.min<0?[-100,100]:[100]){
   const delta=mod.detailOffsets(details,{[f.id]:value},length);
   assert(delta.some(v=>v!==0)&&delta.every(Number.isFinite),f.id);
  }
 }
 const id=mod.breastVolumeVerticalId,field=details.fields.get(id);
 assert.equal(field.min,-100);
 const centers={
  'mouth/mouth-lowerlip-height':-30,
  'mouth/mouth-lowerlip-volume':-20,
  'mouth/mouth-scale-horiz':-20,
  'mouth/mouth-scale-vert':-20,
  'mouth/mouth-upperlip-height':-10,
  'mouth/mouth-upperlip-volume':-20,
  'nose/nose-scale-horiz':-40,
  'nose/nose-flaring':10,
  'nose/nose-compression-compress-uncompress':-10
 };
 for(const value of [-100,-50,0,50,100]){
  const actual=mod.shapeDetailOffsets(details,{[id]:value},length);
  const expected=mod.detailOffsets(details,{[id]:(value+100)/2,...centers},length);
  assert.deepEqual(actual,expected,'Recalibrated breast volume target');
 }
 const defaults={[id]:50,...centers};
 assert.deepEqual(mod.shapeDetailOffsets(details,{},length),mod.detailOffsets(details,defaults,length),'Default and reset use recalibrated targets');
 const zero=Object.fromEntries(Object.keys(centers).map(id=>[id,0]));
 assert.deepEqual(mod.shapeDetailOffsets(details,zero,length),mod.shapeDetailOffsets(details,{},length),'Explicit zero and omitted values behave identically');
 for(const [facial,center] of Object.entries(centers)){
  const f=details.fields.get(facial);
  assert(f&&f.min===-100&&f.low.length&&f.high.length,facial);
  // Hold the other defaults fixed and check the exact endpoints,
  // midpoint, and continuity on both sides of zero.
  const base={...zero};
  for(const v of [-100,-50,-1,0,1,50,100]){
   const previous=v<0?center+(100+center)*v/100:center+(100-center)*v/100;
   const actual=mod.shapeDetailOffsets(details,{...base,[facial]:v},length);
   const expected=mod.detailOffsets(details,{...Object.fromEntries(Object.keys(centers).map(k=>[k,k===facial?previous:centers[k]])),[id]:50},length);
   for(let i=0;i<length;i++)assert(Math.abs(actual[i]-expected[i])<1e-8,facial+' '+v);
  }
 }
 const mixed={'breast/breast-size':70,[id]:-30};
 assert.deepEqual(mod.shapeDetailOffsets(details,mixed,length),mod.detailOffsets(details,{...mixed,[id]:35,...centers},length));
 console.log(fields.length+' independent controls, '+Object.keys(pack.data).length+' mapped targets and '+sections.length+' categories verified');
})().catch(e=>{console.error(e);process.exitCode=1});
