const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
module.exports = async ({ctx,sw,root,pass}) => {
 const page=await ctx.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const svg='<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#4b8"/></svg>';
 await page.route('**/*',route=>route.fulfill(route.request().resourceType()==='document'?{contentType:'text/html',body:'<!doctype html><body></body>'}:{contentType:'image/svg+xml',body:svg}));
 await page.goto('https://fixture.test/');
 await page.setContent(`<style>body{padding:20px} a{display:inline-block;margin:10px;position:relative;vertical-align:top} img,.cover,.bg{width:160px;height:100px;display:block}.overlay{position:absolute;inset:0 0 40px 0;display:block;background:transparent}.title{display:block;height:40px}.bg{background-image:url('https://media.test/thumb.jpg@160w')}</style>
 <a id="card" href="https://video.test/watch/1"><img id="thumb" src="https://media.test/thumb.jpg@160w"><span id="overlay" class="overlay">12:00</span><span id="title" class="title">视频标题文字</span></a>
 <a id="text" href="https://video.test/watch/1">单独的标题</a>
 <a id="background" href="https://video.test/watch/1" class="bg"><span id="bgtext">时长</span></a>
 <a href="https://other.test/watch/1"><img id="other" src="https://media.test/thumb.jpg@160w"></a>`);
 await page.evaluate(()=>{window.chrome={runtime:{sendMessage:async msg=>{(window.__messages||=[]).push(msg);},onMessage:{addListener(){},removeListener(){}}}};});
 await page.addScriptTag({content:fs.readFileSync(path.join(root,'common/app.js'),'utf8')});
 await page.addScriptTag({content:fs.readFileSync(path.join(root,'common/hover-rules.js'),'utf8')});
 let content=fs.readFileSync(path.join(root,'content/content.js'),'utf8');
 content=content.replace('})(window, document);','window.__testPVI = PVI; })(window, document);');
 await page.addScriptTag({content});
 await page.evaluate(prefs=>{
  cfg=prefs;window.__testPVI.HLP=document.createElement('a');
  window.__testPVI.attrObserver=null;
  cfg.hz.delay=0;
  window.removeEventListener('mousemove',window.__testPVI.onInitMouseMove,true);
 },JSON.parse(fs.readFileSync(path.join(root,'data/defaults.json'))));
 const extra={img:'^media\\.test/thumb\\.jpg@.+$',to:'https://media.test/full.jpg'};
 const base={link:'^video\\.test/watch/.+',to:'https://media.test/movie.mp4'};
 async function rules(sieve) {
  const compiled=await sw.evaluate(async sieve=>{await updatePrefs({sieve});return cachedPrefs.sieve;},sieve);
  await page.evaluate(compiled=>{
   const p=window.__testPVI;p.resetAllNodes();cfg.sieve=compiled;p.convertSieveRegexes();
  },compiled);
 }
 async function hover(id,dx=20,dy=30) {
  return page.evaluate(({id,dx,dy})=>{
   const el=document.getElementById(id), r=el.getBoundingClientRect(), p=window.__testPVI;
   p.resetNode(el);p.TRG=el;
   const result=p.find(el,r.x+dx,r.y+dy);
   return {result,context:el.IMGS_hoverContext,resolved:el.IMGS_c_resolved};
  },{id,dx,dy});
 }
 for(const titleVideo of [true,false]) for(const coverVideo of [true,false]) {
  await rules({VIDEO:{...base,titleVideo,coverVideo,coverRules:extra}});
  const t=await hover('title',20,15), c=await hover('thumb');
  assert.equal(t.context.cover,false);assert.equal(c.context.cover,true);
  assert.equal(t.result,titleVideo?'https://media.test/movie.mp4':false);
  assert.ok(JSON.stringify(c.result).includes(coverVideo?'movie.mp4':'full.jpg'),JSON.stringify(c));
 }
 pass('Real content find/replace engine: all four title/cover switch combinations');
 await rules({VIDEO:{...base,titleVideo:false,coverVideo:false,coverRules:extra}});
 for(const id of ['overlay','background','bgtext']) {
  const res=await hover(id,10,10);
  assert.equal(res.context.cover,true,id);
  assert.ok(JSON.stringify(res.result).includes('full.jpg'),id+' '+JSON.stringify(res));
 }
 pass('Cover detection and supplementary rule execution on overlays and CSS backgrounds');
 const crossing=await page.evaluate(async()=>{
  const p=window.__testPVI, el=document.getElementById('card'), r=el.getBoundingClientRect();
  el.IMGS_hoverContext=HoverRules.context(el,r.x+20,r.y+120,window);
  el.IMGS_c=true;p.resolving.push(el);const pendingId=p.resolving.length-1;
  const oldOver=p.m_over;let requested=false;
  p.m_over=e=>{requested=e.target===el;};
  p.onHoverAreaMove({target:el,clientX:r.x+20,clientY:r.y+30});
  p.m_over=oldOver;
  const invalidated=p.resolving[pendingId]===false;
  await p.onMessage({cmd:'resolved',id:pendingId});
  return {requested,invalidated,cache:el.IMGS_c,cleared:p.resolving[pendingId]===undefined};
 });
 assert.equal(crossing.requested,true);assert.equal(crossing.invalidated,true);assert.equal(crossing.cache,undefined);assert.equal(crossing.cleared,true);
 pass('Crossing title and cover on one overlay link resets cache and ignores stale video responses');
 const other=await hover('other');assert.ok(!JSON.stringify(other.result).includes('full.jpg'));pass('Supplementary rule does not leak to unrelated website links');
 await rules({VIDEO:{...base,coverVideo:false}});
 const empty=await hover('thumb');assert.ok(!JSON.stringify(empty.result).includes('movie.mp4'));pass('Empty cover editor blocks this video rule and keeps normal image fallback');
 await rules({VIDEO:{...base,coverVideo:false,coverRules:extra,off:1}});
 assert.ok(!JSON.stringify((await hover('thumb')).result).includes('full.jpg'));pass('Disabled parent rule also disables its supplemental rules');
 await rules({VIDEO:{...base}});
 assert.ok(JSON.stringify((await hover('thumb')).result).includes('movie.mp4'));pass('Unmodified legacy rules retain original behavior');
 await rules({VIDEO:{...base,coverVideo:false,coverRules:{link:base.link,to:'https://media.test/page-cover.jpg'}}});
 assert.ok(JSON.stringify((await hover('thumb')).result).includes('page-cover.jpg'));pass('Supplementary Link rule can resolve cover using video-page URL');
 await rules({VIDEO:{...base,coverVideo:false,coverRules:{link:base.link,res:':\nreturn "https://media.test/res-cover.jpg";'}}});
 const pending=await hover('thumb');assert.equal(pending.result,null);assert.equal(pending.resolved.params.rule.id,0);
 assert.equal(await sw.evaluate(()=>cachedSieveRes[0]),'return "https://media.test/res-cover.jpg";');pass('Supplementary Res code uses correct background resolver index');
 assert.deepEqual(errors,[]);pass('Content routing tests have no JavaScript errors');
 await page.close();
};
