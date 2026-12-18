'use strict';
// The host is offline. Two inherited pipes carry only read-only fixture
// requests over the previously established SSH transport.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const Module=require('node:module');
const root=process.env.KT_EXTENSION_ROOT;
const pkg=require(path.join(root,'package.json'));
const incoming=Number(process.env.KT_RPC_IN);
const outgoing=Number(process.env.KT_RPC_OUT);
const observed=[];
const project='/test/虚拟机项目 audio';
const base='/home/测试 账号/.kiro/sessions';
const anchor={
  scheme:'vscode-remote',authority:'kiro-ssh+temporary-lab',
  path:project, fsPath:'\\test\\虚拟机项目 audio',
  with(opts){return {...this,...opts};}
};
async function rpc(op,ref) {
  assert.equal(ref.authority,anchor.authority);
  assert.equal(ref.scheme,anchor.scheme);
  assert.ok(ref.path.startsWith(base) && !ref.path.includes('\\'));
  const id=observed.push({op,path:ref.path});
  fs.writeSync(outgoing,JSON.stringify({id,op,path:ref.path})+'\n');
  const data=Buffer.alloc(8192);
  let count=0;
  while(count<data.length){
    const length=fs.readSync(incoming,data,count,data.length-count,null);
    assert.ok(length>0,'SSH proxy closed');
    count+=length;
    if(data[count-1]===10)break;
  }
  const response=JSON.parse(data.toString('utf8',0,count));
  assert.equal(response.id,id);
  if(response.error)throw Object.assign(new Error(response.error),{code:response.error});
  return response.value;
}
async function verify(){
  const subs=[],events=[],commands=new Map(),state=new Map();
  const stop={dispose(){}};
  const webview={
    asWebviewUri(file){return 'local://'+file;},cspSource:'local:',
    onDidReceiveMessage(fn){this.receive=fn;return stop;},
    postMessage(msg){events.push(msg);return Promise.resolve(true);}
  };
  const view={webview,visible:true,onDidDispose(){return stop;}};
  let prompts=0;
  const fake={
    Uri:{joinPath:path.join},ExtensionKind:{UI:1,Workspace:2}, extensions:{getExtension(){return {};}},
    env:{appName:'Kiro',remoteName:'kiro-ssh',clipboard:{async readText(){throw Error('unexpected clipboard read');}}},
    workspace:{
      workspaceFolders:[{name:'远程项目',uri:anchor}],
      fs:{stat:u=>rpc('stat',u),readDirectory:u=>rpc('readDirectory',u),readFile:async u=>Buffer.from(await rpc('readFile',u),'base64')},
      onDidChangeConfiguration(){return stop;},
      getConfiguration(prefix){return {inspect(key){const def=pkg.contributes.configuration.properties[prefix+'.'+key]?.default;return {defaultValue:def};},get(key,def){return pkg.contributes.configuration.properties[prefix+'.'+key]?.default??def;}};}
    },
    window:{
      registerWebviewViewProvider(name,provider){assert.equal(name,'kiroTranslate.reader');this.resolve=()=>{provider.resolveWebviewView(view);return webview.receive({type:'ready'});};return stop;},
      async showQuickPick(){throw Error('unexpected history picker');},
      async showInputBox(options){prompts++;assert.ok(!options.password);return base;},
      async showWarningMessage(){throw Error('unexpected network consent');}
    },
    commands:{
      registerCommand(name,fn){commands.set(name,fn);return stop;},
      async executeCommand(id,...args){if(commands.has(id))return commands.get(id)(...args);}
    }
  };
  const load=Module._load;
  let mod;
  try{
    Module._load=function(id,...args){return id==='vscode'?fake:load.call(this,id,...args);};
    mod=require(path.resolve(root,pkg.main));
  }finally{Module._load=load;}
  try{
    await mod.activate({
      extensionPath:root,extensionUri:root,subscriptions:subs,extension:{extensionKind:1},
      workspaceState:{get:k=>state.get(k),update:async(k,v)=>state.set(k,v)}
    });
    await fake.window.resolve();
    await commands.get('kiroTranslate.check')();
    assert.match(events.at(-1).notice,/自检通过/);
    assert.match(events.at(-1).title,/本机/);
    assert.equal(prompts,0);
    assert.equal(observed.length,0);
    for(let i=0;i<2;i++){
      await commands.get('kiroTranslate.latest')();
      const out=events.at(-1);
      assert.ok(!out.failed,out.notice);
      assert.match(out.zh,/麦克风.*16\s*kHz/);
      assert.ok(out.zh.includes('int n = 42;'));
      assert.equal((out.zh.match(/class="katex"/g)||[]).length,1);
      assert.equal(prompts,1);
    }
    assert.ok(observed.some(r=>r.op==='readFile'&&r.path.endsWith('messages.jsonl')));
    console.log('PASS UI-only offline model, Windows URI emulation, '+observed.length+' workspace.fs ops through genuine SSH, one root prompt across 2 reads.');
  } finally {for(const x of subs)x.dispose();mod.deactivate();}
}
verify().then(()=>process.exit(0),e=>{console.error(e);process.exit(1);});
