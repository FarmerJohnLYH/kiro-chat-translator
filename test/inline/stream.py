from playwright.sync_api import sync_playwright
import json,os,subprocess,time,select
from pathlib import Path
proc=subprocess.Popen(['node','test/inline/stream.cjs'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,bufsize=0)
def send(event):
    proc.stdin.write((json.dumps(event)+"\n").encode())
    proc.stdin.flush()
def deliver(page):
    assert select.select([proc.stdout],[],[],65)[0],'stream timeout'
    e=json.loads(proc.stdout.readline())
    print(e["type"],flush=True)
    page.evaluate('e=>window.dispatchEvent(new MessageEvent("message",{data:e}))',e)
    return e
try:
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox'],headless=True)
  for index,app in enumerate(['kiro','codex','claude']):
   page=b.new_page(viewport={'width':380,'height':420})
   page.route('**/*',lambda route:route.abort())
   page.set_content('<main><div class="kiro-turn-usage-summary"><div><span id="anchor"></span></div></div></main>')
   page.add_script_tag(content=(Path(os.getenv('KT_EXTENSION_ROOT','.'))/'inline/button.js').read_text())
   page.expose_function('sendTest',send)
   page.evaluate("""([app,i])=>{
    if(!crypto.randomUUID)crypto.randomUUID=()=>Math.random().toString(36).slice(2);
    window.text=['Please restart the application and check whether the problem has been resolved.','The server cannot start because another process is already using the port.','The function returns the number of frames processed during the last second.'][i]+[' The remaining code is unchanged.',' Please choose a different port and try again.',' The total is reset before each run.'][i]+' $x^2$ `return 42`';
    messageTranslationButton({postMessage:window.sendTest})(document.querySelector('#anchor'),()=>window.text,app);
   }""",[app,index])
   page.wait_for_timeout(60)
   assert deliver(page)['type']=='kiroTranslate.result'
   btn=page.locator('button').first
   btn.click()
   page.wait_for_timeout(25)
   start=time.monotonic()
   parts=[]
   while True:
    e=deliver(page)
    if e['type']=='kiroTranslate.result':
     assert not e.get('error'),e
     break
    node=page.locator('[data-kt-part]').first
    parts.append((round((time.monotonic()-start)*1000),node.text_content()))
   assert len(set(x[1] for x in parts))>=2,parts
   assert page.locator('math').count()==1
   assert page.locator('code').text_content()=='return 42'
   print(app,parts[0],parts[-1],len(parts),flush=True)
   if index==2:
    page.evaluate('window.text="Please explain why the audio recording is not working on this computer. "+Array.from({length:10},(_,i)=>"Next, check the recording from device number "+i+". ").join("")')
    btn.click()
    page.wait_for_timeout(50)
    assert deliver(page)['type']=='kiroTranslate.delta'
    btn.click()
    assert page.locator('.kt-inline-result').count()==0
   page.close()
  b.close()
finally:
 proc.stdin.close()
 proc.wait(timeout=10)
