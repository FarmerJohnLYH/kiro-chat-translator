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
    Uri:{ joinPath:path.join }, extensions:{getExtension(){return {};}},
    env:{appName:'Kiro', clipboard:{async readText(){throw Error('unexpected clipboard access');}}},
    workspace:{
      workspaceFolders:[{uri:{fsPath:'/projects/alpha'}}],
      onDidChangeConfiguration(){return stop;},
      getConfiguration(){return { inspect(k){return { globalValue:options[k],workspaceValue:'https://wrong.example' };} };}
    },
    window:{
      registerWebviewViewProvider(name,provider){
        assert.equal(name,'kiroTranslate.reader');
        this.resolve = () => { provider.resolveWebviewView(view); return webview.receive({type:'ready'}); };
        return stop;
      },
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
  ext.activate({extensionPath:root, extensionUri:root, subscriptions:subs});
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
  assert.equal(result.engine,'离线英译中');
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
