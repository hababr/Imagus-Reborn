// Run from this directory with npm test; see README.md.
const os = require('node:os');
const browserOptions = process.env.BROWSER_EXECUTABLE ? {executablePath:process.env.BROWSER_EXECUTABLE} : {channel:'chromium'};
const fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../../src');
const official=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/x-com.json'),'utf8'))['X.COM'];
const defaults=JSON.parse(fs.readFileSync(path.join(root,'data/defaults.json'),'utf8'));
const checks=[];
const pass=s=>{checks.push(s);console.log('PASS',s)};
async function fixture(browser,base){
 const page=await browser.newPage({viewport:{width:1280,height:900}});
 await page.route('**/*',r=>r.fulfill(r.request().resourceType()==='document'?{contentType:'text/html',body:'<!doctype html><body></body>'}:{contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="green"/></svg>'}));
 await page.goto('https://x.com/home');
 await page.setContent('<style>article{position:relative}img,video{width:180px;height:100px}a{display:inline-block}.tile{display:inline-block;position:relative}.overlay{position:absolute;inset:0}</style><article><a id="title" aria-label="Post date" href="https://x.com/test/status/1234567890">Post title</a><div class="tile" data-testid="videoComponent"><img id="first" draggable="true" src="https://pbs.twimg.com/amplify_video_thumb/111/img/one.jpg?name=small"></div><div class="tile" data-testid="videoComponent"><video id="second" poster="https://pbs.twimg.com/amplify_video_thumb/222/img/two.jpg?name=small" src="blob:https://x.com/12345678-1234-1234-1234-123456789012"></video><span class="overlay" id="overlay">Play</span></div><div class="tile"><img id="photo" draggable="true" src="https://pbs.twimg.com/media/photo.jpg?name=small"></div></article>');
 await page.evaluate(()=>{window.chrome={runtime:{sendMessage:async m=>{(window.__messages||=[]).push(m)},onMessage:{addListener(){},removeListener(){}}}}});
 await page.addScriptTag({content:fs.readFileSync(path.join(base,'common/app.js'),'utf8')});
 await page.addScriptTag({content:fs.readFileSync(path.join(root,'common/hover-rules.js'),'utf8')});
 let content=fs.readFileSync(path.join(base,'content/content.js'),'utf8').replace('})(window, document);','window.__p=PVI; window.__dimensions=viewportDimensions; })(window, document);');
 await page.addScriptTag({content});
 await page.evaluate(d=>{
  cfg=d;cfg.hz.delay=0;cfg.hz.asyncRules=false;cfg.hz.pileWheel=1;cfg.hz.scrollDelay=0;cfg.hz.smoothScroll=false;
  const p=__p;window.removeEventListener('mousemove',p.onInitMouseMove,true);__dimensions();
  p.attrObserver=null;p.ROOT=document.createElement('div');p.ROOT.attachShadow({mode:'open'});p.DIV=document.createElement('div');
  p.IMG=document.createElement('img');p.VID=document.createElement('video');p.CNT=p.IMG;
  p.CAP=document.createElement('div');p.CAP.appendChild(document.createElement('span'));p.CAP_TIME=document.createElement('div');
  p.create=()=>{};p.createCAP=()=>{};p.gallery=()=>{};p.prepareCaption=()=>{};p._preload=()=>{};
  p.set=src=>{window.__selected=src;p.CNT=JSON.stringify(src).includes('.mp4')?p.VID:p.IMG;p.state=4};
  p.show=m=>{window.__show=m};
 },defaults);
 return page;
}
async function run(page,flags={},id='first',single=false){
 return page.evaluate(async({official,flags,id,single})=>{
  const p=__p;clearTimeout(p.timers.resolver);p.stack={};p.resetAllNodes();document.querySelectorAll('article *').forEach(el=>p.resetNode(el));p.resolving=[];p.state=1;window.__messages=[];window.__selected=null;window.__show=null;
  const raw=HoverRules.expandRules({'X.COM':{...official,...flags}});
  cfg.sieve=raw.map(r=>({...r,res:1}));p.convertSieveRegexes();
  const el=document.getElementById(id),rect=el.getBoundingClientRect();p.TRG=el;
  const result=p.find(el,rect.x+20,rect.y+20);
  await new Promise(r=>setTimeout(r,80));
  const request=__messages.find(m=>m.cmd==='resolve');
  if(!request)return {result,request:null,selected:window.__selected,show:window.__show};
  const media=[{media_url_https:'https://pbs.twimg.com/amplify_video_thumb/111/img/one.jpg',video_info:{variants:[{content_type:'video/mp4',bitrate:1000,url:'https://video.twimg.com/first.mp4'}]}},{media_url_https:'https://pbs.twimg.com/amplify_video_thumb/222/img/two.jpg',video_info:{variants:[{content_type:'video/mp4',bitrate:1000,url:'https://video.twimg.com/second.mp4'}]}},{media_url_https:'https://pbs.twimg.com/media/photo.jpg'}];
  if(single)media.splice(1);
  const params={...request.params,_:JSON.stringify({text:'fixture',mediaDetails:media}),base:'https://cdn.syndication.twimg.com/',url:[request.url],rule:{...request.params.rule,req_res:raw[request.params.rule.id].res.slice(2)}};
  await p.onMessage({cmd:'resolved',id:request.id,m:true,params});
  const album=p.stack[el.IMGS_album];
  return {result,request:{url:request.url,imgId:request.params[3]},selected:window.__selected,show:window.__show,album:album?JSON.parse(JSON.stringify(album)):null};
 },{official,flags,id,single});
}
(async()=>{
 const browser=await chromium.launch({...browserOptions,headless:true});
 try{
  const page=await fixture(browser,root);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const on=await run(page);
  assert.equal(on.result,null,'Default video hover must request post resolver, not return the post URL as media');
  assert.ok(on.request,'Default hover must reach official resolver');assert.match(JSON.stringify(on.selected),/first\.mp4/);assert.equal(on.album.length,4);pass('Extension resolves official X.COM video and album with default switches');
  // The existing wheel handler ignores events within 500 ms of navigation.
  await page.waitForFunction(()=>performance.now()>=550);
  const wheel=await page.evaluate(()=>{
   const p=__p,r=p.TRG.getBoundingClientRect();const before=p.stack[p.TRG.IMGS_album][0];
   const e=new WheelEvent('wheel',{clientX:r.x+20,clientY:r.y+20,deltaY:120,cancelable:true});p.onWheel(e);
   return {before,after:p.stack[p.TRG.IMGS_album][0],selected:__selected,prevented:e.defaultPrevented};
  });
  assert.equal(wheel.after,wheel.before+1);assert.match(JSON.stringify(wheel.selected),/second\.mp4/);assert.equal(wheel.prevented,true);pass('Actual wheel handler advances video album to second video');
  const off=await run(page,{coverVideo:false});assert.match(JSON.stringify(off.selected),/one.*name=orig/);assert.doesNotMatch(JSON.stringify(off.album),/\.mp4|blob:/);assert.equal(off.album.length,4);pass('Video off returns a cover album with no video sources');
  const coverWheel=await page.evaluate(()=>{
   const p=__p,r=p.TRG.getBoundingClientRect();p.onWheel(new WheelEvent('wheel',{clientX:r.x+20,clientY:r.y+20,deltaY:120,cancelable:true}));
   return {index:p.stack[p.TRG.IMGS_album][0],selected:__selected,context:p.TRG.IMGS_hoverContext};
  });
  assert.equal(coverWheel.index,2);assert.match(JSON.stringify(coverWheel.selected),/two.*name=orig/);assert.ok(coverWheel.context?.cover);pass('Cover-only album wheel advances and retains hover context');
  const userCover={img:'^pbs\\.twimg\\.com/amplify_video_thumb/.+',to:'https://pbs.twimg.com/media/custom.jpg?name=orig'};
  const custom=await run(page,{coverVideo:false,coverRules:userCover});assert.match(JSON.stringify(custom.result),/custom\.jpg/);assert.equal(custom.request,null);pass('User supplemental image rule takes precedence over automatic X covers');
  const ignoresCustom=await run(page,{coverVideo:true,coverRules:userCover});assert.match(JSON.stringify(ignoresCustom.selected),/first\.mp4/);pass('Re-enabling video ignores supplemental covers and restores the original video album');
  const next=await run(page,{coverVideo:true,titleVideo:false},'second');assert.match(JSON.stringify(next.selected),/second\.mp4/);assert.equal(next.album[0],2);pass('Second video selects its own index even with title video disabled');
  const overlay=await run(page,{coverVideo:false},'overlay');assert.match(JSON.stringify(overlay.selected),/two.*name=orig/);assert.equal(overlay.album[0],2);pass('Player overlay selects its own poster without a containing anchor');
  const single=await run(page,{},'first',true);assert.match(JSON.stringify(single.selected),/first\.mp4/);pass('Single video still resolves to video');
  await page.evaluate(()=>{document.querySelector('#second').closest('.tile').remove();document.querySelector('#photo').closest('.tile').remove()});
  const singleCover=await run(page,{coverVideo:false},'first',true);assert.match(JSON.stringify(singleCover.selected),/one.*name=orig/);assert.equal(singleCover.album,null);pass('Single video off returns a standalone high-resolution poster');
  const title=await run(page,{coverVideo:false},'title');assert.match(JSON.stringify(title.selected),/first\.mp4/);pass('Cover video off keeps title video and its album enabled');
  const noTitle=await run(page,{coverVideo:true,titleVideo:false},'title');assert.equal(noTitle.request,null);assert.equal(noTitle.result,false);pass('Title toggle remains independent');
  assert.deepEqual(errors,[]);pass('X.COM regression workflow has no page errors');
  await page.close();
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
