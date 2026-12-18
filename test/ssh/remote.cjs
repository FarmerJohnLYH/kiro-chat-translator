'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');
const crypto = require('node:crypto');
const {Worker} = require('node:worker_threads');
const net = require('node:net');
const root = process.env.KT_EXTENSION_ROOT;
const pkg = require(path.join(root, 'package.json'));

test('Linux outbound socket creation fails in Node and inherited workers', async () => {
  const code = await new Promise(resolve => net.connect(1, '127.0.0.1').once('error', e => resolve(e.code)));
  assert.equal(code,'EPERM');
  const work = new Worker("require('node:net').connect(1, '127.0.0.1').once('error', e=>require('node:worker_threads').parentPort.postMessage(e.code))",{eval:true});
  assert.equal(await new Promise((resolve,reject)=>{work.once('message',resolve);work.once('error',reject);}), 'EPERM');
  await work.terminate();
});

test('SSH workspace host finds a remote Unicode HOME, translates while offline, keeps local-only assets',async t=>{
  const home=os.homedir();
  assert.equal(process.env.KT_SYNTHETIC_HOME, home);
  const project=path.join(home,'虚拟机项目 audio');
  await fs.mkdir(project, {recursive:true});
  const hash=crypto.createHash('sha256').update(project).digest('hex').slice(0,16);
  const session='sess_remote';
  const sessionDir=path.join(home,'.kiro','sessions',hash,session);
  await fs.mkdir(sessionDir,{recursive:true});
  const source=['## Signal-to-noise ratio','','The microphone records audio at a sampling rate of 16 kHz.', '',
    '$$P = \\frac{1}{N}\\sum_{n=0}^{N-1}|x_n|^2$$','', '~~~c','int n = 42;', '~~~',
    '', '| Title | Cost |', '| --- | --- |','| Direct | $O(N^2)$ |'].join('\n');
  const log=[
    {id:'m0',timestamp:'2026-12-18T08:59:00Z',payload:{type:'user',content:'PRIVATE_QUESTION'}},
    {id:'m1',timestamp:'2026-12-18T09:00:00Z',payload:{type:'assistant',operationType:'Say',content:source}},
    {id:'m2',timestamp:'2026-12-18T09:01:00Z',payload:{type:'tool_result',content:'PRIVATE_TOOL_OUTPUT'}}
  ].map(x=>JSON.stringify(x)).join('\n');
  await fs.writeFile(path.join(sessionDir,'session.json'),JSON.stringify({id:session,title:'技术测试',workspacePaths:[project]}));
  await fs.writeFile(path.join(sessionDir,'messages.jsonl'),log);
  const subs=[],events=[],commands=new Map(),assets=[];
  const stop={dispose(){}};
  const webview={
    asWebviewUri(file){assets.push(file);return 'synthetic-local://'+file;},
    cspSource:'synthetic-local:',
    onDidReceiveMessage(fn){this.receive=fn;return stop;},
    postMessage(message){events.push(message);return Promise.resolve(true);}
  };
  const view={webview,visible:true,onDidDispose(){return stop;}};
  const fake={
    Uri:{joinPath:path.join},extensions:{getExtension(){return {};}},
    env:{appName:'Kiro',remoteName:'kiro-ssh',clipboard:{async readText(){throw Error('unexpected clipboard read');}}},
    workspace:{
      workspaceFolders:[{name:'远程项目',uri:{scheme:'vscode-remote',authority:'kiro-ssh+lab',fsPath:project,path:project}}],
      onDidChangeConfiguration(){return stop;},
      getConfiguration(prefix){return {inspect(key){const def=pkg.contributes.configuration.properties[prefix+'.'+key]?.default;return {defaultValue:def};},get(key,def){return pkg.contributes.configuration.properties[prefix+'.'+key]?.default??def;}};}
    },
    window:{
      registerWebviewViewProvider(name,provider){assert.equal(name,'kiroTranslate.reader');this.resolve=()=>{provider.resolveWebviewView(view);return webview.receive({type:'ready'});};return stop;},
      async showQuickPick(){throw Error('unexpected history picker for a single session');},
      async showWarningMessage(){throw Error('outbound request attempted');}
    },
    commands:{
      registerCommand(name,fn){commands.set(name,fn);return stop;},
      async executeCommand(id,...args){if(commands.has(id))return commands.get(id)(...args);if(id==='kiroTranslate.reader.focus')fake.focused=true;}
    }
  };
  let ext;
  const load=Module._load;
  try{
    Module._load=function(id,...params){return id==='vscode'?fake:load.call(this,id,...params);};
    ext=require(path.resolve(root,pkg.main));
  }finally{Module._load=load;}
  const storage=path.join(home,'.kiro-server','data','User','workspaceStorage','mock','publisher.plugin');
  await ext.activate({extensionPath:root,extensionUri:root,storageUri:{fsPath:storage},extension:{extensionKind:2},subscriptions:subs});
  t.after(()=>{for(const d of subs)d.dispose();ext.deactivate();});
  await commands.get('kiroTranslate.latest')();
  assert.equal(fake.focused,true);
  await fake.window.resolve();
  const out=events.at(-1);
  assert.ok(!out.failed,out.notice);
  assert.match(out.zh,/麦克风.*16\s*kHz/);
  assert.ok(out.zh.includes('int n = 42;'));
  assert.equal((out.zh.match(/class="katex"/g)||[]).length,2);
  assert.ok(out.zh.includes('<table>'));
  assert.doesNotMatch(out.source,/PRIVATE_/);
  assert.equal(await fs.readFile(path.join(sessionDir,'messages.jsonl'),'utf8'),log);
  if(commands.has('kiroTranslate.check')){
    await commands.get('kiroTranslate.check')();
    assert.match(events.at(-1).notice,/自检通过/);
    assert.match(events.at(-1).title,/远端工作区/);
    console.log('PASS offline self-test in SSH workspace');
  }
  for(const file of assets){assert.ok(file.startsWith(root+'/'));await fs.access(file);}
  const css=await fs.readFile(path.join(root,'dist/media/katex.min.css'),'utf8');
  const fonts=[...css.matchAll(/url\(([^)]+)\)/g)].map(m=>m[1]);
  assert.ok(fonts.length>=15);
  for(const font of fonts){assert.match(font,/^fonts\/.+\.woff2$/);await fs.access(path.join(root,'dist/media',font));}
  console.log('Verified '+pkg.version+' installed build with '+fonts.length+' local fonts. '+out.zh.match(/麦克风[^<]+/u)[0]);
});
