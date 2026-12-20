"""Exercise the installed Kiro React session view, with simulated RPC and translation.

KT_KIRO_AGENT=/path/to/kiro.kiro-agent CHROMIUM=/path/to/chromium python test/inline/kiro-view.py
The local installation is read only. No Kiro code, assets or user data are copied into this test.
"""
import json
import os
import subprocess
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

repo = Path(__file__).resolve().parents[2]
agent = Path(os.environ['KT_KIRO_AGENT']).resolve()
web = agent / 'packages/kiro-ui-agent-chat/dist'
# Apply the production adapter in memory and serve the edited module only to this page.
plan = r"""
const {plan}=require('./src/integration.js'), path=require('node:path');
plan(process.argv[1], 'kiro.kiroagent', process.cwd()).then(changes=>{
  const {file,next}=changes.find(c=>path.basename(path.dirname(c.file))==='assets');
  process.stdout.write(JSON.stringify([path.basename(file),next]));
});
"""
filename, adapted = json.loads(subprocess.check_output(['node', '-e', plan, agent], cwd=repo))

shell = """<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css">
<style>:root{--vscode-font-family:Arial,sans-serif;--vscode-font-size:13px}</style>
<div id="root"></div><script>
window.initialSession = {id:'test'};
window.variables = {};
window.turn = (number,reply) => {
  const updates = [
    {sessionUpdate:'user_message_chunk',content:{type:'text',text:'prompt '+number}},
    {sessionUpdate:'agent_message_chunk',content:{type:'text',text:reply}},
    {sessionUpdate:'session_info_update',_meta:{kiro:{kind:'turn_completion',
      promptTurnSummaries:[{unit:'credit',unitPlural:'credits',usage:0.05}],
      requestIds:[String(number)],elapsedTime:4000,status:'success'}}}
  ];
  for(const update of updates) postMessage({type:'event',sessionId:'test',key:'onSessionUpdate',
      value:[{sessionId:'test',update}]},'*');
};
window.vscode = {getState(){return {}},setState(){},postMessage({type,id,key,text}){
  if(type==='sessionSwitchComplete')window.ready=true;
  if(type==='request' && key==='loadSession')
    turn(1,'First reply. '+('Hello! Hola! 你好! Bonjour! こんにちは! 안녕하세요! مرحبا! नमस्ते! '.repeat(16)));
  if(type==='request' && ['loadSession','getTranscriptionResume'].includes(key))
    postMessage({type:'response',id,value:key==='loadSession'?{}:null},'*');
  if(type==='kiroTranslate.inline') {
    if(text===undefined)
      postMessage({type:'kiroTranslate.result',id,data:{position:'left',language:'中文'}},'*');
    else window.pending={id,text};
  }
}};
window.emit = (delta,final=false) => {
  const {id}=window.pending;
  if(final)postMessage({type:'kiroTranslate.result',id,data:delta},'*');
  else postMessage({type:'kiroTranslate.delta',id,delta},'*');
};
</script><script type="module" src="/session-view/main.js"></script>"""


def serve(route):
    url = urlsplit(route.request.url)
    if url.netloc == 'kiro-view.test':
        if url.path == '/':
            return route.fulfill(body=shell, content_type='text/html')
        if url.path == '/assets/' + filename:
            return route.fulfill(body=adapted, content_type='text/javascript')
        local = (web / url.path.lstrip('/')).resolve()
        if local.is_relative_to(web) and local.is_file():
            return route.fulfill(path=local)
    route.abort()


def measure(page, check_start=True):
    page.evaluate('() => new Promise(resolve => requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
    stats = page.evaluate("""()=>{
      const chat=document.querySelector('.session-view-content'), box=document.querySelector('.kt-inline-result');
      const view=chat.getBoundingClientRect(), first=box.querySelector('p').getBoundingClientRect();
      const scrolling=[box,...box.querySelectorAll('*')].some(e=>
         e.scrollHeight>e.clientHeight+1 && ['auto','scroll','hidden','clip'].includes(getComputedStyle(e).overflowY));
      return {height:box.clientHeight,content:box.scrollHeight,scrolling,
        start:first.top>=view.top-1 && first.top+18<=view.bottom,
        main:chat.scrollHeight>chat.clientHeight,top:chat.scrollTop};
    }""")
    assert stats['height'] > 0 and stats['height'] >= stats['content'] - 1 and not stats['scrolling'], stats
    if check_start:
        assert stats['start'], stats
    return stats


def run(browser):
    page = browser.new_page(viewport={'width': 549, 'height': 490})
    page.set_default_timeout(6000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('**/*', serve)
    page.goto('https://kiro-view.test/')
    page.wait_for_function('window.ready')
    buttons = page.locator('button[aria-label="翻译此回复"]')
    buttons.first.click()
    page.wait_for_function('window.pending?.text.startsWith("First reply")')
    box = page.locator('.kt-inline-result').first
    page.evaluate("""() => emit({html:'<p><span data-kt-part="0">第一段</span></p>'})""")
    box.get_by_text('第一段').wait_for()
    initial = measure(page)
    for count in [18, 80]:
        page.evaluate("n=>emit({index:0,value:'第一段'+('你好，欢迎测试。'.repeat(n))})", count)
        page.wait_for_function("n=>document.querySelector('[data-kt-part]').textContent.length===3+n*8", arg=count)
        grown = measure(page)
        assert grown['height'] > initial['height'], grown
        initial = grown
    # Reading older text during a stream must win over the automatic first-screen position.
    page.mouse.move(135, 230)
    page.mouse.wheel(0, -120)
    page.wait_for_function("top=>document.querySelector('.session-view-content').scrollTop<top", arg=grown['top'])
    chosen = measure(page, False)['top']
    page.evaluate("""() => emit({html:'<p>第一段</p>'+('<p>一整行译文</p>'.repeat(80))+'<p>最后一行</p>'},true)""")
    box.get_by_text('最后一行').wait_for()
    complete = measure(page, False)
    assert abs(complete['top'] - chosen) <= 1, complete
    assert complete['height'] > 1200 and complete['main'], complete

    # A wheel gesture inside the translation must scroll the chat itself.
    page.mouse.move(135, 305)
    page.mouse.wheel(0, 5000)
    page.wait_for_function("""()=>{const chat=document.querySelector('.session-view-content');
        const tail=document.querySelector('.kt-inline-result p:last-child').getBoundingClientRect();
        return tail.bottom<=chat.getBoundingClientRect().bottom+1 && tail.top>=chat.getBoundingClientRect().top}""")
    assert measure(page, False)['top'] > complete['top']

    page.evaluate("() => turn(2, 'Second reply.')")
    buttons.nth(1).wait_for()
    buttons.nth(1).click()
    page.wait_for_function('window.pending.text==="Second reply."')
    page.evaluate("""() => emit({html:'<p>第二条译文</p>'},true)""")
    page.get_by_text('第二条译文').wait_for()
    assert page.evaluate(r"""()=>{
      const chat=document.querySelector('.session-view-content').innerText;
      return /First reply[\s\S]*最后一行[\s\S]*prompt 2[\s\S]*Second reply[\s\S]*第二条译文/.test(chat)
    }""")
    buttons.first.click()
    box.wait_for(state='hidden')
    assert page.get_by_text('第二条译文').is_visible()
    buttons.first.click()
    box.wait_for(state='visible')
    reopened = measure(page)
    assert reopened['height'] == complete['height'], reopened
    for width in [275, 785]:
        page.set_viewport_size({'width': width, 'height': 460})
        measure(page, False)
    assert not errors, errors
    print('Kiro session-view', filename, 'stream', grown, 'complete', complete, 'reopened', reopened)
    page.close()


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'],
                                 ignore_default_args=['--hide-scrollbars'])
    run(browser)
    browser.close()
