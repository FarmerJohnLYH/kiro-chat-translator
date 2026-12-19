"""Measure click -> DOM via real local extension, bridge, WASM and Chromium.
Run with KT_EXTENSION_ROOT, CHROMIUM and KT_SAMPLES (JSON array of long plain
Markdown replies) set. Optional KT_DENY_NET points to the seccomp test runner.
"""
import asyncio,json,os,re,sys
from pathlib import Path
from playwright.async_api import async_playwright

async def measure(browser,app,relay,delay,warm,text):
 env={**os.environ}
 if relay:env['KT_RELAY']='1'
 if warm:env['KT_WARM']='1'
 cmd=['node','test/inline/stream.cjs']
 if os.getenv('KT_DENY_NET'):cmd=[sys.executable,os.getenv('KT_DENY_NET'),*cmd]
 proc=await asyncio.create_subprocess_exec(*cmd,env=env,stdin=asyncio.subprocess.PIPE,stdout=asyncio.subprocess.PIPE,limit=16*1024**2)
 page=await browser.new_page(viewport={'width':380,'height':420})
 await page.route('**/*',lambda route:route.abort())
 async def receive():
  while raw:=await proc.stdout.readline():
   if raw.startswith(b'{'):
    await page.evaluate('data=>window.dispatchEvent(new MessageEvent("message",{data}))',json.loads(raw))
 async def send(data):
  proc.stdin.write((json.dumps(data)+'\n').encode())
  await proc.stdin.drain()
 task=asyncio.create_task(receive())
 try:
  await page.expose_function('sendEvent',send)
  await page.set_content('<main><div class="kiro-turn-usage-summary"><div><span id="anchor"></span></div></div></main>')
  await page.add_script_tag(content=(Path(os.environ['KT_EXTENSION_ROOT'])/'inline/button.js').read_text())
  await page.evaluate("""([app,txt])=>{
   if(!crypto.randomUUID)crypto.randomUUID=()=>Math.random().toString(36).slice(2);
   const now=()=>performance.now();
   window.metrics={events:[],requests:[],start:now()};
   const m=window.metrics;
   const b=messageTranslationButton({postMessage(e){
     m.requests.push([Math.round(now()-m.start),e.type,e.id,e.text?.length]);
     sendEvent(e);
   }});
   window.addEventListener('message',ev=>{
     const e=ev.data;
     if(e.error)m.error=e.error;
     if(e.data?.relay)m.ready=true;
     if(e.data?.prefetched)m.complete=true;
   });
   b(document.querySelector('#anchor'),()=>txt,app);
   const button=document.querySelector('button');
   button.addEventListener('click',()=>{m.click=now()},true);
   new MutationObserver(()=>{
    const box=document.querySelector('.kt-inline-result');
    if(!box || !box.getClientRects().length)return;
    if(!m.click){m.leak=true;return;}
    const value=box.textContent.replace(/\\s/g,'');
    if(!value || value.includes('正在离线翻译'))return;
    const done=!button.hasAttribute('aria-busy');
    if(m.events.at(-1)?.[1]!==value||done)m.events.push([Math.round(now()-m.click),value,done]);
    if(done)m.done=true;
   }).observe(document.body,{subtree:true,childList:true,attributes:true,characterData:true});
  }""",[app,text])
  await page.wait_for_function("metrics.ready")
  if delay<0: await page.wait_for_function("metrics.complete",timeout=60000)
  elif delay: await page.wait_for_timeout(delay)
  assert await page.locator('.kt-inline-result').count()==0
  await page.locator('button').click()
  await page.wait_for_function("metrics.done || metrics.error",timeout=120000)
  m=await page.evaluate("metrics")
  assert not m.get('leak') and not m.get('error'),m.get('error')
  events=m.pop('events')
  assert events and events[-1][2] and len(re.findall('[一-鿿]',events[-1][1]))>100
  if delay: assert len([r for r in m['requests'] if r[1]=='kiroTranslate.prefetch'])==1
  if delay<0: assert len(events)==1
  final=events[-1][1]
  def prefix(part):
   return next((i for i,(a,b) in enumerate(zip(part,final)) if a!=b),min(len(part),len(final)))
  points=[];stable=len(final)
  for ms,value,_ in reversed(events):
   stable=min(stable,prefix(value));points.append([ms,stable])
  points.reverse()
  def underrun(rate):
   have=wait=0
   for ms,chars in points:
    if chars>have:wait=max(wait,ms-points[0][0]-1000*have/rate)
    have=chars
   return round(wait)
  record=dict(app=app,relay=relay,warm=warm,delay=delay,click=round(m['click']-m['start']),words=len(text.split()),first=points[0][0],chars=points[0][1],full=points[-1][0],length=len(final),updates=len(points),stall={r:underrun(r) for r in [6,10,15]},points=points)
  print(json.dumps(record),flush=True)
  return final
 finally:
  task.cancel()
  proc.stdin.close()
  await asyncio.wait_for(proc.wait(),10)
  await page.close()

async def main():
 text=json.loads(Path(os.environ['KT_SAMPLES']).read_text())[-1]
 async with async_playwright() as pw:
  b=await pw.chromium.launch(executable_path=os.environ['CHROMIUM'],headless=True,args=['--no-sandbox'])
  results=[]
  for case in [('kiro',False,0,False),('codex',False,3000,True),('claude',True,-1,True),('kiro',True,2000,True)]:
   results.append(await measure(b,*case,text))
  assert len(set(results))==1, 'cache and foreground differ'
  await b.close()
asyncio.run(main())
