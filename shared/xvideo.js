/* XVideo: builds an MP4 that X.com accepts (H.264 video + AAC audio, constant 30 fps,
   index at the front) from recorded audio with WebCodecs. Browsers without an AAC encoder
   (Chromebooks) make H.264 + Opus and /shared/xconv.php swaps the sound to AAC (picture copied).
   Needs mp4-muxer (MIT, Vanilagy) loaded first as window.Mp4Muxer.  (c) 2026 Wayne Lambright */
(function(){
'use strict';
const W=1280,H=720,FPS=30;
const VCODECS=['avc1.42001f','avc1.4d001f','avc1.640028'];
async function pickVideo(){if(typeof VideoEncoder==='undefined')return null;for(const c of VCODECS){try{const cfg={codec:c,width:W,height:H,bitrate:3000000,framerate:FPS,avc:{format:'avc'}};const s=await VideoEncoder.isConfigSupported(cfg);if(s&&s.supported)return cfg;}catch(e){}}return null;}
async function pickAudio(sr){if(typeof AudioEncoder==='undefined')return null;for(const rate of [sr,48000,44100]){try{const cfg={codec:'mp4a.40.2',sampleRate:rate,numberOfChannels:2,bitrate:192000};const s=await AudioEncoder.isConfigSupported(cfg);if(s&&s.supported)return cfg;}catch(e){}}
 // no AAC encoder (Chromebooks, some Linux): use Opus in the MP4, then the lambright.com server swaps the sound to AAC
 try{const cfg={codec:'opus',sampleRate:48000,numberOfChannels:2,bitrate:160000};const s=await AudioEncoder.isConfigSupported(cfg);if(s&&s.supported){cfg.viaServer=true;return cfg;}}catch(e){}return null;}
const XCONV='/shared/xconv.php';
async function serverFix(blob,onStatus){if(onStatus)onStatus('Making the sound X-ready on lambright.com...');
 let r;try{const fd=new FormData();fd.append('v',blob,'take.mp4');r=await fetch(XCONV,{method:'POST',body:fd});}catch(e){throw new Error('Could not reach the lambright.com converter: '+e.message);}
 if(!r.ok){let t='';try{t=await r.text();}catch(e){}throw new Error('Converter: '+(t||('error '+r.status)));}
 const out=await r.blob();if(out.size<1000)throw new Error('Converter sent back an empty file');return new Blob([out],{type:'video/mp4'});}
function resample(x,from,to){if(from===to)return x;const n=Math.floor(x.length*to/from),y=new Float32Array(n),r=from/to;for(let i=0;i<n;i++){const p=i*r,i0=p|0,f=p-i0;y[i]=(x[i0]||0)*(1-f)+(x[i0+1]||0)*f;}return y;}
async function supported(sr){if(!window.Mp4Muxer)return false;const v=await pickVideo(),a=await pickAudio(sr||48000);return !!(v&&a);}
function defaultDraw(g,o,t,win,lvl){ // g = 2d context, win = Float32Array of samples near t, lvl 0..1
 const th=o.theme||{};const bg=g.createRadialGradient(W/2,H/2,40,W/2,H/2,820);bg.addColorStop(0,th.bg2||'#222');bg.addColorStop(1,th.bg||'#000');g.fillStyle=bg;g.fillRect(0,0,W,H);
 g.textAlign='center';g.fillStyle=th.title||'#fff';g.font=(th.titleFont||'bold 60px sans-serif');g.fillText(o.title||'',W/2,100);
 g.fillStyle=th.text||'#bbb';g.font='26px sans-serif';g.fillText(o.subtitle||'',W/2,150);
 if(o.style==='ring'){g.strokeStyle=th.acc||'#fff';g.lineWidth=3+lvl*6;g.shadowColor=th.acc||'#fff';g.shadowBlur=10+lvl*30;g.beginPath();for(let i=0;i<=360;i++){const a=i/360*Math.PI*2,v=win[Math.floor(i/360*(win.length-1))]||0,r=160+lvl*40+v*150;const x=W/2+Math.cos(a)*r,y=H/2+20+Math.sin(a)*r;i?g.lineTo(x,y):g.moveTo(x,y);}g.stroke();g.shadowBlur=0;}
 else if(o.style==='bars'){const n=64;for(let i=0;i<n;i++){let m=0;const s=Math.floor(i/n*win.length),e=Math.floor((i+1)/n*win.length);for(let k=s;k<e;k++)m=Math.max(m,Math.abs(win[k]));const h=Math.max(4,m*380+lvl*40);g.fillStyle=i%2?(th.acc||'#f33'):(th.acc2||'#f93');g.fillRect(60+i*18.4,640-h,14,h);}}
 else{g.strokeStyle=th.acc||'#fff';g.lineWidth=4;g.shadowColor=th.acc||'#fff';g.shadowBlur=8+lvl*24;g.beginPath();for(let x=0;x<W;x++){const v=win[Math.floor(x/W*(win.length-1))]||0,y=H/2+40-v*280;x?g.lineTo(x,y):g.moveTo(x,y);}g.stroke();g.shadowBlur=0;}
 g.textAlign='left';g.fillStyle=th.text||'#bbb';g.font='24px monospace';g.fillText(Math.floor(t/60)+':'+('0'+Math.floor(t%60)).slice(-2),40,H-36);
 g.textAlign='right';g.font='24px sans-serif';g.fillText(o.credit||'',W-40,H-36);g.textAlign='left';}
/* make({L,R,sampleRate,title,subtitle,credit,theme,style,maxSeconds,onProgress,onStatus}) -> Promise<Blob video/mp4> */
// sound-only round trip for browsers without AAC: small Opus file up, raw AAC (ADTS) back, then mux here
async function aacFromServer(L,R,sr,gain,onStatus){const M=window.Mp4Muxer;
 if(onStatus)onStatus('Making the sound X-ready on lambright.com (sending just the sound)...');
 const cfg={codec:'opus',sampleRate:48000,numberOfChannels:2,bitrate:128000};
 if(sr!==48000){L=resample(L,sr,48000);R=resample(R,sr,48000);sr=48000;}
 const t2=new M.ArrayBufferTarget(),mx=new M.Muxer({target:t2,audio:{codec:'opus',numberOfChannels:2,sampleRate:sr},fastStart:'in-memory',firstTimestampBehavior:'offset'});
 let fail=null;const ae=new AudioEncoder({output:(c,m)=>mx.addAudioChunk(c,m),error:e=>{fail=e;}});ae.configure(cfg);
 const B=960;for(let s=0;s<L.length;s+=B){const n=Math.min(B,L.length-s),d=new Float32Array(n*2);for(let i=0;i<n;i++){d[i]=L[s+i]*gain;d[n+i]=R[s+i]*gain;}
  const ad=new AudioData({format:'f32-planar',sampleRate:sr,numberOfFrames:n,numberOfChannels:2,timestamp:Math.round(s/sr*1e6),data:d});ae.encode(ad);ad.close();
  if(ae.encodeQueueSize>40)await new Promise(r=>setTimeout(r,0));if(fail)throw fail;}
 await ae.flush();ae.close();mx.finalize();
 const fd=new FormData();fd.append('mode','aac');fd.append('v',new Blob([t2.buffer],{type:'audio/mp4'}),'sound.mp4');
 let r;try{r=await fetch(XCONV,{method:'POST',body:fd});}catch(e){throw new Error('Could not reach the lambright.com converter: '+e.message);}
 if(!r.ok){let t='';try{t=await r.text();}catch(e){}throw new Error('Converter: '+(t||('error '+r.status)));}
 return parseADTS(new Uint8Array(await r.arrayBuffer()));}
function parseADTS(u){const RATES=[96000,88200,64000,48000,44100,32000,24000,22050,16000,12000,11025,8000,7350];const fr=[];let p=0,info=null;
 while(p+7<=u.length){if(u[p]!==0xFF||(u[p+1]&0xF0)!==0xF0){p++;continue;}
  const prot=u[p+1]&1,prof=(u[p+2]>>6)+1,sfi=(u[p+2]>>2)&15,ch=((u[p+2]&1)<<2)|(u[p+3]>>6),len=((u[p+3]&3)<<11)|(u[p+4]<<3)|(u[p+5]>>5),hl=prot?7:9;
  if(len<hl||p+len>u.length)break;if(!info)info={sr:RATES[sfi],ch:ch,asc:new Uint8Array([(prof<<3)|(sfi>>1),((sfi&1)<<7)|(ch<<3)])};
  fr.push(u.subarray(p+hl,p+len));p+=len;}
 if(!info||!fr.length)throw new Error('Converter sent back no sound');return {info:info,frames:fr};}
async function make(o){
 const M=window.Mp4Muxer;if(!M)throw new Error('mp4 muxer not loaded');
 const vcfg=await pickVideo();if(!vcfg)throw new Error('This browser cannot encode H.264 video');
 let L=o.L,R=o.R||o.L,sr=o.sampleRate;const acfg=await pickAudio(sr);if(!acfg)throw new Error('This browser cannot encode AAC or Opus audio');const via=!!acfg.viaServer;delete acfg.viaServer;
 const maxS=o.maxSeconds||139.5;if(L.length/sr>maxS){L=L.subarray(0,Math.floor(maxS*sr));R=R.subarray(0,Math.floor(maxS*sr));}
 if(!via&&acfg.sampleRate!==sr){L=resample(L,sr,acfg.sampleRate);R=resample(R,sr,acfg.sampleRate);sr=acfg.sampleRate;}
 // gentle peak normalise so quiet takes are audible
 let pk=0;for(let i=0;i<L.length;i+=7){pk=Math.max(pk,Math.abs(L[i]),Math.abs(R[i]));}const gain=pk>0&&pk<.5?.5/pk:1;
 const dur=L.length/sr,nF=Math.max(1,Math.ceil(dur*FPS));
 let A=null;if(via)A=await aacFromServer(L,R,sr,gain,o.onStatus);
 if(via&&o.onStatus)o.onStatus('Sound is X-ready. Building the picture...');
 const target=new M.ArrayBufferTarget();
 const muxer=new M.Muxer({target,video:{codec:'avc',width:W,height:H,frameRate:FPS},audio:{codec:'aac',numberOfChannels:via?A.info.ch:2,sampleRate:via?A.info.sr:sr},fastStart:'in-memory',firstTimestampBehavior:'offset'});
 let fail=null;
 const ve=new VideoEncoder({output:(c,m)=>muxer.addVideoChunk(c,m),error:e=>{fail=e;}});ve.configure(vcfg);
 let ae=null;
 if(via){const fd=1024/A.info.sr*1e6;for(let i=0;i<A.frames.length;i++){const ch=new EncodedAudioChunk({type:'key',timestamp:Math.round(i*fd),duration:Math.round(fd),data:A.frames[i]});
   muxer.addAudioChunk(ch,i===0?{decoderConfig:{codec:'mp4a.40.2',sampleRate:A.info.sr,numberOfChannels:A.info.ch,description:A.info.asc}}:undefined);}}
 else{ae=new AudioEncoder({output:(c,m)=>muxer.addAudioChunk(c,m),error:e=>{fail=e;}});ae.configure(acfg);
  // audio in 1024-frame blocks
  const B=1024;for(let s=0;s<L.length;s+=B){const n=Math.min(B,L.length-s),d=new Float32Array(n*2);for(let i=0;i<n;i++){d[i]=L[s+i]*gain;d[n+i]=R[s+i]*gain;}
   const ad=new AudioData({format:'f32-planar',sampleRate:sr,numberOfFrames:n,numberOfChannels:2,timestamp:Math.round(s/sr*1e6),data:d});ae.encode(ad);ad.close();
   if(ae.encodeQueueSize>40)await new Promise(r=>setTimeout(r,0));if(fail)throw fail;}}
 const cv=document.createElement('canvas');cv.width=W;cv.height=H;const g=cv.getContext('2d');
 const draw=o.draw||defaultDraw,WIN=2048;let lv=0;
 for(let f=0;f<nF;f++){const t=f/FPS,c=Math.floor(t*sr),a=Math.max(0,c-WIN/2),win=new Float32Array(WIN);let rms=0;
  for(let i=0;i<WIN;i++){const v=((L[a+i]||0)+(R[a+i]||0))*.5*gain;win[i]=v;rms+=v*v;}rms=Math.sqrt(rms/WIN);lv=Math.max(rms*3,lv*.9);
  draw(g,o,t,win,Math.min(1,lv));
  const fr=new VideoFrame(cv,{timestamp:Math.round(f*1e6/FPS),duration:Math.round(1e6/FPS)});ve.encode(fr,{keyFrame:f%60===0});fr.close();
  if(ve.encodeQueueSize>8)await new Promise(r=>setTimeout(r,0));if(fail)throw fail;
  if(o.onProgress&&f%15===0)o.onProgress(f/nF);}
 await ve.flush();if(ae){await ae.flush();ae.close();}if(fail)throw fail;ve.close();muxer.finalize();
 if(o.onProgress)o.onProgress(1);
 return new Blob([target.buffer],{type:'video/mp4'});}
window.XVideo={supported,make,defaultDraw,serverFix};
})();
