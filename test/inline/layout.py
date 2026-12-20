from playwright.sync_api import sync_playwright
from pathlib import Path
import os
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox'],ignore_default_args=['--hide-scrollbars'])
 for app in ['kiro','claude','codex']:
  for side in ['right','left']:
   for clipped in ['hidden','auto',None]:
    page=b.new_page(viewport={'width':380,'height':420})
    page.set_content('<style>main{height:380px;overflow-y:auto} .bar,.kiro-turn-usage-summary{display:flex;align-items:center;justify-content:space-between}article{'+('height:35px;overflow:'+clipped+';' if clipped else '')+'}</style><main><article><div class="kiro-turn-usage-summary"><span>Usage</span><div class="bar"><span id="anchor"></span><span>Copy</span></div></div></article><div id="end">Next message</div></main>')
    page.add_script_tag(content=(Path(os.getenv('KT_EXTENSION_ROOT','.'))/'inline/button.js').read_text())
    page.evaluate("""([app,position])=>{
      if(!crypto.randomUUID)crypto.randomUUID=()=>Math.random().toString(36).slice(2);
      const html='<p>译文第一行</p>'+('<p>段落内容，测试换行和显示。</p>'.repeat(50))+'<pre><code>'+('const demo=123;'.repeat(40))+'</code></pre><table><tr><td>'+('A'.repeat(100))+'</td></tr></table><b id="tail">最后一行</b>';
      const mount=messageTranslationButton({postMessage:({id,text})=>window.postMessage({type:'kiroTranslate.result',id,data:text?{html}:{position,language:'简体中文'}},'*')});
      mount(document.querySelector('#anchor'),()=> 'abc',app)
    }""",[app,side])
    btn=page.locator('button').first
    btn.click()
    page.wait_for_selector('#tail',state='attached',timeout=2000)
    for width in [380,250,790]:
     page.set_viewport_size({'width':width,'height':420})
     page.wait_for_timeout(80)
     metrics=page.evaluate("""()=>{let b=document.querySelector('.kt-inline-result'),t=document.querySelector('#tail'),m=document.querySelector('main');m.scrollTop=m.scrollHeight;return [b.clientHeight,b.scrollHeight,Array.from(b.querySelectorAll('*')).some(e=>e.scrollHeight>e.clientHeight+1&&['auto','scroll'].includes(getComputedStyle(e).overflowY)),t.getBoundingClientRect().bottom<=m.getBoundingClientRect().bottom,t.getBoundingClientRect().top>m.getBoundingClientRect().top,!!document.querySelector('dialog'),m.scrollWidth-m.clientWidth]}""")
     assert metrics[0]>1200 and metrics[1]<=metrics[0]+1 and metrics[2:]==[False,True,True,False,0],(app,side,clipped,metrics)
    assert page.evaluate('''()=>{const box=document.querySelector('.kt-inline-result'),next=document.querySelector('#end');
       return box.getBoundingClientRect().bottom<=next.getBoundingClientRect().top && box.scrollTop===0}''')
    btn.click()
    assert page.locator('.kt-inline-result').is_hidden()
    btn.click()
    page.wait_for_timeout(100)
    assert page.locator('.kt-inline-result').is_visible()
    print(app,side,clipped,metrics)
    page.close()
 b.close()
