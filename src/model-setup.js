'use strict';
const path = require('node:path');
const {createService} = require('./ollama-service');
const defaults = {
  ...require('./ollama-install'), ...require('./ollama-runtime'),
  ...require('./verified-download'), ...require('./setup-lock'),
  ...require('./local-llm.cjs'), fits:require('./memory').fits, available:require('./memory').available
};
const labels = {
  fast:'快速英中',beam3:'英中多候选',m2m:'多语 M2M100',qwen4:'Qwen3 4B',qwen8:'Qwen3 8B'
};
const phases = {
  runtime:'下载 Ollama',extract:'解压 Ollama',start:'启动 Ollama',
  weights:'下载模型',assemble:'校验模型',import:'导入 Ollama',verify:'正在验证英译中',done:'准备就绪'
};
const gb = bytes => (bytes/1e9).toFixed(2)+' GB';
const thirdParty = id => id==='qwen4' || id==='qwen8';

function reporter(sink, runtime, model) {
  const split=runtime ? 80*runtime/(runtime+model) : 0;
  const intervals={
    runtime:[0,split],extract:[split,split+2],start:[split+2,split+3],
    weights:[split+3,83],assemble:[83,89],import:[89,95],verify:[96,96],done:[100,100]
  };
  let value=0;
  return ({stage,received=0,total=0})=>{
    const [from,to]=intervals[stage];
    const fraction=total ? Math.min(1,Math.max(0,received/total)) : 0;
    const next=Math.max(value,from+(to-from)*fraction);
    let message=phases[stage];
    if(total && stage!=='extract') message+=' '+Math.floor(100*fraction)+'% · '+gb(received)+' / '+gb(total);
    sink.report({message,increment:next-value});
    value=next;
  };
}

function check(state) {
  if (state.service==='unavailable') throw Error('本地端口 11434 未返回正常的 Ollama 响应。请检查服务后重试。');
  if (state.model==='conflict') throw Error('已有同名模型，但无法确认它是本地 Qwen3。已保留原模型。');
}
async function memoryCheck(api,profile,signal,installed) {
  if(api.fits(profile))return;
  if(installed && api.available()>=1024 && api.fits('fast') && await api.resident(profile,signal))return;
  throw Error('可用内存不足。当前约 '+(api.available()/1024).toFixed(1)+' GiB，'+
    (profile==='qwen4'?'4B 需要至少 3.5 GiB。':'8B 需要至少 6 GiB，可改用 4B。')+'请释放内存后重试。');
}

function createSetup(vscode,ctx,desired,changed,overrides={}) {
  const api={...defaults,...overrides};
  const service=api.service || createService(api.inspectModel);
  const {window:win,workspace,env}=vscode;
  const location=env.remoteName && ctx.extension?.extensionKind!==1
    ? (/ssh/i.test(env.remoteName)?'SSH 远端':'远端工作区') : '本机';
  const root=ctx.globalStorageUri?.fsPath;
  const storage=root && path.join(root,'ollama-setup');
  let selected, ready, job, status, draining, disposed=false;
  const current=task=>job===task && !disposed && workspace.isTrusted===true && desired()===task.profile;
  function indicate(text,detail) {
    if(!text){status?.hide();return;}
    if(!status)status=win.createStatusBarItem?.(vscode.StatusBarAlignment?.Right,21);
    if(!status)return;
    status.text=text;
    status.tooltip=detail+' · '+location+'。当前使用内置翻译。';
    status.command='kiroTranslate.installModel';
    status.show();
  }
  async function verify(profile,signal) {
    await memoryCheck(api,profile,signal,true);
    let text;
    try {
      text=await api.translateLocal({profile,signal,coldStart:true,s:'Please restart the server.'});
    } catch { signal.throwIfAborted(); }
    if(!text || !/重启|重新启动|重新啟動/.test(text) || !/服务[器端]|伺服器/.test(text))
      throw Error('Ollama 英译中自检未通过。请检查服务、模型及可用内存后重试。');
  }
  async function prepare(task) {
    const {profile,controller}=task;
    const {signal}=controller;
    const name=labels[profile];
    const {bytes}=api.modelInfo(profile);
    const lock=action=>{
      if (!storage || !path.isAbsolute(storage)) throw Error('扩展存储目录不可用。');
      return api.withLock(storage,signal,action);
    };
    let state=await api.inspectModel(profile,signal);
    signal.throwIfAborted();
    check(state);
    if(state.model!=='present')await memoryCheck(api,profile,signal,false);
    let binary;
    if(state.service==='stopped') {
      binary=await api.findRuntime(storage);
      if(storage && binary && await service.allowed(storage,binary)){
        state=await lock(async()=>{
          const now=await api.inspectModel(profile,signal);
          return now.service==='stopped' ? service.start({binary,storage,profile,signal}) : now;
        });
        check(state);
      }
    }
    const needsInstall=state.model!=='present';
    const needsRuntime=state.service==='stopped' && !binary;
    const runtimeBytes=needsRuntime ? api.runtimeInfo()?.bytes : 0;
    if(needsRuntime && !runtimeBytes)throw Error('当前系统暂不支持自动安装 Ollama。');
    if(!current(task))return;
    if(needsInstall) {
      const action=needsRuntime?'安装便携版 Ollama 并下载模型':
        state.service==='stopped'?'启动已有 Ollama 并仅下载缺少的模型':'通过已有 Ollama 安装模型';
      const volume=gb(runtimeBytes+bytes);
      const message='在'+(location==='本机'?'本机':' '+location+' ')+'为 '+name+' '+action+'？首次从 GitHub 下载最多 '+volume+
        '，建议预留 '+(profile==='qwen4'?'9':'17')+' GB 磁盘空间。'+
        (state.service==='stopped'?'以后选用 Qwen 时可自动启动本地服务。':'')+'安装期间可继续用内置翻译。';
      indicate('$(cloud-download) 安装 '+name,'点击重新检测并安装');
      if(await win.showInformationMessage(message,'一键安装','稍后')!=='一键安装' || !current(task))return;
    }
    task.busy=true;
    indicate('$(sync~spin) '+name,'正在准备模型，可在通知中取消');
    let success=false;
    await win.withProgress({location:vscode.ProgressLocation.Notification,cancellable:true,
      title:(needsInstall?'安装 ':'检查 ')+name+' · '+location},async(sink,token)=>{
      const listener=token.onCancellationRequested(()=>controller.abort());
      try {
        if(token.isCancellationRequested)controller.abort();
        signal.throwIfAborted();
        let percent=0;
        const progress=reporter({report(update){
          if(!current(task) || signal.aborted)return;
          percent+=update.increment;
          task.message=update.message;
          indicate('$(sync~spin) '+name+' '+Math.floor(percent)+'%',update.message+'，点击查看或取消');
          sink.report(update);
        }},runtimeBytes,bytes);
        const args={storage,profile,signal,progress,download:api.download};
        if(needsInstall)await lock(async()=>{
          await memoryCheck(api,profile,signal,false);
          // A second window may have completed setup while the dialog was open.
          state=await api.inspectModel(profile,signal);
          check(state);
          if(state.service==='stopped') {
            if(!binary && !needsRuntime)throw Error('Ollama 已停止，请重新检测。');
            binary=binary || await api.installRuntime(args);
            progress({stage:'start'});
            state=await service.start({...args,binary});
            check(state);
          }
          signal.throwIfAborted();
          if(state.model==='missing')await api.installModel(args);
        });
        signal.throwIfAborted();
        progress({stage:'verify'});
        await verify(profile,signal);
        signal.throwIfAborted();
        progress({stage:'done'});
        success=true;
      } finally { listener?.dispose(); }
    });
    if(!success || !current(task) || signal.aborted)return;
    ready=profile;
    indicate();
    changed();
    if(needsInstall || !task.startup)void win.showInformationMessage('已切换至 '+name+'（'+location+'）。新的英译中请求将使用该模型。');
  }
  function sync(force=false,startup=false) {
    if(disposed)return;
    const id=workspace.isTrusted===true ? desired() : 'fast';
    if(selected===id && (!force || job?.busy))return job?.promise;
    const previous=job;
    if(previous?.busy)draining=previous.promise;
    previous?.controller.abort();
    ready=job=undefined;
    selected=id;
    indicate();
    if(!thirdParty(id))return;
    const task=job={profile:id,controller:new AbortController(),startup};
    indicate('$(sync~spin) 检测 '+labels[id],'正在检查 Ollama');
    task.promise=(async()=>{
      try {
        if(draining)await draining;
        if(current(task))await prepare(task);
      } catch(error) {
        if(!current(task) || task.controller.signal.aborted)return;
        const message=error.code==='ENOSPC'||error.code==='EDQUOT'?'磁盘空间不足。':
          !error.code && /[\u4e00-\u9fff]/.test(error.message) ? error.message : '请检查网络、存储空间及目录权限。';
        void Promise.resolve(win.showErrorMessage(labels[id]+'（'+location+'）未启用。'+message+
          ' 当前使用内置翻译。','重试','选择其他模型')).then(choice=>{
          if(!current(task))return;
          if(choice==='重试')return sync(true);
          if(choice==='选择其他模型')return choose();
        });
      } finally {
        task.busy=false;
        if(current(task) && ready!==id)
          indicate('$(cloud-download) 启用 '+labels[id],'点击检测、安装或重试');
      }
    })();
    return task.promise;
  }
  async function choose() {
    const entries=Object.entries(labels).map(([id,label])=>({
      id,label,description:id===desired()?(thirdParty(id) && ready!==id?'待启用':'当前选择'):'',
      detail:thirdParty(id)?'英译中 · 权重 '+gb(api.modelInfo(id).bytes)+' · 建议可用内存 ≥ '+(id==='qwen4'?'3.5':'6')+' GiB · 自动检测 Ollama':
        id==='fast'?'内置 · 默认，优先响应速度':id==='m2m'?'内置 · 所有翻译方向':'内置 · 英译中保留三条候选路径'
    }));
    const item=await win.showQuickPick(entries,{title:'选择翻译模型 · '+location,placeHolder:'选中第三方模型后会先检查安装情况'});
    if(!item)return;
    if(item.id===desired())return thirdParty(item.id)?sync(true):undefined;
    await workspace.getConfiguration('kiroTranslate').update('translationProfile',item.id,vscode.ConfigurationTarget.Global);
    return sync();
  }
  async function retry() {
    const task=job;
    if(!task?.busy)return thirdParty(desired())?sync(true):choose();
    const answer=await win.showInformationMessage(labels[task.profile]+'（'+location+'）'+
      (task.message || '正在准备模型')+'。','继续','取消任务');
    if(answer==='取消任务' && current(task) && task.busy)task.controller.abort();
  }
  function trusted(fn) {
    return ()=>{
      if(workspace.isTrusted!==true)return win.showInformationMessage('请先确认工作区可信，再启用第三方翻译模型。');
      return fn();
    };
  }
  return {
    sync,ready:id=>id===ready,
    choose:trusted(choose),retry:trusted(retry),
    dispose(){if(disposed)return;disposed=true;job?.controller.abort();status?.dispose();service.dispose();}
  };
}
module.exports={createSetup,reporter};
