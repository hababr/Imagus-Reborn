// Run from this directory with npm test; see README.md.
const os = require('node:os');
const browserOptions = process.env.BROWSER_EXECUTABLE ? {executablePath:process.env.BROWSER_EXECUTABLE} : {channel:'chromium'};
const {chromium} = require('playwright');
const path = require('path');
const fs = require('fs');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname,'../../src');
const moduleContext = {module:{exports:{}}, console, URL};
require('node:vm').runInNewContext(fs.readFileSync(path.join(root,'common/hover-rules.js'),'utf8'),moduleContext);
const HoverRules = moduleContext.module.exports;
const coverExample = { BILIBILI高清封面: { img: '^(i\\d+\\.hdslb\\.com/bfs/[^?#@]+)(?:@[^?#]*)?(?:\\?[^#]*)?$', to: 'https://$1' } };
const checks = [];
function pass(name) { checks.push(name); console.log('PASS',name); }
assert.equal(HoverRules.parseCoverRules(JSON.stringify(coverExample)).length,1);
for(const value of ['null','[]','{','{"x":{"img":"[","to":"$1"}}','{"img":"a"}']) {
 assert.throws(()=>HoverRules.parseCoverRules(value));
}
pass('Cover JSON validation and regex validation');
const next={A:{link:'new'}};HoverRules.preserveSettings({A:{titleVideo:false,coverVideo:false,coverRules:coverExample}},next);
assert.equal(next.A.titleVideo,false);assert.deepEqual(next.A.coverRules,coverExample);pass('Rule update preserves all personal settings');
(async()=> {
 const profile = fs.mkdtempSync(path.join(os.tmpdir(),'imagus-hover-test-'));
 const ctx = await chromium.launchPersistentContext(profile, {
  ...browserOptions, headless:true, viewport:{width:1280,height:1020}, locale:'zh-CN',
  args:['--disable-extensions-except='+root,'--load-extension='+root,'--no-first-run'],
 });
 try {
  let sw=ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  const id = new URL(sw.url()).hostname;
  const page=await ctx.newPage();
  const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.log('PAGEERROR',e.message)});
  // Wait for initial bundled defaults to be loaded, without depending on remote rule updates.
  await sw.evaluate(async()=>{ for(let n=0;n<200&&!optionsOpened;n++) await new Promise(r=>setTimeout(r,25)); });
  await sw.evaluate(async rules=>{ await updatePrefs({sieve:rules,sieveRepository:'local-test'}); },JSON.parse(fs.readFileSync(path.join(root,'data/sieve.json'))));
  await page.goto('chrome-extension://'+id+'/options/options.html#sieve');
  await page.waitForSelector('#sieve_container > div');
  await page.locator('#sieve_search').fill('^BILIBILI$');
  await page.evaluate(()=>SieveUI.search());
  await page.locator('#sieve_container > div:not(.hidden) > span').click();
  await page.locator('.hover_controls').waitFor({state:'visible'});
  const title=page.locator('[data-name=titleVideo]');
  const cover=page.locator('[data-name=coverVideo]');
  assert.equal(await title.isChecked(),true);assert.equal(await cover.isChecked(),true);pass('Actual extension UI defaults both switches on');
  await cover.uncheck();
  await page.locator('.cover_details summary').click();
  await page.locator('[data-name=coverRules]').fill(JSON.stringify(coverExample,null,2));
  await page.locator('.cover_validate').click();
  assert.equal(await page.locator('.cover_feedback').innerText(),await page.evaluate(()=>chrome.i18n.getMessage('SIV_COVER_VALID').replace('{count}','1')));
  await page.locator('#save_button').click();
  await page.waitForFunction(()=>!document.querySelector('#save_button').classList.contains('alert'));
  const saved=await sw.evaluate(async()=> (await cfg.get('sieve')).sieve.BILIBILI);
  assert.equal(saved.coverVideo,false);assert.equal(saved.titleVideo,true);assert.deepEqual(saved.coverRules,coverExample);
  pass('Actual extension storage saves switches and supplementary JSON');
  const compiled=await sw.evaluate(()=>cachedPrefs.sieve.filter(r=>r._coverScope?.link?.includes('bilibili')||r.link?.includes('bilibili')));
  assert.equal(compiled.length,2);assert.ok(compiled[0]._coverScope);assert.equal(compiled[1].coverVideo,false);
  pass('Background compiles scoped image rule before original video rule');
  await page.reload();
  await page.waitForSelector('#sieve_container > div');
  await page.locator('#sieve_search').fill('^BILIBILI$');await page.evaluate(()=>SieveUI.search());
  await page.locator('#sieve_container > div:not(.hidden) > span').click();
  assert.equal(await cover.isChecked(),false);
  await page.locator('.cover_details summary').click();
  assert.deepEqual(JSON.parse(await page.locator('[data-name=coverRules]').inputValue()),coverExample);
  pass('Reload restores both switches and cover editor');
  const exportRule=await page.evaluate(()=>SieveUI.prepareRules().BILIBILI);assert.deepEqual(exportRule,saved);pass('Export round-trip retains new settings');
  await page.locator('[data-name=coverRules]').fill('{broken');
  await page.locator('#save_button').click();
  const unchanged=await sw.evaluate(async()=> (await cfg.get('sieve')).sieve.BILIBILI);assert.deepEqual(unchanged,saved);pass('Invalid JSON blocks save without corrupting existing rules');
  await page.locator('[data-name=coverRules]').fill(JSON.stringify(coverExample,null,2));
  await page.locator('.cover_validate').click();
  await page.locator('#save_button').click();
  assert.deepEqual(errors,[]);pass('Options page has no JavaScript errors');
  await require('./engine.cjs')({ctx, sw, root, pass});
  const officialX=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/x-com.json'),'utf8'))['X.COM'];
  for(const coverVideo of [false,true,false,true]){
   const check=await sw.evaluate(async({officialX,coverVideo})=>{
    const r={...officialX,coverVideo,titleVideo:true};await updatePrefs({sieve:{'X.COM':r}});
    const stored=(await cfg.get('sieve')).sieve['X.COM'];cacheSieve({'X.COM':stored});
    return {stored,count:cachedPrefs.sieve.length,originalRes:cachedSieveRes.at(-1),extra:cachedPrefs.sieve[0]._coverScope};
   },{officialX,coverVideo});
   assert.equal(check.stored.res,officialX.res);assert.equal(check.stored.to,officialX.to);
   assert.equal(check.originalRes,officialX.res.slice(2));assert.equal(check.count,coverVideo?1:2);assert.equal(!!check.extra,!coverVideo);
  }
  pass('X.COM storage and recompile preserve official scripts across repeated on/off toggles');
 } finally {await ctx.close();fs.rmSync(profile,{recursive:true,force:true,maxRetries:3,retryDelay:200});}
})().catch(e=>{console.error(e);process.exitCode=1});
