const {chromium}=require('/tmp/drive/node_modules/playwright-core'),fs=require('fs'),assert=require('assert');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(fn){
 for(let i=0;i<240;i++){
   const result=await fn();if(result)return result;
   await delay(500);
 }
 throw Error('timed out');
}
(async()=>{
 const browser=await wait(()=>chromium.connectOverCDP('http://127.0.0.1:9222',{timeout:3000}).catch(()=>null));
 const frames=()=>browser.contexts().flatMap(c=>c.pages()).flatMap(p=>p.frames());
 for(const app of ['kiro','claude','codex'])for(const side of ['right','left']){
  const f=await wait(async()=>{for(const f of frames())if(await f.locator('body#'+(app==='kiro'?'':app+'-')+side+' button[title*="简体中文"]').count().catch(()=>0))return f;});
  const buttons=f.locator('button[aria-label="翻译此回复"]');
  const first=buttons.first(), second=buttons.nth(1);
  const left=await first.evaluate(el=>el.getBoundingClientRect().x<innerWidth/2);
  assert.equal(left,side==='left');
  await first.click();
  const box=f.locator('article').first().locator('.kt-inline-result');
  await box.locator('.katex').waitFor();
  assert.match(await box.innerText(),/麦克风/);
  assert.equal(await f.locator('.kt-inline-result').count(),1);
  await first.click();await box.waitFor({state:'hidden'});
  await second.click();
  await f.locator('article').nth(1).locator('.kt-inline-result code').waitFor();
  assert.equal(await f.locator('article').nth(1).locator('code').innerText(),'other()');
  if(app==='kiro')assert.equal(await f.locator('.kiro-copy-message-trigger').count(),2);
  await f.evaluate(()=>window.draw(['The new session contains a different message.']));
  await f.locator('article').nth(1).waitFor({state:'detached'});
  assert.equal(await f.locator('.kt-inline-result').count(),0);
  await first.click();
  await f.locator('.kt-inline-result').filter({hasText:'新会话'}).waitFor();
  console.log(app+' component, reused row and new reply passed: '+side);
  console.log('real webview click ok: '+side);fs.writeFileSync('/tmp/ok-'+app+side,'ok');
 }
 await wait(()=>fs.readFileSync('/tmp/report','utf8').includes('finished'));
 process.exit(0);
})().catch(e=>{console.error(e);process.exit(1)});
