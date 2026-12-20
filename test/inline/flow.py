"""Check cached gaps and temporary clipping inside a measured Codex turn."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

button = (Path(os.getenv('KT_EXTENSION_ROOT', '.')) / 'inline/button.js').read_text()
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'],
                                 ignore_default_args=['--hide-scrollbars'])
    page = browser.new_page(viewport={'width': 310, 'height': 420})
    page.set_content("""
      <style>main{height:380px;overflow:auto}
      [data-virtualized-turn]{height:52px;overflow:clip;contain:size}
      [data-turn-key]{display:flex;flex-direction:column}</style>
      <main><div data-virtualized-turn><div data-turn-key><div>Original</div>
      <div id="actions"><span id="anchor"></span></div></div></div>
      <div id="next">Next message</div></main>""")
    page.add_script_tag(content=button)
    page.evaluate("""()=>{
      if(!crypto.randomUUID)crypto.randomUUID=()=>Math.random().toString(36).slice(2);
      const mount=messageTranslationButton({postMessage:e=>{
        if(!e.text)postMessage({type:'kiroTranslate.result',id:e.id,data:{position:'right',language:'中文'}},'*');
        else window.job=e;
      }});
      mount(document.querySelector('#anchor'),()=> 'Original','codex');
      window.emit=delta=>dispatchEvent(new MessageEvent('message',{data:{id:job.id,type:'kiroTranslate.delta',delta}}));
    }""")
    page.locator('button').click()
    page.evaluate("""()=>emit({html:'<h2><span data-kt-part="0">标题</span></h2>'+
         '<ul><li><strong><span data-kt-part="1"></span></strong></li>'+
         '<li><span data-kt-part="2"></span></li></ul>'+
         '<pre>code block</pre><p><span data-kt-part="3">已缓存末段</span></p>'})""")
    result = page.locator('[data-turn-key] .kt-inline-result')
    assert result.inner_text() == '标题'
    page.evaluate("emit({index:2,value:'第二项'})")
    assert result.inner_text() == '标题'
    page.evaluate("emit({index:1,value:'第一项'.repeat(125)})")
    page.wait_for_timeout(100)
    assert result.count() == 1
    text = result.inner_text()
    assert text.index('第一项') < text.index('第二项') < text.index('code block') < text.index('已缓存末段')
    page.evaluate("""()=>{
      const row=document.querySelector('[data-turn-key]');
      // The host measures again when the main scrollbar changes line wrapping.
      window.measure=new ResizeObserver(()=>row.parentElement.style.height=row.offsetHeight+'px');
      measure.observe(row);
    }""")
    page.wait_for_function("""()=>{
      const row=document.querySelector('[data-turn-key]');
      return row.offsetHeight===row.parentElement.offsetHeight && row.offsetHeight>400;
    }""")
    assert result.evaluate("""el=>el.clientHeight>400 && el.scrollHeight<=el.clientHeight+1 &&
       el.getBoundingClientRect().bottom<=document.querySelector('#next').getBoundingClientRect().top""")
    page.locator('button').click()
    assert result.count() == 0
    browser.close()
    print('Ordered stream, cached suffix, virtualized row and cancellation OK')
