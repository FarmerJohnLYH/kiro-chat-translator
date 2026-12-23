"""Offline browser checks for the prefetch protocol. No IDE or model required."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

setup = """([app,enabled])=>{
  if(!crypto.randomUUID)crypto.randomUUID=()=>Math.random().toString(36).slice(2);
  window.long='The application now checks the microphone and reports a useful error when no input device is connected. '.repeat(4);
  window.events=[];
  window.send=(id,payload)=>window.dispatchEvent(new MessageEvent('message',{data:{id,...payload}}));
  window.finish=(id,data)=>send(id,{type:'kiroTranslate.result',data});
  window.delta=(id,delta)=>send(id,{type:'kiroTranslate.delta',delta});
  const mount=messageTranslationButton({postMessage:e=>{
    if(e.type==='kiroTranslate.inline'&&e.text===undefined){
      return setTimeout(()=>finish(e.id,{language:'简体中文',position:'left',pretranslate:enabled}),0);
    }
    events.push(e);
  }});
  window.setReply=(id,text)=>{
    let node=document.getElementById(id);
    if(!node){
      const article=document.createElement('article');
      article.innerHTML='<div class="kiro-turn-usage-summary"><div><span></span></div></div>';
      node=article.querySelector('span');
      node.id=id;
      document.body.append(article);
    }
    mount(node,()=>text,app);
  };
  setReply('old',long+'older');
  setReply('current',long);
}"""

def open_view(browser, app, enabled=True):
    page=browser.new_page(viewport={'width':380,'height':420})
    page.route('**/*',lambda route:route.abort())
    page.set_content('<main></main>')
    page.add_script_tag(content=(Path(os.getenv('KT_EXTENSION_ROOT','.'))/'inline/button.js').read_text())
    page.evaluate(setup,[app,enabled])
    return page

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox'])
    for app in ('kiro','codex','claude'):
        p=open_view(browser,app)
        p.wait_for_function('events.length===1',timeout=3000)
        assert p.evaluate("events[0].type==='kiroTranslate.prefetch'&&events[0].text===long")
        assert p.locator('.kt-inline-result').count()==0
        p.evaluate("setReply('old',long+'changed');setReply('current',long)")
        p.wait_for_timeout(460)
        assert p.evaluate('events.length')==1
        btn=p.locator('button').last
        btn.click()
        assert p.evaluate("events[1].type==='kiroTranslate.inline'&&events[1].text===long")
        p.evaluate("""delta(events[1].id,{html:'<span data-kt-part="0">已缓存</span>'})""")
        box=p.locator('.kt-inline-result')
        assert box.inner_text()=='已缓存'
        p.evaluate("delta(events[1].id,{index:0,value:'已缓存，继续翻译'})")
        assert box.inner_text()=='已缓存，继续翻译'
        p.evaluate("finish(events[0].id,{prefetched:true});finish(events[1].id,{html:'<p>完成</p>'})")
        assert box.inner_text()=='完成'
        p.evaluate("setReply('current',long+'edited')")
        assert box.count()==0
        p.wait_for_function('events.length===3',timeout=3000)
        p.evaluate("setReply('current',long+'edited again')")
        p.wait_for_function('events.length===5',timeout=3000)
        assert p.evaluate("events[3].type==='kiroTranslate.cancel'&&events[3].id===events[2].id&&events[4].text===long+'edited again'")
        p.evaluate("document.querySelector('article:last-child').remove()")
        p.wait_for_function("events[5]?.type==='kiroTranslate.cancel'",timeout=3000)
        assert p.evaluate("events[5].id===events[4].id")
        p.close()
        print(app,'latest only, replay, streaming, recycled source, cancellation OK',flush=True)
    p=open_view(browser,'kiro',False)
    p.wait_for_timeout(600)
    assert p.evaluate('events.length')==0
    p.close()
    p=open_view(browser,'codex')
    for text in ["'Short reply.'","'这是一段中文。'.repeat(100)","long.repeat(100)","'~~~js\\n'+long+'\\n~~~'"]:
        p.evaluate("setReply('current',"+text+")")
        p.wait_for_timeout(480)
        assert p.evaluate('events.length')==0,text
    p.evaluate("setReply('current',long)")
    btn=p.locator('button').last
    btn.click()
    assert p.evaluate("events[0].type==='kiroTranslate.inline'")
    btn.click()
    p.wait_for_timeout(500)
    assert p.evaluate("events.length===2&&events[1].type==='kiroTranslate.cancel'")
    p.close()
    print('opt-out, ineligible input, click before idle and stop OK',flush=True)
    p=open_view(browser,'claude')
    p.evaluate("Object.defineProperty(document,'hidden',{configurable:true,value:true}); document.dispatchEvent(new Event('visibilitychange'))")
    p.wait_for_timeout(550)
    assert p.evaluate('events.length')==0
    p.evaluate("delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))")
    p.wait_for_function("events[0]?.type==='kiroTranslate.prefetch'",timeout=3000)
    p.evaluate("document.getElementById('current').remove()")
    p.wait_for_function("events[1]?.type==='kiroTranslate.cancel'",timeout=3000)
    assert p.evaluate("events[1].id===events[0].id")
    p.close()
    print('hidden document and detached button with live footer OK',flush=True)
    for app in ('kiro','codex','claude'):
        p=open_view(browser,app,False)
        btn=p.locator('button').last
        p.evaluate("()=>{document.getElementById('current').ktRead=()=>{throw Error('getter failed')}}")
        btn.click()
        assert '无法读取' in p.locator('.kt-inline-result').inner_text()
        btn.click()
        failures=[{'type':'kiroTranslate.readState','failed':True}] if app=='kiro' else []
        assert p.evaluate("events") == failures
        p.evaluate("setReply('current','')")
        btn.click()
        assert p.evaluate("events") == failures
        p.evaluate("setReply('current','Valid reply')")
        btn.click()
        if app=='kiro':
            failures.append({'type':'kiroTranslate.readState','failed':False})
        assert p.evaluate("events.slice(0,-1)") == failures
        assert p.evaluate("events.at(-1).type==='kiroTranslate.inline'")
        p.evaluate("send(events.at(-1).id,{type:'kiroTranslate.result',error:'Model not found'})")
        assert p.evaluate("events.length")==len(failures)+1
        p.close()
    print('Only a failing Kiro message getter reports a fault, and a valid read clears it',flush=True)
    browser.close()
