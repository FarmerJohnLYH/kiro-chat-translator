'use strict';
// Use a tiny VS Code port so this test can run under Node or Kiro's own Electron.
// KT_EXTENSION_ROOT points to an isolated, installed VSIX for a distribution test.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');

async function harness(t) {
  const root = process.env.KT_EXTENSION_ROOT || path.resolve(__dirname, '..');
  const options = {sessionsRoot: await fs.mkdtemp(path.join(os.tmpdir(),'kiro-zh-')), provider:'offline',
    endpoint:'http://127.0.0.1:11434/v1', model:'llm'};
  const commands = new Map();
  const state = new Map(), secrets = new Map();
  const channel = {clear(){this.log='';}, appendLine(s){this.log += s;},show(){},dispose(){}};
  const events = [];
  const subs = [];
  const stop = {dispose(){}};
  const webview = {
    asWebviewUri: x => x, cspSource:'local:',
    onDidReceiveMessage(fn){ this.receive = fn; return stop; },
    postMessage(msg){ events.push(msg); return Promise.resolve(true); }
  };
  const view = { webview, visible:true, onDidDispose(){return stop;} };
  const fake = {
    state, secrets, channel, ConfigurationTarget:{Global:1}, ProgressLocation:{Notification:1},
    Uri:{ joinPath:path.join }, extensions:{getExtension(){return {};}},
    env:{appName:'Kiro', clipboard:{async readText(){throw Error('unexpected clipboard access');}}},
    workspace:{
      workspaceFolders:[{uri:{fsPath:'/projects/alpha'}}],
      onDidChangeConfiguration(){return stop;},
      getConfiguration(){return { async update(k,v,where){assert.equal(where,1);options[k]=v;},inspect(k){return { globalValue:options[k],workspaceValue:'https://wrong.example' };} };}
    },
    window:{
      registerWebviewViewProvider(name,provider){
        assert.equal(name,'kiroTranslate.reader');
        this.resolve = () => { provider.resolveWebviewView(view); return webview.receive({type:'ready'}); };
        return stop;
      },
      showInformationMessage(){},
      async withProgress(cfg,fn){await fn({report(){}},{onCancellationRequested(){return stop;}});},
      createOutputChannel(){return channel;},
      async showQuickPick(){throw Error('unexpected selection');},
      async showWarningMessage(){throw Error('unexpected network consent');}
    },
    commands:{
      registerCommand(id,fn){commands.set(id,fn);return stop;},
      async executeCommand(id,...args) {
        if (commands.has(id)) return commands.get(id)(...args);
        if (id === 'setContext') fake.available = args[1];
        if (id === 'kiroTranslate.reader.focus') {assert.equal(fake.available,true);fake.focused = true;}
      }
    }
  };
  const entry = require.resolve(path.join(root, process.env.KT_EXTENSION_ROOT ? 'dist/extension.js' : 'src/extension.js'));
  const actualLoad = Module._load;
  let ext;
  try {
    Module._load = function(id,...args) { return id === 'vscode' ? fake : actualLoad.call(this,id,...args); };
    delete require.cache[entry];
    ext = require(entry);
  } finally { Module._load = actualLoad; }
  ext.activate({extensionPath:root, extensionUri:root, subscriptions:subs, secrets:{get:k=>secrets.get(k),store:(k,v)=>secrets.set(k,v),delete:k=>secrets.delete(k)},
    globalState:{get:k=>state.get(k),update:(k,v)=>state.set(k,v)}});
  t.after(async () => { for (const d of subs) d.dispose(); ext.deactivate(); await fs.rm(options.sessionsRoot,{recursive:true,force:true}); });
  async function save(id, text) {
    const dir = path.join(options.sessionsRoot,'3b0ff746da6011d1',id);
    await fs.mkdir(dir,{recursive:true});
    await fs.writeFile(path.join(dir,'session.json'),JSON.stringify({id, title:id, workspacePaths:['/projects/alpha']}));
    await fs.writeFile(path.join(dir,'messages.jsonl'),JSON.stringify({
      id:'m1',timestamp:'2026-01-01T00:00:00Z',payload:{type:'assistant',operationType:'Say',content:text}
    }));
  }
  return { fake, save, options, webview, events, call:(kind,...args)=>commands.get('kiroTranslate.'+kind)(...args) };
}

test('real translation via latest → delayed Webview resolution → formula, code and table preservation',async t => {
  const {fake,save,call,webview,events}=await harness(t);
  await save('sess_1', ['## Audio', '', 'The microphone records audio at a sampling rate of 16 kHz.',
    '', '$$P = \\frac{1}{N}\\sum_{n=0}^{N-1} |x_n|^2$$', '', '~~~c', 'int n = 42;', '~~~',
    '', '| Title | Cost |','| --- | --- |','| Direct | $O(N^2)$ |'].join('\n'));
  await call('latest');
  assert.ok(fake.focused);
  await fake.window.resolve();
  assert.match(webview.html, /default-src 'none'/);
  const value=events.at(-1);
  assert.equal(value.failed,undefined);
  assert.match(value.zh,/麦克风.*16\s*kHz/);
  assert.match(value.zh,/<table>/);
  assert.equal((value.zh.match(/class="katex"/g)||[]).length,2);
  assert.match(value.zh, /int n = 42;/);
  assert.match(value.source, /The microphone/);
});

test('ambiguous latest needs a choice, exact editor id selects the right session, unrelated data untouched',async t=>{
  const {fake,save,call,events}=await harness(t);
  await save('sess_one','甲。');
  await save('sess_two','乙。');
  let picks=0;
  fake.window.showQuickPick = async items => {picks++;return items.find(x=>x.item.sessionId==='sess_two');};
  await fake.window.resolve();
  await call('latest');
  assert.equal(picks,1);
  assert.match(events.at(-1).zh,/乙/);
  await call('latest',{scheme:'kiro-session',path:'/1/sess_one'});
  assert.equal(picks,1);
  assert.match(events.at(-1).zh,/甲/);
  await call('latest',{scheme:'kiro-session',path:'/1/sess_empty'});
  assert.ok(events.at(-1).failed);
  assert.equal(events.at(-1).zh,undefined);
});

test('optional model must be accepted before any request and cannot be chosen by a repository',async t=>{
  const {fake,options,call,events}=await harness(t);
  options.provider='compatible';
  fake.env.clipboard.readText=async ()=>'Some text.';
  let shown;
  fake.window.showWarningMessage=async (text,opts)=>{shown=opts;return undefined;};
  await fake.window.resolve();
  await call('clipboard');
  assert.equal(shown.modal,true);
  assert.match(shown.detail,/127\.0\.0\.1/);
  assert.doesNotMatch(shown.detail,/wrong\.example/);
  assert.match(events.at(-1).notice,/未发送/);
  assert.match(events.at(-1).source,/Some text/);
});


test('offline self-test bypasses configured services, clipboard and project history', async t => {
  const {fake,options,events,call}=await harness(t);
  options.provider='compatible';
  options.endpoint='http://invalid.example';
  fake.env.remoteName='kiro-ssh';
  await fake.window.resolve();
  await call('check');
  const result=events.at(-1);
  assert.equal(result.engine,'离线译中');
  assert.match(result.title,/远端工作区/);
  assert.match(result.notice,/自检通过/);
  assert.match(result.zh,/信噪比/);
  assert.ok(!result.zh.includes('QXA'));
  assert.equal((result.zh.match(/class="katex"/g)||[]).length,3);
});

test('contextual translation keeps negation, exact names and formulas', async t => {
  const {fake,events,call}=await harness(t);
  fake.env.clipboard.readText=async()=>[
    'Do **not** call \x60release()\x60 before \x60sync()\x60 has completed.',
    '',
    'The **time complexity** of \x60fft()\x60 is $O(n\\log n)$, where $n$ is the number of samples.'
  ].join('\n');
  await fake.window.resolve();
  await call('clipboard');
  const out=events.at(-1);
  assert.ok(!out.failed,out.notice);
  assert.match(out.zh, /不|勿|未|禁/);
  assert.match(out.zh, /<code>release\(\)<\/code>/);
  assert.match(out.zh, /<code>sync\(\)<\/code>/);
  assert.match(out.zh, /<strong>时间复杂度<\/strong>/);
  assert.doesNotMatch(out.zh,/QX[A-Z]|拨打/);
  assert.equal((out.zh.match(/class="katex"/g)||[]).length,2);
});

test('reader model selection retranslates the exact last reply, authorizes destination and protects math',async t=>{
  const {fake,options,webview,events,call}=await harness(t);
  let reads=0, confirmations=0, observed;
  fake.env.clipboard.readText=async()=>{ reads++;return 'Compute $x^2$ with `special()`.'; };
  await fake.window.resolve();
  await call('clipboard');
  fake.window.showQuickPick=async (items,opts)=>{
    assert.match(opts.title,/重译/);
    return items.find(i=>i.id==='qwen-mt-plus');
  };
  fake.window.showInputBox=async item=>{ assert.equal(item.password,true);return 'fake-credential'; };
  fake.window.showWarningMessage=async (_,dlg)=>{
    confirmations++;
    assert.match(dlg.detail,/dashscope.aliyuncs.com/);
    return '允许发送';
  };
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    observed={url,init};
    return new Response(JSON.stringify({choices:[{message:{content:'使用 QXB 计算 QXA。'}}]}));
  });
  await webview.receive({type:'models'});
  assert.equal(reads,1);
  assert.equal(confirmations,1);
  assert.equal(options.provider,'qwen-mt-plus');
  assert.equal(fake.secrets.size,1);
  assert.equal(observed.init.headers.Authorization,'Bearer fake-credential');
  assert.doesNotMatch(observed.init.body,/special|x\^2/);
  assert.equal(events.at(-1).engine,'Qwen-MT Plus');
  assert.match(events.at(-1).zh,/使用 <code>special\(\)<\/code> 计算 .*class="katex"/);
  assert.doesNotMatch(JSON.stringify(events),/fake-credential/);
});

test('model comparison reads only fixed probes, ranks results, separates secrets and never consents for chat',async t=>{
  const {fake,call,events}=await harness(t);
  const input=[];
  fake.window.showInputBox=async()=> 'fake-credential';
  let confirms=0, rows;
  fake.window.showWarningMessage=async (_,meta)=>{
    assert.match(meta.detail,/dashscope/);
    return ++confirms===1?'开始测评':undefined;
  };
  fake.window.showQuickPick=async(items,opts)=>{
    if (opts.canPickMany) return items.filter(i=>i.id==='qwen-mt-flash'||i.id==='offline');
    rows=items.filter(i=>i.id);
  };
  t.mock.method(globalThis,'fetch',async(_,req)=>{
    input.push(JSON.parse(req.body).messages[0].content);
    return new Response(JSON.stringify({choices:[{message:{content:'完全无关的内容'}}]}));
  });
  await call('benchmark');
  await call('models');
  assert.equal(input.length,10);
  assert.match(input[0],/ADC/);
  assert.match(fake.channel.log,/Qwen-MT Flash · 0\/10/);
  assert.deepEqual(rows.slice(0,2).map(i=>i.id),['offline','qwen-mt-flash']);
  assert.match(rows[1].description,/0\/10/);
  assert.doesNotMatch(JSON.stringify([...fake.state]),/fake-credential|ADC|完全无关/);
  fake.env.clipboard.readText=async()=> 'Do not disclose this.';
  fake.window.showQuickPick=async items=>items.find(i=>i.id==='qwen-mt-flash');
  await call('models');
  await fake.window.resolve();
  await call('clipboard');
  assert.equal(input.length,10);
  assert.equal(confirms,2);
  assert.match(events.at(-1).notice,/未发送/);
});

test('cancelled comparison never requests keys, reads data or uses the network',async t=>{
  const {fake,call}=await harness(t);
  fake.window.showQuickPick=async items=>items.filter(i=>i.id==='google');
  fake.window.showWarningMessage=async()=>undefined;
  await call('benchmark');
  assert.equal(fake.state.size,0);
  assert.equal(fake.secrets.size,0);
});

for (const kind of ['codex','claude']) test(kind+' project isolation and offline Markdown translation',async t=>{
  const {fake,options,call,events}=await harness(t);
  const codex=kind==='codex';
  const key=codex?'CODEX_HOME':'CLAUDE_CONFIG_DIR';
  const old=process.env[key];
  process.env[key]=options.sessionsRoot;
  t.after(()=>{if(old===undefined) delete process.env[key]; else process.env[key]=old;});
  const dir=path.join(options.sessionsRoot,codex?'sessions/2026/12/19':'projects/-projects-alpha');
  await fs.mkdir(dir,{recursive:true});
  for (const cwd of ['/projects/alpha','/projects/other']){
    const text=cwd.endsWith('alpha')?'The microphone records audio at a sampling rate of 16 kHz. $x^2$ `sample_rate`':'Wrong project';
    const message={type:'message',role:'assistant',content:[{type:'thinking',text:'Hidden'},{type:codex?'output_text':'text',text}]};
    const rows=codex?[{type:'session_meta',payload:{cwd}},{type:'event_msg',payload:{type:'agent_message',message:text}},{type:'response_item',payload:message}]:
      [{type:'assistant',cwd,message,isSidechain:true},{type:'assistant',cwd,message}];
    await fs.writeFile(path.join(dir,'rollout-'+path.basename(cwd)+'.jsonl'),rows.map(x=>JSON.stringify(x)).join('\n')+'\n{');
  }
  await call(kind);
  await fake.window.resolve();
  const v=events.at(-1);
  assert.match(v.zh,/麦克风/);
  assert.match(v.zh,/class="katex"/);
  assert.match(v.zh,/sample_rate/);
  assert.doesNotMatch(v.source,/Hidden|Wrong project/);
});

test('inline translation without session or clipboard handles math and alternate languages',async t=>{
  const {fake,options,call}=await harness(t);
  options.buttonPosition='left';
  assert.deepEqual(await call('inline'),{position:'left',language:'简体中文'});
  const out=await call('inline','The microphone records audio. $x^2$');
  assert.match(out.html,/麦克风/);
  assert.match(out.html,/katex/);
  const mixed = await call('inline','Hola, ¿cómo estás?\n\nहिन्दी भारत की एक राजभाषा है।\n\nOlá, o português é uma língua que viajou pelo mundo.\n\n$x^2$');
  assert.match(mixed.html,/你好.*印度.*葡萄牙语.*katex/s);
  await assert.rejects(call('inline','한국어'),/多语模型/);
  options.targetLanguage='en';
  await assert.rejects(call('inline','麦克风'),/译为简体中文/);
  options.provider='qwen-mt-plus';
  fake.window.showInputBox=async()=> 'test';
  fake.window.showWarningMessage=async()=> '允许发送';
  let request;
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    request=JSON.parse(init.body);
    return new Response(JSON.stringify({choices:[{message:{content:'Microphone'}}]}));
  });
  const result=await call('inline','麦克风 `foo` $x$');
  assert.equal(request.translation_options.target_lang,'English');
  assert.equal(request.messages[0].content,'麦克风');
  assert.match(result.html,/Microphone.*<code>foo<\/code>.*katex/);
});
