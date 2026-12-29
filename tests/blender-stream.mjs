// Test the browser's streamed length-framed conversion response without WebGL.
import assert from 'node:assert/strict';
import {readConversion} from '../blender-import.js';

const glb=new Uint8Array(128);
const view=new DataView(glb.buffer);
view.setUint32(0,0x46546c67,true);
view.setUint32(4,2,true);
view.setUint32(8,glb.byteLength,true);
for(let i=12;i<glb.length;i++)glb[i]=i;
const meta={glbBytes:glb.length,triangles:100,warnings:[]};
const header=new TextEncoder().encode(JSON.stringify(meta));
const wire=new Uint8Array(4+header.length+glb.length);
new DataView(wire.buffer).setUint32(0,header.length);
wire.set(header,4);
wire.set(glb,4+header.length);

function response(bytes, onCancel=()=>{}){
 let offset=0;
 return new Response(new ReadableStream({
  pull(controller){
   if(offset===bytes.length){controller.close();return;}
   const end=Math.min(bytes.length,offset+3);
   controller.enqueue(bytes.subarray(offset,end));offset=end;
  },
  cancel:onCancel
 }));
}
let progress=0;
const result=await readConversion(response(wire),(report,bytes)=>{
 assert.deepEqual(report,meta);
 assert.equal(bytes,glb.length);
 return true;
},(done,total)=>{
 assert.ok(done>progress);
 assert.equal(total,glb.length);
 progress=done;
});
assert.deepEqual(new Uint8Array(result.data),glb);
assert.equal(progress,glb.length);
let cancelled=false;
await assert.rejects(readConversion(response(wire,()=>{cancelled=true;}),()=>false),/cancelled/);
assert.ok(cancelled);
await assert.rejects(readConversion(response(wire.slice(0,-1)),()=>true),/Incomplete/);
await assert.rejects(readConversion(response(new Uint8Array(4)),()=>true),/Invalid conversion report/);
console.log('Streamed GLB framing, progress, cancellation and truncated response passed.');
