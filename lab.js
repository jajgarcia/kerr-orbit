'use strict';
const $=id=>document.getElementById(id),disk=$('disk'),plot=$('plot'),N=720,P=N*N,G=4096,ctx=disk.getContext('2d'),image=ctx.createImageData(N,N);
let artistic=true,relativistic=true;
let spin=.998,inc=60,line=false,lo=1,hi=50,model=null,table,request=0,graph,frame=0,selected=-1;
const clamp=(x,a,b)=>Math.min(b,Math.max(x,a)),deg=Math.PI/180,fmt=v=>v.toFixed(1),limit=()=>line?10:50;
function buttons(id,options,selected,onClick){
 let box=$(id);box.replaceChildren();
 for(const [name,v] of options){let b=document.createElement('button');b.textContent=name;b.setAttribute('aria-pressed',v===selected);b.onclick=()=>onClick(v);box.append(b)}
}
function innerRadius(a){
 const z=1+Math.cbrt(1-a*a)*(Math.cbrt(1+a)+Math.cbrt(1-a)),w=Math.sqrt(3*a*a+z*z);
 return 3+w-Math.sqrt((3-z)*(3+z+2*w));
}
function viewLabels(){
 motionLabels();
 $('relativity').setAttribute('aria-checked',relativistic);
 $('relstate').textContent=relativistic?'On':'Off';
 $('transferNote').textContent=relativistic?'Kerr ray tracing':'Flat projection · g = 1';
 $('artistic').setAttribute('aria-pressed',artistic);
 $('science').setAttribute('aria-pressed',!artistic);
 $('legend').classList.toggle('art',artistic);
 $('legendText').textContent=artistic?'illustrative texture':'relative intensity';
 disk.setAttribute('aria-label',(artistic?'Artistic':'Scientific')+' map of observed band intensity, '+(relativistic?'Kerr transfer':'flat projection'));
}
function styleView(v){
 artistic=v;viewLabels();
 if(model&&model.spectrum)paint();
}
$('science').onclick=()=>styleView(false);
$('artistic').onclick=()=>styleView(true);
$('relativity').onclick=()=>{relativistic=!relativistic;load()};
function setControls(){
 viewLabels();
 buttons('spins',[0,.25,.5,.75,.998].map(v=>[v,v]),spin,v=>{spin=v;load()});
 buttons('incs',[30,40,50,60,75].map(v=>[v+'°',v]),inc,v=>{inc=v;load()});
 buttons('models',[['XILLVER',false],['Fe line',true]],line,v=>{if(v===line)return;line=v;lo=1;hi=limit();setControls();update()});
 $('heading').textContent=line?'Iron line profile':'Reflected spectrum';
 $('low').max=limit()-.1;$('high').max=limit();
 $('params').innerHTML=line?'Monochromatic Fe Kα · 6.40 keV':'Γ = 2.0  ·  log ξ = 3.0  ·  A<sub>Fe</sub> = 1  ·  E<sub>cut</sub> = 300 keV';

 $('physics').innerHTML='ISCO '+innerRadius(spin).toFixed(2)+' r<sub>g</sub>  ·  Outer edge 20 r<sub>g</sub>  ·  q = 3';
}
let lut=new Uint8Array(3072);
const stops=[[3,5,9],[34,18,36],[89,32,53],[154,50,45],[208,80,36],[244,129,51],[255,181,81],[255,219,136],[255,249,220]];
for(let i=0;i<1024;i++){let u=i/1023*8,k=Math.min(7,Math.floor(u));for(let j=0;j<3;j++)lut[i*3+j]=Math.round(stops[k][j]+(u-k)*(stops[k+1][j]-stops[k][j]))}
const coeff=4096/Math.log(2000),shifts=Float64Array.from({length:G},(_,j)=>coeff*Math.log(5000/Math.max(1,j)));
function rays(rgba,a,i){
 const inner=innerRadius(a),ci=Math.cos(i*deg);
 const g=new Uint16Array(P),r=new Float32Array(P),weight=new Float32Array(P),mu=new Float32Array(P),hist=new Float64Array(G*10),pix=[],cos2=Math.cos(i*deg)**2;
 for(let k=0;k<P;k++){
  const al=(k%N+.5-360)/16,b=(360-Math.floor(k/N)-.5)/16;
  let gi,rr,c;
  if(rgba){
   const j=k*4;gi=rgba[j]*16+(rgba[j+2]>>4);if(!gi)continue;
   rr=(rgba[j+1]*16+(rgba[j+2]&15))/200;
   c=clamp((gi/2500)*Math.sqrt(Math.max(0,b*b+(al*al-a*a)*cos2))/rr,0,1);
  }else{
   rr=Math.sqrt(al*al+b*b/cos2);
   if(rr<inner||rr>20)continue;
   gi=2500;c=ci;
  }
  const gg=gi/2500;
  g[k]=gi;r[k]=rr;weight[k]=gg**4/rr**3;mu[k]=c;pix.push(k);
  let u=clamp(mu[k]*10-.5,0,9),l=Math.min(8,Math.floor(u)),f=u-l;
  hist[gi*10+l]+=weight[k]*(1-f);hist[gi*10+l+1]+=weight[k]*f;
 }
 const active=[];for(let n=0;n<hist.length;n++)if(hist[n]>0)active.push(n);
 return {g,r,weight,mu,hist,pix:Int32Array.from(pix),active:Int32Array.from(active)}
}
// Retain the two transfer states for instant flips at a fixed geometry.
const transferCache=new Map();
async function pixels(url){
 const pic=new Image();pic.src=url;await pic.decode();
 if(pic.naturalWidth!==N||pic.naturalHeight!==N)throw Error('Unexpected map size');
 const temp=document.createElement('canvas');temp.width=temp.height=N;
 const c=temp.getContext('2d');c.drawImage(pic,0,0);
 return c.getImageData(0,0,N,N).data;
}
async function load(){
 suspendMotion();if(model)model.job=null;
 const token=++request;setControls();selected=-1;probe(-1);
 const stem='a'+Math.round(spin*1000)+'_i'+inc;
 const key=(relativistic?'kerr':'flat')+stem;
 if(transferCache.has(key)){
   model=transferCache.get(key);disk.classList.remove('isloading');plot.classList.remove('isloading');$('notice').textContent='';update();return
 }
 model=null;$('notice').textContent='Loading transfer map…';
 disk.classList.add('isloading');plot.classList.add('isloading');$('save').disabled=true;
 try{
  const name=relativistic?stem:'flat_i'+inc;
  let [t,raw,tex]=await Promise.all([table||fetch('data/reflection.json').then(r=>r.json()),
    relativistic?pixels('data/'+stem+'.png'):null,pixels('art/'+name+'.png')]);
  if(token!==request)return;
  if(!table)table=t.map(x=>Float64Array.from(x));
  model=rays(raw,spin,inc);
  model.filaments=new Float32Array(P);
  for(const k of model.pix)model.filaments[k]=Math.exp(((tex[4*k]||128)-128)/32);
  if(transferCache.size>=2)transferCache.delete(transferCache.keys().next().value);
  transferCache.set(key,model);
  $('notice').textContent='';disk.classList.remove('isloading');plot.classList.remove('isloading');update();
 }catch(err){if(token===request){$('notice').textContent='Map unavailable. Tap Reset to retry.';console.error(err)}}
}
function cdf(row,x){
 let j=x|0;return x<=0?0:x>=4096?row[4096]:row[j]+(x-j)*(row[j+1]-row[j])
}
function integrate(e){
 let sum=0,z=coeff*Math.log(e),{hist,active}=model;
 for(let i=0;i<active.length;i++){
  let n=active[i],gi=(n/10)|0;
  sum+=hist[n]*(line?(gi*6.4/2500<e?1:0):cdf(table[n%10],z+shifts[gi]));
 }
 return sum;
}
function update(){
 if(!model)return;
 if(model.curves?.[+line]){model.spectrum=model.curves[+line];$('save').disabled=false;setBand(lo,hi);return}
 let n=line?180:320,max=limit(),edges=Array.from({length:n+1},(_,k)=>max**(k/n)),flux=edges.map(integrate);
 let vals=edges.slice(1).map((_,j)=>flux[j+1]-flux[j]),peak=Math.max(...vals);
 model.spectrum={edges,vals,peak,total:flux[n]-flux[0]};model.curves??=[];model.curves[+line]=model.spectrum;$('save').disabled=false;setBand(lo,hi);
}
function setBand(l,h){
 lo=clamp(Math.round(l*10)/10,1,limit()-.1);hi=clamp(Math.round(h*10)/10,+(lo+.1).toFixed(1),limit());
 $('low').value=lo;$('high').value=hi;$('lout').textContent=fmt(lo)+' keV';$('hout').textContent=fmt(hi)+' keV';
 $('bandtext').textContent=fmt(lo)+'–'+fmt(hi)+' keV';
 const bands=[['Full',1,limit()],['Red wing',3,5],['Fe K',6,6.8],['Blue wing',7,9],...line?[]:[['Compton hump',15,40]]];
 buttons('bands',bands.map(([name],i)=>[name,i]),bands.findIndex(([name,l,h])=>l===lo&&h===hi),i=>setBand(...bands[i].slice(1)));
 cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{if(model){paint();chart()}})
}
const kernel=new Float64Array(G*10),values=new Float32Array(P);
// The watch tint after applying contrast t = brightness^0.59.
// All operations below affect display pixels only.
const tint=new Uint8ClampedArray(4096*3);
for(let j=0;j<4096;j++){
 const t=j/256;
 tint[3*j]=255*(1-Math.exp(-1.59*t));
 tint[3*j+1]=255*(1-Math.exp(-.65*t**1.18));
 tint[3*j+2]=255*(1-Math.exp(-.27*t**1.04));
}
const bloomSizes=[3,12,36],levels=bloomSizes.map(d=>new Float32Array((N/d)**2));
const halo=new Float32Array(P);
function bloom(rgba){
 halo.fill(0);
 // Accumulate light on three coarse grids, then interpolate it back.
 for(let j=0;j<levels.length;j++){
  let a=levels[j],d=bloomSizes[j],w=N/d;
  a.fill(0);
  for(const k of model.pix){
   if(values[k]<=0)continue;
   const x=(k%N+.5)/d-.5,y=(((k/N)|0)+.5)/d-.5;
   const ix=Math.floor(x),iy=Math.floor(y),u=x-ix,v=y-iy,m=iy*w+ix;
   const E=(rgba[k*4]+2*rgba[k*4+1])/(3*d*d);
   a[m]+=(1-u)*(1-v)*E;a[m+1]+=u*(1-v)*E;
   a[m+w]+=(1-u)*v*E;a[m+w+1]+=u*v*E;
  }
  const level=[.34,.24,.2][j];
  for(let y=0;y<N;y++){
   let by=(y+.5)/d-.5,iy=clamp(Math.floor(by),0,w-2),v=clamp(by-iy,0,1);
   for(let x=0;x<N;x++){
    const bx=(x+.5)/d-.5,ix=clamp(Math.floor(bx),0,w-2),u=clamp(bx-ix,0,1),m=iy*w+ix;
    let b=level*((1-v)*((1-u)*a[m]+u*a[m+1])+v*((1-u)*a[m+w]+u*a[m+w+1]));
    if(b<.5)continue;
    const k=4*(y*N+x);
    halo[k/4]+=b*(1-halo[k/4]/255);
    if(rgba[k+3]===0){rgba[k]=3;rgba[k+1]=5;rgba[k+2]=9;rgba[k+3]=255}
    rgba[k]+=b*(1-rgba[k]/255);rgba[k+1]+=.64*b*(1-rgba[k+1]/255);rgba[k+2]+=.33*b*(1-rgba[k+2]/255);
   }
  }
 }
}
function paint(){
 suspendMotion();model.job=null;
 const {g,r,weight,mu,pix,active,spectrum}=model;
 const l=coeff*Math.log(lo),h=coeff*Math.log(hi);
 for(let j=0;j<active.length;j++){
  let n=active[j],gi=(n/10)|0,x=shifts[gi],e=gi*6.4/2500;
  kernel[n]=line?+(e>=lo&&e<hi):cdf(table[n%10],x+h)-cdf(table[n%10],x+l);
 }
 let peak=0,sum=0,allpeak=0;
 for(let j=0;j<pix.length;j++){
  let k=pix[j],u=clamp(mu[k]*10-.5,0,9),m=Math.min(8,u|0),f=u-m,n=10*g[k]+m;
  let v=weight[k]*((1-f)*kernel[n]+f*kernel[n+1]);values[k]=v;
  peak=Math.max(v,peak);sum+=v;allpeak=Math.max(allpeak,weight[k]);
 }
 let expected=integrate(hi)-integrate(lo);
 if(Math.abs(expected-sum)>spectrum.total*1e-7)throw Error('Inconsistent flux');
 $('fraction').textContent=(100*sum/spectrum.total).toFixed(1)+'% of flux';
 const rgba=image.data;rgba.fill(0);
 for(let j=0;j<pix.length;j++){
  let k=pix[j],v=values[k],s=v>0?Math.min(1,(v/peak)**.32):0,n=Math.round(s*1023)*3;
  if(line&&!v){let t=10+22*(weight[k]/allpeak)**.32;rgba[k*4]=t*.8;rgba[k*4+1]=t;rgba[k*4+2]=t*1.35}
  else if(artistic){
   let fade=clamp((20-r[k])/4,0,1);fade=fade*fade*(3-2*fade);
   const t=4.5*(v/peak)**.49*model.filaments[k]*fade;
   const j=3*Math.min(4095,Math.round(t*256));
   for(let c=0;c<3;c++)rgba[k*4+c]=tint[j+c];
  }else for(let c=0;c<3;c++)rgba[k*4+c]=lut[n+c];
  rgba[k*4+3]=255;
 }
 if(artistic&&peak)bloom(rgba);
 ctx.putImageData(image,0,0);
 $('notice').textContent=peak?'':line&&!relativistic?'All line flux is at 6.40 keV. Select Fe K.':'No emission in this band';
 prepareMotion(model,peak);
}
function chart(){
 if(!model)return;
 let w=plot.clientWidth,h=plot.clientHeight,ratio=window.devicePixelRatio||1;
 plot.width=w*ratio;plot.height=h*ratio;
 let c=plot.getContext('2d');c.scale(ratio,ratio);let L=44,R=w-20,T=30,B=h-42;
 const {edges,vals,peak}=model.spectrum, X=e=>L+Math.log(e)/Math.log(limit())*(R-L),Y=v=>B-(B-T)*v;
 graph={L,R,B,T};c.font='12px system-ui';c.strokeStyle='#26303b';c.fillStyle='#aab6c6';c.textAlign='right';
 function rule(x,y,x2,y2){c.beginPath();c.moveTo(x,y);c.lineTo(x2,y2);c.stroke()}
 for(let v of [0,.25,.5,.75,1]){c.fillText(v.toString(),L-7,Y(v)+4);rule(L,Y(v),R,Y(v))}
 c.textAlign='left';c.fillText('E Fᴇ / peak',L,16);c.textAlign='center';
 for(let e of (line?[1,2,3,4,5,6,8,10]:[1,2,3,5,7,10,20,30,50])){if(w<390&&(e===7||e===5||e===30))continue;c.fillText(e,X(e),B+17);rule(X(e),T,X(e),B)}
 c.fillText('Observed energy (keV)',(L+R)/2,h-3);
 c.fillStyle='#63ddd917';c.fillRect(X(lo),T,X(hi)-X(lo),B-T);
 let grad=c.createLinearGradient(0,T,0,B);grad.addColorStop(0,'#ffb76055');grad.addColorStop(1,'#ff993300');
 if(line&&!relativistic){
  c.strokeStyle='#ffbc74';c.lineWidth=2;
  rule(L,B,R,B);rule(X(6.4),B,X(6.4),T);
  c.fillStyle='#ffbc74';c.textAlign='right';c.fillText('6.40 keV',X(6.4)-6,T+14);
 }else{
 c.beginPath();vals.forEach((v,j)=>{let x=X(Math.sqrt(edges[j]*edges[j+1]));c.lineTo(x,Y(v/peak))});
 c.strokeStyle='#ffbc74';c.lineWidth=2;c.lineJoin='round';c.stroke();c.lineTo(R,B);c.lineTo(L,B);c.closePath();c.fillStyle=grad;c.fill();
 }
 c.strokeStyle='#76e0de';c.fillStyle='#76e0de';c.lineWidth=1.4;
 for(let e of [lo,hi]){rule(X(e),T,X(e),B);c.beginPath();c.arc(X(e),T,3.5,0,2*Math.PI);c.fill()}
}
function probe(k){
 selected=k;
 if(!model||k<0||!model.g[k]){$('probe').textContent='Tap the disk to inspect a ray';$('pin').hidden=true;return}
 let g=model.g[k]/2500;
 $('probe').innerHTML='r = '+model.r[k].toFixed(2)+' r<sub>g</sub>   ·   g = '+g.toFixed(3)+'   ·   θₑ = '+(Math.acos(model.mu[k])/deg).toFixed(1)+'°   ·   Fe → '+(6.4*g).toFixed(2)+' keV';
 let b=disk.getBoundingClientRect(),s=$('sky').getBoundingClientRect(),side=Math.min(b.width,b.height);
 let pin=$('pin');pin.hidden=false;pin.style.left=b.left-s.left+b.width/2+((k%N+.5)/N-.5)*side+'px';pin.style.top=b.top-s.top+b.height/2+((Math.floor(k/N)+.5)/N-.5)*side+'px';
}
disk.onclick=e=>{let b=disk.getBoundingClientRect(),side=Math.min(b.width,b.height),x=Math.floor(N*((e.clientX-b.left-b.width/2)/side+.5)),y=Math.floor(N*((e.clientY-b.top-b.height/2)/side+.5));probe(x<0||y<0||x>=N||y>=N?-1:x+y*N)};
let start=null;const energy=e=>limit()**clamp((e.clientX-plot.getBoundingClientRect().left-graph.L)/(graph.R-graph.L),0,1);
plot.onpointerdown=e=>{if(!model||!graph)return;plot.setPointerCapture(e.pointerId);start=energy(e)};
plot.onpointermove=e=>{if(start!=null){let v=energy(e);setBand(Math.min(v,start),Math.max(v,start))}};
plot.onpointerup=e=>{if(start==null)return;let v=energy(e);if(Math.abs(v-start)<.08)setBand(v-.2,v+.2);else setBand(Math.min(v,start),Math.max(v,start));start=null};
plot.onpointercancel=()=>start=null;
$('low').oninput=e=>setBand(Math.min(+e.target.value,hi-.1),hi);
$('high').oninput=e=>setBand(lo,Math.max(+e.target.value,lo+.1));
$('reset').onclick=()=>{moving=!reduceMotion.matches;rate=1;orbitTime=0;artistic=true;relativistic=true;spin=.998;inc=60;line=false;lo=1;hi=50;load()};
$('save').onclick=()=>{
 if(!model)return;let {edges,vals,peak,total}=model.spectrum;
 let rows=['E_low_keV,E_high_keV,EF_E_over_peak,energy_fraction,band_fraction_of_total,spin,inclination_deg,model,low_keV,high_keV,transfer'];
 vals.forEach((v,i)=>{let a=Math.max(lo,edges[i]),b=Math.min(hi,edges[i+1]);rows.push([edges[i],edges[i+1],v/peak,v/total,b<=a?0:a===edges[i]&&b===edges[i+1]?v/total:(integrate(b)-integrate(a))/total,spin,inc,line?'line6.4':'xillver',lo,hi,relativistic?'kerr':'flat'].join(','))});
 let a=document.createElement('a');a.download=(relativistic?'kerr-':'flat-')+(line?'line':'xillver')+'-a'+spin+'-i'+inc+'.csv';a.href=URL.createObjectURL(new Blob([rows.join('\n')],{type:'text/csv'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
};
window.addEventListener('resize',()=>{chart();probe(selected)});
// A moving texture on the disk, sampled at fixed ray intersections.
// Keep playback time independent of the steady flux calculation.
const reduceMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
let moving=!reduceMotion.matches,rate=1,orbitTime=0,orbitFrame=0,orbitStamp=0;
let pendingAtlas=null,activeFlow=null,onscreen=true;
const rateButtons=Array.from($('rates').querySelectorAll('button'));
function motionLabels(){
 $('motionBar').hidden=!artistic;
 $('motion').setAttribute('aria-checked',moving);
 $('motionState').textContent=moving?'On':'Off';
 for(const b of rateButtons){
  b.setAttribute('aria-pressed',Number(b.dataset.rate)===rate);
  b.disabled=!moving;
 }
}
function stopClock(){
 cancelAnimationFrame(orbitFrame);orbitFrame=0;orbitStamp=0;
}
function suspendMotion(){
 stopClock();activeFlow=null;$('motionStatus').textContent='';
}
function startClock(){
 if(!orbitFrame&&moving&&activeFlow&&artistic&&!document.hidden&&onscreen)
  orbitFrame=requestAnimationFrame(tick);
}
function tick(now){
 orbitFrame=0;
 if(!moving||!artistic||!activeFlow||document.hidden||!onscreen)return;
 if(!orbitStamp)orbitStamp=now;
 const dt=now-orbitStamp;
 if(dt>=31){
  orbitTime+=Math.min(dt,100)*.001*rate;orbitStamp=now;
  drawFlow(activeFlow,orbitTime);
 }
 startClock();
}
$('motion').onclick=()=>{
 moving=!moving;motionLabels();
 if(!moving){stopClock();$('motionStatus').textContent=''}
 else if(activeFlow)startClock();
 else if(model?.spectrum)paint();
};
for(const btn of rateButtons)btn.onclick=()=>{rate=Number(btn.dataset.rate);motionLabels()};
document.addEventListener('visibilitychange',()=>document.hidden?stopClock():startClock());
if('IntersectionObserver' in window){
 const visibility=new IntersectionObserver(entries=>{
  onscreen=entries[entries.length-1].isIntersecting;onscreen?startClock():stopClock();
 });
 visibility.observe(disk);
}
reduceMotion.addEventListener?.('change',()=>{
 if(reduceMotion.matches){moving=false;stopClock();motionLabels()}
});
async function readAtlas(){
 const pic=new Image();pic.src='flow/weave.png';await pic.decode();
 const cv=document.createElement('canvas');cv.width=1024;cv.height=1536;
 const c=cv.getContext('2d');c.drawImage(pic,0,0);
 const pixels=c.getImageData(0,0,1024,1536).data;
 const texture=new Float32Array(1025*1536);
 const lut=Float32Array.from({length:256},(_,i)=>Math.exp((i-128)/32));
 for(let y=0;y<1536;y++){
  const base=y*1025;
  for(let x=0;x<1024;x++)texture[base+x]=lut[pixels[4*(y*1024+x)]];
  texture[base+1024]=texture[base];
 }
 return texture;
}
function motionUV(m,raw,a,i){
 const count=m.pix.length,az=new Float32Array(count),speed=new Float32Array(count),
 row=new Int32Array(count),frac=new Float32Array(count);
 const ci=Math.cos(i*deg),tau=2*Math.PI;
 for(let j=0;j<count;j++){
  const k=m.pix[j],r=m.r[k];
  let v;
  if(raw){
   const z=k*4;
   az[j]=(raw[z]*16+(raw[z+2]>>4))*.25;
   v=(raw[z+1]*16+(raw[z+2]&15))*1535/4095;
  }else{
   az[j]=Math.atan2((k%N+.5-360),(Math.floor(k/N)+.5-360)/ci)*1024/tau;
   v=Math.log(r/1.2)*1535/Math.log(20/1.2);
  }
  const y=clamp(Math.floor(v),0,1534);
  row[j]=y*1025;frac[j]=clamp(v-y,0,1);
  speed[j]=1024*5.4/(tau*(r*Math.sqrt(r)+a));
 }
 return {az,speed,row,frac};
}
function sampleWeave(tex,y,f,u){
 const x=Math.floor(u),j=y+(x&1023),q=u-x;
 const a=tex[j]+(tex[j+1]-tex[j])*q;
 const b=tex[j+1025]+(tex[j+1026]-tex[j+1025])*q;
 return a+(b-a)*f;
}
function drawFlow(flow,t){
 const {uv,atlas,pix,amplitude,light}=flow;
 const {az,speed,row,frac}=uv;
 // Cross-fade overlapping, co-rotating patterns. A phase is replaced
 // only at zero weight, so the disk never snaps back to a start frame.
 const period=5,cycle=Math.floor(t/period),age=t-cycle*period;
 const phase=(cycle*173)%1024,mix=.5-.5*Math.cos(Math.PI*age/period);
 const data=image.data;
 for(let j=0;j<pix.length;j++){
  if(amplitude[j]===0)continue;
  const anchor=az[j]-phase-speed[j]*age;
  const a=sampleWeave(atlas,row[j],frac[j],anchor);
  const b=sampleWeave(atlas,row[j],frac[j],anchor+period*speed[j]-173);
  const u=(a+(b-a)*mix)*amplitude[j];
  const pos=3*Math.min(4095,(u+.5)|0),k=pix[j]*4;
  const g=light[j];
  data[k]=tint[pos]+g*(1-tint[pos]/255);
  data[k+1]=tint[pos+1]+.64*g*(1-tint[pos+1]/255);
  data[k+2]=tint[pos+2]+.33*g*(1-tint[pos+2]/255);
 }
 ctx.putImageData(image,0,0);
}
function prepareMotion(m,peak){
 if(!artistic||!peak)return;
 if(m.uv&&m.atlas&&(moving||orbitTime>0)){bindMotion(m,peak);return}
 if(!moving)return;
 const target={};m.job=target;
 $('motionStatus').textContent='Loading orbital motion…';
 const a=spin,i=inc,curve=relativistic;
 if(!pendingAtlas)pendingAtlas=readAtlas().catch(err=>{pendingAtlas=null;throw err});
 if(!m.flowMap)m.flowMap=curve?pixels('flow/a'+Math.round(a*1000)+'_i'+i+'.png'):Promise.resolve(null);
 Promise.all([pendingAtlas,m.flowMap]).then(([atlas,raw])=>{
  if(target!==m.job)return;
  m.uv=motionUV(m,raw,a,i);m.atlas=atlas;m.flowMap=null;
  if(model===m&&moving&&artistic&&m.job===target){
   $('motionStatus').textContent='';bindMotion(m,peak);
  }
 }).catch(()=>{
  m.flowMap=null;
  if(model!==m||m.job!==target||!artistic||!moving)return;
  moving=false;motionLabels();$('motionStatus').textContent='Motion could not load. Turn it on to retry.';
 });
}
function bindMotion(m,peak){
 const pix=m.pix,amplitude=new Float32Array(pix.length),light=new Uint8Array(pix.length);
 // Cache the slowly varying halo. Update only the visible band, leaving
 // the black-hole silhouette, energy mask and inactive background fixed.
 for(let j=0;j<pix.length;j++){
  const k=pix[j];if(!values[k])continue;
  let fade=clamp((20-m.r[k])/4,0,1);fade=fade*fade*(3-2*fade);
  const amp=1152*(values[k]/peak)**.49*fade;
  amplitude[j]=amp;
  light[j]=halo[k];
 }
 activeFlow={pix,atlas:m.atlas,uv:m.uv,amplitude,light};
 drawFlow(activeFlow,orbitTime);startClock();
}

load();
