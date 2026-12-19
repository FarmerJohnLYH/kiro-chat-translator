'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {createSetup,reporter}=require('../src/model-setup');
const {serviceEnv}=require('../src/ollama-service');
const {setImmediate:next}=require('node:timers/promises');

function port(t,extra={}) {
  const state={id:'fast',machine:'stopped',model:'missing',consent:'一键安装',calls:[],infos:[],errors:[],reports:[],changed:0,...extra};
  const ctx={extension:{extensionKind:2},globalStorageUri:{fsPath:path.resolve('test storage')}};
  const status={show(){this.visible=true;},hide(){this.visible=false;},dispose(){this.disposed=true;}};
  const api={
    async inspectModel(id,signal){signal.throwIfAborted();state.calls.push('inspect '+id);return {service:state.machine,model:state.machine==='running'?state.model:'missing'};},
    async findRuntime(){state.calls.push('find');return state.binary;},
    async withLock(storage,signal,task){
      assert.equal(storage,path.join(ctx.globalStorageUri.fsPath,'ollama-setup'));
      assert.ok(!state.locked);
      state.locked=true;
      try{return await task();}finally{state.locked=false;}
    },
    runtimeInfo:()=>({bytes:1e9}),
    async installRuntime({progress}){
      assert.equal(state.locked,true);
      state.calls.push('runtime');
      progress({stage:'runtime',received:5e8,total:1e9});
      return '/bin/ollama';
    },
    service:{
      allowed:async()=>state.enabled,
      start:async({binary})=>{
        assert.equal(binary,'/bin/ollama');
        state.calls.push('start');
        state.machine='running';
        return {service:state.machine,model:state.model};
      },
      dispose(){state.calls.push('disposed');}
    },
    async installModel({profile,progress,signal}){
      state.calls.push('model '+profile);
      assert.ok(state.locked);
      progress({stage:'weights',received:0.75e9,total:1e9});
      if(state.onDownload)await state.onDownload(signal);
      signal.throwIfAborted();
      state.model='present';
    },
    available:()=>state.low?1600:9000,
    resident:async()=>!!state.loaded,
    fits:profile=>profile==='fast'||!state.low,
    async translateLocal({profile,s}){
      assert.ok(!setup.ready(profile),'activated too early');
      assert.equal(s,'Please restart the server.');
      state.calls.push('verify '+profile);
      return state.translation??'请重新启动服务器。';
    }
  };
  const vscode={
    env:{remoteName:state.ssh?'ssh-remote':undefined},
    workspace:{isTrusted:!state.untrusted,getConfiguration:()=>({
      update:async(key,value,target)=>{
        assert.equal(key,'translationProfile');
        assert.equal(target,1);
        state.id=value;
        void setup.sync();
      }
    })},
    ConfigurationTarget:{Global:1},ProgressLocation:{Notification:15},
    window:{
      createStatusBarItem:()=>status,
      async showInformationMessage(message,...buttons){
        state.infos.push(message);
        if(buttons.length){
          if(buttons.includes('取消任务'))return state.stopChoice;
          assert.deepEqual(buttons,['一键安装','稍后']);
          return state.consent;
        }
      },
      async showErrorMessage(message){state.errors.push(message);},
      async showQuickPick(items){return items.find(x=>x.id===state.pick);},
      async withProgress(options,task) {
        assert.equal(options.cancellable,true);
        assert.equal(options.location,15);
        await task({report:item=>state.reports.push(item)},{onCancellationRequested(fn){state.cancel=fn;}});
      }
    }
  };
  const setup=createSetup(vscode,ctx,()=>state.id,()=>state.changed++,api);
  t.after(setup.dispose);
  return {state,setup,status,vscode};
}

test('select via command on SSH, install once, then activate only after successful translation',async t=>{
  const {setup,state,status}=port(t,{pick:'qwen4',ssh:true});
  await setup.sync();
  await setup.choose();
  assert.deepEqual(state.errors,[]);
  assert.equal(setup.ready('qwen4'),true);
  assert.match(state.infos[0],/SSH 远端.*Qwen3 4B.*Ollama.*3.62 GB/);
  assert.match(state.infos[1],/已切换至 Qwen3 4B/);
  assert.deepEqual(state.calls,['inspect qwen4','find','inspect qwen4','runtime','start','model qwen4','verify qwen4']);
  assert.match(state.reports[0].message,/50%/);
  assert.match(state.reports[2].message,/75%/);
  assert.equal(state.reports.at(-1).message,'准备就绪');
  assert.equal(status.visible,false);
  await setup.sync();
  assert.equal(state.changed,1);
});

test('built-in modes and untrusted workspaces never contact localhost or launch a process',async t=>{
  const {setup,state,vscode}=port(t);
  for(const id of ['fast','beam3','m2m','qwen4:cloud','constructor']){state.id=id;await setup.sync();}
  vscode.workspace.isTrusted=false;
  state.id='qwen4';
  await setup.sync();
  await setup.retry();
  assert.equal(state.calls.length,0);
  assert.equal(setup.ready('qwen4'),false);
  vscode.workspace.isTrusted=true;
  await setup.sync();
  assert.equal(setup.ready('qwen4'),true);
});

test('running server only installs the missing model, a live model skips all downloads',async t=>{
  const {setup,state}=port(t,{machine:'running',id:'qwen8'});
  await setup.sync();
  assert.deepEqual(state.calls,['inspect qwen8','inspect qwen8','model qwen8','verify qwen8']);
  state.calls=[];
  state.id='fast';
  await setup.sync();
  state.id='qwen8';
  await setup.sync(false,true);
  assert.deepEqual(state.calls,['inspect qwen8','verify qwen8']);
  assert.equal(state.infos.length,2);
});

test('stopped Ollama reuses existing binary, only remembered launch can skip confirmation',async t=>{
  for(const enabled of [true,false]){
    const {setup,state}=port(t,{id:'qwen4',enabled,binary:'/bin/ollama',model:'present'});
    await setup.sync(false,true);
    assert.equal(state.infos.length,enabled?0:2);
    assert.deepEqual(state.calls,['inspect qwen4','find','inspect qwen4','start','verify qwen4']);
  }
});

test('declining offers a retry and does not download, switch, or modify selection',async t=>{
  const {setup,state,status}=port(t,{id:'qwen8',consent:'稍后'});
  await setup.sync();
  assert.deepEqual(state.calls,['inspect qwen8','find']);
  assert.equal(status.command,'kiroTranslate.installModel');
  assert.equal(status.visible,true);
  assert.equal(setup.ready('qwen8'),false);
  state.consent='一键安装';
  await setup.retry();
  assert.ok(setup.ready('qwen8'));
  assert.equal(state.changed,1);
});

test('late confirmation for an obsolete selection is ignored',async t=>{
  let ack;
  const {state,setup}=port(t,{id:'qwen4',consent:new Promise(resolve=>{ack=resolve;})});
  const first=setup.sync();
  await next();
  state.id='beam3';
  await setup.sync();
  ack('一键安装');
  await first;
  assert.equal(state.changed,0);
  assert.deepEqual(state.calls,['inspect qwen4','find']);
});

test('notification cancel aborts download, releases lock and permits immediate retry',async t=>{
  const {state,setup,status}=port(t,{id:'qwen8',machine:'running'});
  state.onDownload=()=>state.cancel();
  await setup.sync();
  assert.equal(status.visible,true);
  assert.equal(state.locked,false);
  assert.deepEqual(state.errors,[]);
  assert.equal(setup.ready('qwen8'),false);
  state.onDownload=undefined;
  await setup.retry();
  assert.equal(setup.ready('qwen8'),true);
});

test('switch from an active download to the other model only activates the last choice',async t=>{
  const {setup,state}=port(t,{id:'qwen8',machine:'running'});
  state.onDownload=signal=>new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
  const first=setup.sync();
  await next();
  assert.equal(state.locked,true);
  const pending=setup.retry();
  state.id='qwen4';
  state.onDownload=undefined;
  await Promise.all([setup.sync(),first,pending]);
  assert.deepEqual(state.errors,[]);
  assert.equal(state.changed,1);
  assert.equal(setup.ready('qwen8'),false);
  assert.equal(setup.ready('qwen4'),true);
});

for(const [reason,params,pattern] of [
  ['incompatible service',{machine:'unavailable'},/11434/],['remote alias',{model:'conflict'},/同名/],
  ['low memory',{model:'present',low:true},/内存不足/],['wrong output',{model:'present',translation:'Please restart the server.'},/自检未通过/]
])test(reason+' keeps internal translation usable and offers retry',async t=>{
  const {setup,state,status}=port(t,{id:'qwen4',machine:'running',...params});
  await setup.sync();
  assert.equal(state.infos.length,0);
  assert.equal(state.errors.length,1);
  assert.match(state.errors[0],pattern);
  assert.equal(state.changed,0);
  assert.ok(status.visible && !setup.ready('qwen4'));
  if(params.low)assert.ok(!state.calls.includes('verify qwen4'));
});

test('progress advances monotonically even if a range request restarts',()=>{
  const reports=[];
  const report=reporter({report:v=>reports.push(v)},2e9,4e9);
  for(const stage of ['runtime','extract','start','weights','assemble','import','verify','done']){
    for(const received of [0,1e9,0,4e9])report({stage,received,total:4e9});
  }
  assert.ok(reports.every(x=>x.increment>=0));
  assert.equal(reports.reduce((sum,x)=>sum+x.increment,0),100);
});

test('managed daemon ignores shell overrides, keys, remote origins and relative model folders',()=>{
  const env=serviceEnv('/system/bin/ollama',{PATH:'.',HOME:'/user',OLLAMA_HOST:'0.0.0.0',OLLAMA_ORIGINS:'*',
    OLLAMA_MODELS:'.',LD_PRELOAD:'x',NODE_OPTIONS:'x',GITHUB_TOKEN:'x'});
  assert.equal(env.OLLAMA_HOST,'127.0.0.1:11434');
  assert.equal(env.OLLAMA_NO_CLOUD,'1');
  for(const key of ['OLLAMA_ORIGINS','OLLAMA_MODELS','LD_PRELOAD','NODE_OPTIONS','GITHUB_TOKEN'])assert.equal(env[key],undefined);
  assert.notEqual(env.PATH,'.');
});

test('low memory blocks a large download before contacting GitHub',async t=>{
  const {setup,state}=port(t,{low:true,id:'qwen8'});
  await setup.sync();
  assert.deepEqual(state.calls,['inspect qwen8']);
  assert.match(state.errors[0],/内存不足.*4B/);
  assert.equal(state.changed,0);
});

test('an already loaded model does not require free RAM for a second copy',async t=>{
  const {setup,state}=port(t,{low:true,id:'qwen8',machine:'running',model:'present',loaded:true});
  await setup.sync();
  assert.deepEqual(state.calls,['inspect qwen8','verify qwen8']);
  assert.equal(state.changed,1);
});

test('status bar mirrors progress and can cancel a minimized notification',async t=>{
  const {setup,state,status}=port(t,{id:'qwen4',machine:'running',stopChoice:'取消任务'});
  state.onDownload=async()=>{
    assert.match(status.text,/Qwen3 4B \d+%/);
    assert.match(status.tooltip,/下载模型 75%/);
    await setup.retry();
  };
  await setup.sync();
  assert.deepEqual(state.errors,[]);
  assert.equal(state.changed,0);
  assert.ok(!state.locked && status.visible);
});
