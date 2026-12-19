'use strict';
// Hosted-runner smoke test. Only VS Code's port is simulated. The bundled
// extension must acquire its own runtime, verify real weights and start it.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');
const {channel} = require('node:diagnostics_channel');
const {setTimeout:delay} = require('node:timers/promises');
const {translateLocal} = require('../../src/local-llm.cjs');
const {inspectModel} = require('../../src/ollama-install.js');
const {findRuntime} = require('../../src/ollama-runtime.js');

const root = path.resolve(__dirname, '../..');
const phase = process.argv[2], variant = process.env.KT_MODEL;
const cached = phase==='cached';
const safe = message => String(message).replace(/https?:\/\/\S+/gi, '[url]').replace(/[\r\n\x00-\x1f]/g,' ').slice(0,300);
const started = Date.now();
function memorySnapshot() {
  log('available MiB',Math.round(require('../../src/memory').available()),'raw MiB',
    Math.round(os.freemem()/2**20),'process MiB',Math.round(process.availableMemory?.()/2**20));
}
const log = (...fields) => console.log('['+Math.round((Date.now()-started)/1000)+'s]', ...fields.map(safe));

async function waitFor(predicate, timeout, reason) {
  const end=Date.now()+timeout;
  while (!await predicate()) {
    if (Date.now()>end) throw Error(reason);
    await delay(200);
  }
}

async function checkClean(storage, pin) {
  await fs.mkdir(storage, {mode:0o700}); // do not reuse an existing cache
  const {bavail,bsize}=await fs.statfs(storage);
  const free = bavail*bsize;
  log('Available disk GiB', (free/2**30).toFixed(1));
  assert(free >= 2*pin.model.bytes + 2.5*2**30, 'Insufficient runner space for staging and importing the model');
  assert(!await findRuntime(path.join(storage,'ollama-setup')),'Unexpected preinstalled Ollama');
}

function createPort(storage, prefs, profile) {
  const listeners=[], stop={dispose(){}};
  const commands=new Map();
  const state={
    approvals:0, notifications:0, reports:0, downloads:new Set(), busy:0,
    engine:'', success:false, lastProgress:'', lastLog:0
  };
  const fail=reason=>{state.error ||= Error(reason);};
  const settings={
    inspect:k=>({globalValue:prefs.settings[k]}),
    async update(key,value,target) {
      assert.equal(target,1,'Settings must be global');
      if(prefs.settings[key]===value)return;
      prefs.settings[key]=value;
      const event={affectsConfiguration:k=>k==='kiroTranslate'||k==='kiroTranslate.'+key};
      for(const handler of listeners) Promise.resolve(handler(event)).catch(error=>fail(error.message));
    }
  };
  async function message(text,...actions) {
    log('UI',text);
    const choice=actions.find(item=>(item?.title||item)==='一键安装');
    if (choice) {
      if (cached || ++state.approvals!==1) {
        fail('Unexpected extra installation prompt');
        return;
      }
      const host=process.env.SSH_CONNECTION?'SSH 远端':'本机';
      if(!text.includes(host)||!text.includes('Qwen3 '+variant.toUpperCase())||!text.includes('Ollama')) {
        fail('Consent prompt did not identify the installation host, runtime and selected model');
        return;
      }
      log('Accepting 一键安装');
      return choice;
    }
    if(text.startsWith('已切换至 Qwen3 '+variant.toUpperCase())) state.success=true;
  }
  const vscode={
    ConfigurationTarget:{Global:1}, ProgressLocation:{Notification:15}, StatusBarAlignment:{Right:2},
    ExtensionKind:{Workspace:2,UI:1}, Uri:{joinPath:path.join},
    extensions:{all:[],getExtension(){}},
    env:{appName:'Kiro',remoteName:process.env.SSH_CONNECTION?'ssh-remote':undefined},
    commands:{
      registerCommand(id,fn){commands.set(id,fn);return stop;},
      async executeCommand(id,...args){return commands.get(id)?.(...args);}
    },
    workspace:{
      isTrusted:true, workspaceFolders:[{uri:{fsPath:root,scheme:'file'}}],
      getConfiguration:()=>settings,
      onDidChangeConfiguration(fn){listeners.push(fn);return stop;}
    },
    window:{
      state:{focused:true}, createStatusBarItem(){return {show(){},hide(){},dispose(){}};},
      registerWebviewViewProvider(id,provider){state.provider=provider;return stop;},
      showInformationMessage:message,showWarningMessage:message,
      async showErrorMessage(text){fail('Extension error: '+safe(text));},
      async withProgress(options,task) {
        if (options.location===15) state.notifications++;
        state.busy++;
        log('Progress',options.title);
        try {
          return await task({report(info){
            state.reports++;
            state.lastProgress=info.message||state.lastProgress;
            const download=/^(下载 Ollama|下载模型) \d+%/.exec(info.message);
            if (download && info.increment>0) state.downloads.add(download[1]);
            if (Date.now()-state.lastLog>15000) {
              state.lastLog=Date.now();
              log('Progress',state.lastProgress);
            }
          }},{isCancellationRequested:false,onCancellationRequested:()=>stop});
        } finally {state.busy--;}
      }
    }
  };
  const ctx={
    subscriptions:[],extensionUri:root,extensionPath:root,extension:{extensionKind:2},
    globalStorageUri:{fsPath:storage,scheme:'file'},
    globalState:{get:(k,fallback)=>prefs.global[k]??fallback,async update(k,v){prefs.global[k]=v;}}
  };
  return {
    vscode,ctx,state,
    async open(){
      let receive;
      state.provider.resolveWebviewView({visible:true,onDidDispose:()=>stop,webview:{
        cspSource:'local:',asWebviewUri:uri=>uri,
        onDidReceiveMessage(fn){receive=fn;return stop;},
        async postMessage(msg){if(msg.type==='view') state.engine=msg.engine;return true;}
      }});
      await receive({type:'ready'});
      if(!cached){
        assert(!state.engine.includes('Qwen'),'Started on the wrong profile');
        await settings.update('translationProfile',profile,1);
      }
    }
  };
}

async function verifyTranslation(api, profile) {
  let deltas=0, firstDelta;
  const click=Date.now();
  const result=await api.streamInline(
    'The device supports mono audio at 16 kHz and stereo audio at 48 kHz.\n\n`sample_rate` $x^2$',
    delta=>{if(delta.value){deltas++;firstDelta??=Date.now()-click;}},AbortSignal.timeout(90000));
  assert(!result.fallback,'Extension unexpectedly fell back to a built-in model');
  assert(deltas>0,'Extension worker did not stream text');
  assert.match(result.html,/单声道|单通道|单音轨/);
  assert.match(result.html,/立体声|双声道|双通道/);
  assert.match(result.html,/<code>sample_rate<\/code>/);
  assert.match(result.html,/class="katex"/);
  log('Extension worker streamed',deltas,'updates, first ms',firstDelta,'full ms',Date.now()-click,'code and formula preserved.');

  let last='',chunks=0,first;
  const start=Date.now();
  const text=await translateLocal({
    s:'The test suite finished with two failures and one skipped test.', profile,
    signal:AbortSignal.timeout(50000),
    preview:value=>{
      if(last!==value)chunks++;
      if(/\p{Script=Han}/u.test(value))first??=Date.now()-start;
      last=value;
    }
  });
  log('Adapter',text,'first Han ms',first,'full ms',Date.now()-start,'chunks',chunks);
  assert.match(text,/失败|未通过|故障/);
  assert.match(text,/跳过|略过|忽略|未执行|未运行/);
  assert(chunks>1 && last===text,'Incomplete translation stream');
}

async function main() {
  assert(['4b','8b'].includes(variant) && ['clean','cached','cleanup'].includes(phase) && process.env.RUNNER_TEMP,
    'Use verify-setup.yml with a fresh hosted runner');
  const profile='qwen'+variant[0], pin=require('./pins.json')[variant];
  const storage=path.join(process.env.RUNNER_TEMP,'Kiro setup '+variant);
  const stateFile=path.join(storage,'test-preferences.json');
  if(phase==='cleanup'){
    await fs.rm(storage,{recursive:true,force:true,maxRetries:5,retryDelay:1000});
    return;
  }
  log(phase,profile,os.platform(),os.arch(),'RAM GiB',(os.totalmem()/2**30).toFixed(1));
  if(process.platform==='linux'){
    assert(process.env.SSH_CONNECTION,'Expected Linux extension host launch via SSH');
    if(cached)assert(Object.values(os.networkInterfaces()).flat().every(x=>x.internal),'Non-loopback interface in offline test');
  }
  // Give the real service an empty model directory under this job's disposable storage.
  process.env.OLLAMA_MODELS=path.join(storage,'models');
  if(!cached) await checkClean(storage,pin);
  const prefs=cached?JSON.parse(await fs.readFile(stateFile,'utf8')):{settings:{translationProfile:'fast'},global:{}};
  assert.equal((await inspectModel(profile)).service,'stopped','Ollama already running before activation');

  let external=0;
  // Observation only. Never replace the downloader, HTTP agent or model.
  channel('http.client.request.start').subscribe(({request})=>{
    if(request.host!=='127.0.0.1')external++;
  });
  const port=createPort(storage,prefs,profile);
  const {state,ctx}=port;
  const load=Module._load;
  let ext;
  try {
    Module._load=function(id,...args){return id==='vscode'?port.vscode:load.call(this,id,...args);};
    ext=require('../../dist/extension.js');
  } finally {Module._load=load;}
  try {
    memorySnapshot();
    const api=await ext.activate(ctx);
    await port.open();
    const check=fn=>()=>{
      if(state.error)throw state.error;
      return fn();
    };
    if(!cached){
      await waitFor(check(()=>state.approvals===1),30000,'No 一键安装 prompt appeared');
      assert(!state.engine.includes('Qwen'),'Reader switched before successful setup');
    }
    await waitFor(check(()=>!state.busy && state.lastProgress==='准备就绪' && (cached || state.success) &&
      state.engine.includes('Qwen3 '+variant.toUpperCase()) && prefs.settings.translationProfile===profile),
      cached?120000:40*60000,'Reader did not switch to selected model');
    if(!cached){
      assert(state.notifications>0 && state.reports>1 && state.downloads.size===2,'Missing download progress');
      assert(external>1,'Expected real runtime and weight downloads');
    }
    assert(await findRuntime(path.join(storage,'ollama-setup')),'Cannot locate the installed runtime');
    assert.equal((await inspectModel(profile)).model,'present','Pinned local GGUF missing after switch');
    log('Selected',state.engine,'progress reports',state.reports,'external HTTP requests',external);
    memorySnapshot();
    await verifyTranslation(api,profile);
    if(state.error)throw state.error;
    if(cached)assert.equal(external,0,'Unexpected external HTTP request during restart');
    else await fs.writeFile(stateFile,JSON.stringify(prefs),{mode:0o600});
  } catch(error) {
    memorySnapshot();
    log('Last progress',state.lastProgress,'reader',state.engine);
    throw error;
  } finally {
    for(const sub of ctx.subscriptions) sub.dispose();
    await ext.deactivate();
  }
  await waitFor(async()=> (await inspectModel(profile)).service==='stopped',30000,'Managed Ollama stayed running after deactivation');
  log('PASS',phase,profile);
}

if (process.env.NODE_TEST_CONTEXT) require('node:test').skip('Real Qwen download requires verify-setup.yml');
else main().catch(error=>{
  console.error('Setup smoke test failed:',safe(error.message));
  process.exitCode=1;
});
