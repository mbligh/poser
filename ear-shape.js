// Round the native HM08 superior helix and free lobule, without smoothing
// the concha, tragus, attachment, or the deliberately pointed ear morph.
import {Vector3,MathUtils} from 'three';
const {clamp}=MathUtils;
const cache=new WeakMap();
// Canonical positive-side landmarks on the outer ear and supporting rows.
const ids=[12012,12014,12015,12034,12036,12037,12322,12321,
 12349,12329,12340,12330,12019,12027,12041,12049,12028];
function prepare(rig){
 if(cache.has(rig))return cache.get(rig);
 if(!rig.restIndex||!rig.restGroups||!rig.indices)return null;
 const rest=id=>Array.from(rig.base.subarray(3*id,3*id+3));
 const skin=new Set(),faces=[];
 for(const group of rig.restGroups)if(group.materialIndex===0)
  for(let i=group.start;i<group.start+group.count;i+=3){
   const t=[0,1,2].map(k=>rig.indices[rig.restIndex.getX(i+k)]);
   faces.push(t);t.forEach(id=>skin.add(id));
  }
 const lookup=new Map([...skin].map(id=>[rest(id).map(v=>Math.round(v*1e5)).join(','),id]));
 const mirror=id=>{const p=rest(id);p[0]*=-1;return lookup.get(p.map(v=>Math.round(v*1e5)).join(','));};
 const ears=[ids,ids.map(mirror)].map(list=>{
  if(list.some(id=>!skin.has(id)))return null;
  const map=new Map(ids.map((id,i)=>[id,list[i]])),set=new Set(list);
  const incident=faces.filter(t=>t.some(id=>set.has(id)));
  // Confirm the relevant contour edges and the expected HM08 landmarks.
  const edge=(a,b)=>incident.some(t=>t.includes(map.get(a))&&t.includes(map.get(b)));
  if(!edge(12012,12014)||!edge(12012,12015)||!edge(12349,12329)||
   !edge(12329,12340)||!edge(12340,12330))return null;
  return {map,incident};
 });
 const prepared=ears.every(Boolean)?ears:null;cache.set(rig,prepared);return prepared;
}
export function roundEarContours(rig,deform,pointed=0){
 const ears=prepare(rig);
 if(!ears)return deform;
 const offsets=new Map(),sample=id=>deform(new Vector3().fromArray(rig.base,3*id),id);
 const normal=(a,b,c)=>b.clone().sub(a).cross(c.clone().sub(a)).normalize();
 for(const {map,incident} of ears){
  const p=id=>sample(map.get(id)),changes=new Map();
  const put=(id,dy)=>changes.set(map.get(id),dy);
  const top=p(12012),a=p(12014),b=p(12015);
  const scale=clamp((top.y-p(12329).y)/.052,.65,1.5);
  // Lower the single pointed crown and lift its shoulders slightly;
  // retain an intentional pointed elf ear by fading only this pass.
  const t=clamp((top.z-a.z)/(b.z-a.z||1),0,1);
  const excess=top.y-(a.y+(b.y-a.y)*t);
  const cut=clamp(.56*excess,0,.0016*scale)*(1-clamp(pointed,0,1));
  for(const [id,w] of [[12012,-1],[12014,.24],[12015,.22],[12034,-.56],
   [12036,.12],[12037,.11],[12322,-.38],[12321,-.20]])put(id,w*cut);
  // Fit a shallow convex arc from the attached side of the lobe to
  // its posterior rise. Preserve those anchors, and reshape the two
  // bottom-edge columns and their front support together.
  const left=p(12349),right=p(12330),middle=p(12329);
  const param=q=>clamp((q.z-left.z)/(right.z-left.z||1),.08,.92);
  const line=t=>MathUtils.lerp(left.y,right.y,t);
  const m=param(middle),bulge=Math.max(0,(line(m)-middle.y)/(4*m*(1-m)))+.00065*scale;
  const arc=q=>{const t=param(q);return line(t)-bulge*4*t*(1-t);};
  const d0=clamp(arc(middle)-middle.y,-.0011*scale,.0011*scale);
  const q=p(12340);let d1=clamp(arc(q)-q.y,-.0011*scale,.0011*scale);
  // Some masculine shapes already have a sloped lower edge. Do not
  // replace that slope with a flat segment while rounding the lobe.
  const difference=middle.y-q.y;
  if(difference>.00065*scale)d1=Math.min(d1,d0+.35*difference);
  for(const [id,dy] of [[12329,d0],[12340,d1],[12019,.8*d0],[12027,.8*d1],
   [12041,.27*d0],[12049,.24*(d0+d1)],[12028,.25*d1]])put(id,dy);
  // Refuse extreme detail-morph combinations that would turn a face
  // over; reduce the local correction, not the user's morph itself.
  const triangles=incident.map(t=>{const p=t.map(sample);return {t,p,n:normal(...p)};});
  for(const amount of [1,.75,.5,.25]){
   if(triangles.some(({t,p,n})=>normal(...p.map((q,i)=>q.clone().add(new Vector3(0,amount*(changes.get(t[i])||0),0)))).dot(n)<.2))continue;
   for(const [id,dy] of changes)if(dy)offsets.set(id,amount*dy);
   break;
  }
 }
 return (point,id)=>{const q=deform(point,id);q.y+=offsets.get(id)||0;return q;};
}
