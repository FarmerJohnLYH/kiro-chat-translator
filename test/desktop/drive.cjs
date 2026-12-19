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
 for(const side of ['right','left']){
  const f=await wait(async()=>{for(const f of frames())if(await f.locator('body#'+side+' button[title*="简体中文"]').count().catch(()=>0))return f;});
  const buttons=f.locator('button');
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
  console.log('real webview click ok: '+side);fs.writeFileSync('/tmp/ok-'+side,'ok');
 }
 await wait(()=>fs.readFileSync('/tmp/report','utf8').includes('finished'));
 process.exit(0);
})().catch(e=>{console.error(e);process.exit(1)});
