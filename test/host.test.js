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
    Uri:{ joinPath:path.join }, extensions:{getExtension(id){return id==='YuanhaoLiu.m2m100-418m-encoder'?{extensionPath:process.env.KT_ENCODER_ROOT||path.resolve(__dirname,'..','encoder')}:{};}},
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

test('offline self-test bypasses configured services, clipboard and project history', async t => {
  const {fake,options,events,call}=await harness(t);
  options.provider='compatible';
  options.endpoint='http://invalid.example';
  fake.env.remoteName='kiro-ssh';
  await fake.window.resolve();
  await call('check');
  const result=events.at(-1);
  assert.equal(result.engine,'M2M100 · 离线');
  assert.match(result.title,/远端工作区/);
  assert.match(result.notice,/自检通过/);
  assert.match(result.zh,/信噪比/);
  assert.ok(!result.zh.includes('QXA'));
  assert.equal((result.zh.match(/class="katex"/g)||[]).length,3);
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

test('single offline model translates mixed scripts, keeps Chinese, TeX and code; ignores old provider',async t=>{
 const {options,call}=await harness(t);
 options.provider='compatible';
 options.endpoint='https://invalid.example';
 t.mock.method(globalThis,'fetch',async()=>{throw Error('network access');});
 const text=['こんにちは','안녕하세요','Привет, как дела?','مرحبا بالعالم','Hello! How can I help you?','原有中文','`run()` $x^2$'].join('\n\n');
 const {html}=await call('inline',text);
 assert.doesNotMatch(html,/选择翻译模型|こんにちは|안녕하세요|Привет|مرحبا/);
 assert.match(html,/您好.*原有中文.*<code>run\(\)<\/code>.*katex/s);
 options.targetLanguage='en';
 const en=await call('inline','早上好，今天的天气怎么样？');
 assert.match(en.html,/[a-z]{3,}/);
});
