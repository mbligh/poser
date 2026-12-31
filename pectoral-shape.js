// Rest-space pectoralis major bulk for HM08 Detailed. Coordinates are metres
// in the canonical body; the field is deliberately independent of gender,
// breast size, Build and the optional surface-definition layer.
function smooth(v,a,b){
 const t=Math.max(0,Math.min(1,(v-a)/(b-a)));
 return t*t*(3-2*t);
}
export function pectoralSample(x,y,z){
 const u=Math.abs(x);
 // A single broad, softly rounded fan instead of stacked Gaussian crowns.
 // The lower sternocostal edge rises toward the humerus; the upper head
 // tapers gradually to the clavicle without a second high point.
 const lateral=smooth(u,.075,.170);
 const lower=.288+.064*lateral;
 const width=smooth(u,.009,.043)*(1-smooth(u,.122,.185));
 const belly=smooth(y,lower,lower+.064)*(1-smooth(y,.378+.024*lateral,.528));
 const front=smooth(z,.035,.090);
 // A shallow forward translation across the broad belly keeps the existing
 // breast tissue on top and avoids a concentrated, nipple-like peak.
 return .012*width*belly*front;
}
export function pectoralStrength(muscle){
 const signed=2*muscle-1;
 // Keep neutral unchanged and avoid hollowing the chest at minimum muscle.
 return signed<0?.35*signed:signed;
}
export function addPectoralBulk(rig,details,muscle){
 const strength=pectoralStrength(muscle);
 if(!strength)return;
 const {base,count,nearest}=rig;
 // Fitted helpers follow the skin, but skeleton helper/pivot records do not.
 for(let i=0;i<count;i++){
  const j=3*(nearest?.[i]??i);
  details[3*i+2]+=strength*pectoralSample(base[j],base[j+1],base[j+2]);
 }
}
