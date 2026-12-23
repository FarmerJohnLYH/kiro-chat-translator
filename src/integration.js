'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const apps={'kiro.kiro-for-vscode':'kiro','kiro.kiroagent':'kiro','anthropic.claude-code':'claude','openai.chatgpt':'codex'};
const marker='/* KT-inline-1.3 */';
const keyOf=x=>'kiroTranslate.checked.'+hash(x.extensionPath+'@'+x.packageJSON.version);
async function plan(dir,id,root,originals,kiroKey){
  const app=apps[id.toLowerCase()];
  if(!app) throw Error('不支持的扩展');
  const changes=new Map();
  const load=async name=>{
    const file=path.join(dir,name);
    if(!changes.has(file)){
      if(await fs.realpath(file)!==file || !(await fs.lstat(file)).isFile()) throw Error('仅可适配普通文件。');
      const raw=originals?.get(file)??await fs.readFile(file,'utf8');
      if(raw.includes(marker)) throw Error('已适配，请先还原。');
      changes.set(file,{file,raw,next:raw});
    }
    return changes.get(file);
  };
  const replace=(entry,re,fn)=>{
    let hits=0;
    const next=entry.next.replace(re,(...args)=>{hits++;return fn(...args);});
    if(hits!==1) throw Error('当前版本的消息结构不匹配，未修改文件。');
    entry.next=next;
  };
  const bridge=await fs.readFile(path.join(root,'inline/bridge.js'),'utf8');
  const button=await fs.readFile(path.join(root,'inline/button.js'),'utf8');
  const bind=x=>marker+'('+bridge+')('+x+',require("vscode")'+
    (app==='kiro'&&kiroKey?','+JSON.stringify(kiroKey):'')+');';
  const init=x=>marker+'window.__ktButton=('+button+')('+x+')';
  const find=async(folder,test,needle)=>{
    const names=(await fs.readdir(path.join(dir,folder))).filter(n=>test.test(n));
    let match;
    for(const name of names){
      const rel=path.join(folder,name);
      const file=path.join(dir,rel);
      if(!(await fs.lstat(file)).isFile()) continue;
      if(!(await fs.readFile(file,'utf8')).includes(needle))continue;
      if(app!=='kiro')return load(rel);
      if(match)throw Error('找到多个 Kiro 聊天操作栏脚本，未修改文件。');
      match=rel;
    }
    if(match)return load(match);
    throw Error('没有找到兼容的聊天操作栏。');
  };
  if(app==='kiro'){
    const host=await load('dist/extension.js');
    replace(host,/getHtmlForWebview\(([\w$]+),[\w$]+=\{\}\)\{(?=let )/g,(s,v)=>s+bind(v));
    const ui=await find('packages/kiro-ui-agent-chat/dist/assets',/\.js$/,'kiro-turn-usage-summary-actions');
    // The native copy handler memoizes the first string for the lifetime of
    // a footer. A recycled React element must read its current props instead.
    const sources=[...ui.next.matchAll(/getMarkdown:([\w$]+),requestIds:[^{}]{0,100}\}\)\{const [^;]{0,165}"getTurnMarkdown"/g)];
    if(sources.length!==1)throw Error('无法唯一定位当前消息的读取函数。');
    const [source]=sources;
    replace(ui,/(className:"kiro-turn-usage-summary-actions",children:\[)([\w$]+)\.jsx\([\w$]+,\{getMarkdown:[\w$]+\}\)/g,
      (s,start,jsx,offset)=>{
        if(source.index>=offset)throw Error('消息读取函数与操作栏不匹配。');
        const ref=source[1]==='el'?'node':'el';
        return start+jsx+'.jsx("span",{ref:'+ref+'=>(window.__ktButton??=('+button+')(window.vscode))('+ref+','+source[1]+',"kiro")}),'+s.slice(start.length);
      });
    ui.next+='\n'+marker;
  }else if(app==='claude'){
    const host=await load('extension.js');
    replace(host,/getHtmlForWebview\(\{webview:(\w+),onDidDispose:[^)]{1,140}\)\{/g,(s,v)=>s+bind(v));
    const ui=await load('webview/index.js');
    replace(ui,/let (\w+)=acquireVsCodeApi\(\);(?=if\(window.CLAUDE_PANEL_FIRST_FAILURE)/g,(s,v)=>s+init(v)+';');
    replace(ui,/("data-message-actions":"",children:\[)([^\]]{1,180}?):(\w+)\((\w+),\{getText:\(\)=>(\w+\(\w+\)),label:"Copy response"/g,
      (s,start,pre,h,copy,read)=>start+h+'("span",{ref:el=>window.__ktButton(el,()=>'+read+',"claude")}),'+s.slice(start.length));
    replace(ui,/("data-answer-actions":"",onMouseDown:\w+,children:)(\w+)\(\w+,\{getText:\(\)=>\w+\(\[\{type:"text",text:(\w+)\}\]\),label:"Copy response",className:\w+\.copyResponseButton\}\)/g,
      (s,start,h,txt)=>start+'['+h+'("span",{ref:el=>window.__ktButton(el,()=>'+txt+',"claude")}),'+s.slice(start.length)+']');
  }else{
    const host=await load('out/extension.js');
    replace(host,/(\w+)\.html=await \w+\(this\.extensionUri,(\w+),this\.webviewMetaTags\(/g,(s,v)=>'('+bind(v).slice(0,-1)+','+v+').'+s.slice(v.length+1));
    const ui=await find('webview/assets',/\.js$/,'=acquireVsCodeApi();');
    replace(ui,/let (\w+)=acquireVsCodeApi\(\);/g,(s,v)=>s+init(v)+';');
    // The "copyResponseTooltip" string belongs to automation confirmations.
    // Target the standard assistant action row, including its current text getter.
    const row=await find('webview/assets/async',/\.js$/,'id:"assistantMessageContent.forkAriaLabel"');
    const props=row.next.match(/copyText:(\w+),getCopyText:(\w+),forkDisabled:/);
    if(!props)throw Error('未找到 Codex 回复属性。');
    const anchor=row.next.indexOf('id:"assistantMessageContent.forkAriaLabel"');
    const part=row.next.slice(anchor,anchor+8500);
    const target=part.match(/\(0,(\w+)\.jsxs\)\("div",\{ref:\w+,inert:\w+,"data-markdown-copy":"exclude",className:\w+,children:\[(\w+),\w+,\w+\]\}\)/);
    if(!target || !part.includes('surface:"assistant_message"'))throw Error('未找到 Codex 回复操作栏。');
    const token=target[0];
    const start=row.next.indexOf(token,anchor);
    const child=target[2]+'&&'+props[1]+'&&(0,'+target[1]+'.jsx)("span",{ref:el=>window.__ktButton?.(el,()=>'+props[2]+'?.()??'+props[1]+',"codex")}),';
    row.next=row.next.slice(0,start)+token.replace('children:[','children:['+child)+row.next.slice(start+token.length);
    row.next+='\n'+marker;
  }
  return [...changes.values()];
}
async function apply(changes){
  const written=[];
  try {
    for(const {file,raw,next} of changes){
      if(hash(await fs.readFile(file))!==hash(raw)) throw Error('检测到扩展已更新，请重试。');
      const temp=file+'.kt-'+crypto.randomUUID();
      try{
        await fs.writeFile(temp,next,{flag:'wx'});
        await fs.rename(temp,file);
        written.push({file,raw});
      } finally {await fs.rm(temp,{force:true});}
    }
  }catch(e){
    for(const {file,raw} of written.reverse()) await fs.writeFile(file,raw);
    throw e;
  }
}
const verified=require('./verified.json');
const labels={kiro:'Kiro',codex:'Codex',claude:'Claude Code'};
const kind=x=>apps[x.id.toLowerCase()];
const opt=x=>'kiroTranslate.'+kind(x)+'Restored';
const setting=x=>'autoEnable'+(kind(x)==='claude'?'Claude':labels[kind(x)]);
function needsCompatibility(changes,x,automatic){
  // Only called after plan() matched every required hook unambiguously.
  const hashes=changes.map(c=>hash(c.raw));
  const id=x.id.toLowerCase();
  const builds=[verified[kind(x)],verified[id],verified[id+'.windows']];
  if(builds.some(known=>known && known.length===hashes.length && hashes.every((h,i)=>h===known[i])))return false;
  if(kind(x)==='kiro')return true;
  if(automatic)throw Error('版本未验证，已跳过，不会覆盖原脚本。');
  return false;
}
const skipped=x=>'kiroTranslate.rollback.'+hash(x.id.toLowerCase()+'@'+x.packageJSON.version);
async function adapt(x,ctx,mode,expectedManifest){
  const undo=mode==='restore'||mode==='rollback';
  const dir=await fs.realpath(x.extensionPath);
  const storage=ctx.globalStorageUri.fsPath;
  const backup=path.join(storage,'restore',hash(dir));
  const manifest=path.join(backup,'manifest.json');
  const main=path.join(dir,{kiro:'dist/extension.js',codex:'out/extension.js',claude:'extension.js'}[kind(x)]);
  if(await fs.realpath(main)!==main||!(await fs.lstat(main)).isFile())throw Error('扩展路径不匹配。');
  const lock=path.join(storage,'locks',hash(dir));
  await fs.mkdir(path.dirname(lock),{recursive:true});
  try{await fs.mkdir(lock);}catch(e){
    if(e.code==='EEXIST')throw Error('适配锁已占用，请稍后重试。');
    throw e;
  }
  try{
    let changed=true,compat;
    const installed=(await fs.readFile(main,'utf8')).includes(marker);
    if(undo||installed||mode==='check'){
      if(!installed)throw Error('当前安装未适配，无需还原。');
      const old=await fs.readFile(manifest,'utf8').catch(()=>{throw Error('未找到原始备份，已跳过。');});
      if((mode==='rollback'||mode==='check')&&hash(old)!==expectedManifest)throw Error('适配记录已变化，无法使用旧提示回退。');
      const entries=JSON.parse(old);
      const originals=new Map(),current=new Map();
      for(const [i,entry] of entries.entries()){
        const file=path.resolve(dir,entry.name);
        if(!file.startsWith(dir+path.sep)||await fs.realpath(file)!==file)throw Error('备份路径不匹配。');
        const raw=await fs.readFile(file,'utf8'),original=await fs.readFile(path.join(backup,i+'.orig'),'utf8');
        if(hash(raw)!==entry.after||hash(original)!==entry.before)throw Error('文件或备份已变化，未覆盖。');
        originals.set(file,original);current.set(file,raw);
      }
      if(mode==='check')return;
      if(undo){
        await apply([...originals].map(([file,next])=>({file,raw:current.get(file),next})));
      }else{
        const changes=await plan(dir,x.id,ctx.extensionPath,originals,keyOf(x));
        const fallback=needsCompatibility(changes,x,mode==='auto');
        if(changes.length!==entries.length||changes.some((c,i)=>c.file!==path.resolve(dir,entries[i].name)))throw Error('升级需要不同文件，请先还原旧适配。');
        const edits=changes.map(({file,next})=>({file,raw:current.get(file),next})).filter(c=>c.raw!==c.next);
        changed=edits.length>0;
        const updated=changed?JSON.stringify(entries.map((e,i)=>({...e,after:hash(changes[i].next)}))):old;
        if(changed)await apply([...edits,{file:manifest,raw:old,next:updated}]);
        if(fallback)compat=hash(updated);
      }
    }else{
      const changes=await plan(dir,x.id,ctx.extensionPath,undefined,keyOf(x));
      const fallback=needsCompatibility(changes,x,mode==='auto');
      await fs.mkdir(backup,{recursive:true});
      const entries=[];
      for(const [i,{file,raw,next}] of changes.entries()){
        const dest=path.join(backup,i+'.orig');
        await fs.writeFile(dest,raw);
        if(hash(await fs.readFile(dest))!==hash(raw))throw Error('备份校验失败。');
        entries.push({name:path.relative(dir,file),before:hash(raw),after:hash(next)});
      }
      const record=JSON.stringify(entries);
      await fs.writeFile(manifest,record);
      if(await fs.readFile(manifest,'utf8')!==record)throw Error('备份清单校验失败。');
      await apply(changes);
      if(fallback)compat=hash(record);
    }
    // Reverting a compatibility patch should not opt out of future versions.
    if(mode==='rollback')await ctx.globalState.update(skipped(x),true);
    if(mode==='restore'||mode==='manual')await ctx.globalState.update(opt(x),undo);
    if(mode==='manual'&&kind(x)==='kiro')await ctx.globalState.update(skipped(x),undefined);
    return {changed,compat};
  }finally{await fs.rmdir(lock).catch(()=>{});}
}
function registerAdapters(vscode,register,ctx){
  const w=vscode.window;
  const targets=()=> (vscode.extensions.all||[]).filter(x=>kind(x)&&x.extensionUri.scheme==='file');
  let reloadOffered=false;
  async function notify(message){
    reloadOffered=true;
    const choice=await w.showInformationMessage(message+' 重新加载窗口后生效。','重新加载');
    if(choice==='重新加载')await vscode.commands.executeCommand('workbench.action.reloadWindow');
  }
  const failed=new Map(),seen=new Set();
  // Consent is per chat extension. A successful compatibility check is only
  // valid for the combination of translator release and installed chat build.
  const adapterVersion=ctx.extension?.packageJSON?.version||require('../package.json').version;
  const checked=x=>ctx.globalState?.get(keyOf(x));
  const saveCheck=(x,compat)=>ctx.globalState.update(keyOf(x),compat?{adapterVersion,compat}:adapterVersion);
  const description=x=>x.id+' · '+x.packageJSON.version;
  const compatible=()=>targets().filter(x=>kind(x)==='kiro'&&checked(x)?.compat&&!ctx.globalState.get(skipped(x)));
  // A compatibility record is only a backup reference. Errors are window-local
  // and tied to a specific installation, version and backup, never persisted.
  const faults=new Map();
  const recoverable=()=>compatible().filter(x=>{
    const fault=faults.get(keyOf(x));
    return fault?.ready && fault.compat===checked(x).compat;
  });
  let status,rollbackStatus,visible;
  function refreshRollback(){
    const items=recoverable();
    const show=items.length>0;
    if(visible!==show){
      visible=show;
      void vscode.commands?.executeCommand?.('setContext','kiroTranslate.kiroRollbackAvailable',visible);
    }
    if(!items.length){rollbackStatus?.hide();return;}
    if(!w.createStatusBarItem)return;
    if(!rollbackStatus){
      rollbackStatus=w.createStatusBarItem(vscode.StatusBarAlignment.Right,99);
      rollbackStatus.command='kiroTranslate.rollbackKiro';
      rollbackStatus.name='回退 Kiro 翻译适配';
      rollbackStatus.text='$(discard) 回退 Kiro 翻译';
      ctx.subscriptions.push(rollbackStatus);
    }
    rollbackStatus.tooltip=items.map(description).join('\n')+'\nKiro 翻译适配出错。点击恢复本版原始聊天脚本。';
    rollbackStatus.show();
  }
  function refresh(){
    refreshRollback();
    if(!failed.size){status?.hide();return;}
    if(!w.createStatusBarItem)return;
    if(!status){
      status=w.createStatusBarItem(vscode.StatusBarAlignment.Right,100);
      status.command='kiroTranslate.retryInline';
      status.name='聊天翻译适配';
      ctx.subscriptions.push(status);
    }
    const pending=[...failed.values()];
    status.text='$(warning) 点击适配 '+(pending.length===1?pending[0].label:'('+pending.length+')');
    status.tooltip=pending.map(f=>f.label+' · '+f.reason).join('\n');
    status.show();
  }
  function notifyCompatibility(x){
    return notify('已备份 Kiro 聊天组件 '+x.packageJSON.version+'，并按兼容模式启用翻译。');
  }
  async function reportFault(x,runtime=false){
    const key=keyOf(x),compat=checked(x)?.compat;
    if(!compat||kind(x)!=='kiro'||(runtime&&faults.has(key)))return;
    const fault={key,compat,runtime};
    faults.set(key,fault);
    // A stale manifest or changed script cannot be safely restored. Check
    // before offering a button and repeat all checks on the actual restore.
    try{
      await adapt(x,ctx,'check',compat);
      fault.ready=true;
    }catch{
      if(faults.get(key)===fault)faults.delete(key);
    }
    refreshRollback();
  }
  register('kiroAdapterState',async(key,error)=>{
    if(typeof error!=='boolean'||vscode.workspace.isTrusted===false)return;
    if(!error){
      if(faults.get(key)?.runtime){faults.delete(key);refreshRollback();}
      return;
    }
    const x=compatible().find(t=>keyOf(t)===key);
    if(x)await reportFault(x,true);
  });
  async function revert(ref){
    const {key,compat}=ref;
    try{
      const x=compatible().find(t=>keyOf(t)===key&&checked(t).compat===compat);
      if(!x||faults.get(key)!==ref)throw Error('Kiro 适配已变化，已忽略旧提示。');
      await adapt(x,ctx,'rollback',compat);
      await ctx.globalState.update(key,undefined);
      faults.delete(key);
      failed.delete(key);
      seen.delete(key);
      refresh();
      await notify('已恢复 Kiro 原始聊天脚本。本版不再自动适配，聊天组件更新后会再尝试。');
    }catch(e){
      if(faults.get(key)===ref){faults.delete(key);refreshRollback();}
      void w.showErrorMessage('Kiro 翻译回退失败 · '+e.message);
    }
  }
  register('rollbackKiro',async()=>{
    const items=recoverable().map(x=>({label:description(x),ref:faults.get(keyOf(x))}));
    if(!items.length)return;
    const item=items.length===1?items[0]:await w.showQuickPick(items,{title:'选择要回退的 Kiro 聊天组件'});
    if(!item)return;
    const action='回退本版';
    if(await w.showWarningMessage('回退 Kiro 翻译适配？',{modal:true,detail:item.label+'\n恢复原始聊天脚本，仅暂停本版自动适配。可通过「启用原消息翻译按钮」重新启用。'},action)===action)
      await revert(item.ref);
  });
  async function manual(undo,retry=false){
    let item;
    try{
      const items=targets().filter(x=>!retry||failed.has(keyOf(x))).map(x=>({label:labels[kind(x)],description:description(x),x}));
      if(!items.length)throw Error('当前扩展宿主未找到聊天扩展。');
      item=retry&&items.length===1?items[0]:await w.showQuickPick(items,{title:undo?'还原聊天扩展':'选择聊天扩展'});
      if(!item)return;
      const action=undo?'还原':'备份并启用';
      if(await w.showWarningMessage(action+' · '+item.description,{modal:true,detail:item.x.extensionPath+'\n'+
        (undo?'将还原此扩展并停止自动适配。':'将修改聊天脚本，可能触发完整性提示。可用「还原聊天扩展文件」撤销。')},action)!==action)return;
      if(retry&&!failed.has(keyOf(item.x)))return;
      const {changed,compat}=await adapt(item.x,ctx,undo?'restore':'manual');
      if(undo)await ctx.globalState.update(keyOf(item.x),undefined);
      else await saveCheck(item.x,compat);
      faults.delete(keyOf(item.x));
      failed.delete(keyOf(item.x));
      refresh();
      if(changed&&compat)await notifyCompatibility(item.x);
      else if(changed)await notify('已完成。');
      else void w.showInformationMessage('当前已是最新适配。');
    }catch(e){
      const entry=item&&failed.get(keyOf(item.x));
      if(entry){entry.reason=e.message;refresh();}
      if(!undo&&item)await reportFault(item.x);
      void w.showErrorMessage('原消息适配失败 · '+e.message);
    }
  }
  register('enableInline',()=>manual(false));
  register('undoInline',()=>manual(true));
  register('retryInline',()=>manual(false,true));
  let asking=false;
  const consent=x=>'kiroTranslate.allowAuto.'+x.id.toLowerCase();
  async function scan(recheck=false){
    if(!ctx.globalState||!ctx.globalStorageUri||vscode.workspace.isTrusted===false)return;
    const settings=vscode.workspace.getConfiguration('kiroTranslate');
    const changed=[],fallbacks=[],errors=[];
    const active=targets().filter(x=>!ctx.globalState.get(opt(x))&&!ctx.globalState.get(skipped(x))&&settings.inspect(setting(x))?.globalValue!==false);
    if(asking)return;
    const fresh=active.filter(x=>ctx.globalState.get(consent(x))===undefined);
    if(fresh.length){
      asking=true;
      try{
        const allow='允许自动适配';
        const choice=await w.showWarningMessage('是否允许聊天翻译自动适配 '+fresh.map(x=>labels[kind(x)]).join('、')+'？',
          {modal:true,detail:'将备份并修改上述扩展的聊天脚本，可能触发完整性提示。Kiro 新版在脚本结构匹配时也会自动适配。Codex 和 Claude Code 仅自动适配已验证版本。可用「还原聊天扩展文件」撤销，取消后仍可手动适配。'},allow);
        for(const x of fresh)await ctx.globalState.update(consent(x),choice===allow);
      }finally{asking=false;}
      return scan(recheck);
    }
    const keys=new Set(active.filter(x=>ctx.globalState.get(consent(x))).map(keyOf));
    for(const key of seen)if(!keys.has(key)){seen.delete(key);failed.delete(key);faults.delete(key);}
    for(const key of faults.keys())if(!compatible().some(x=>keyOf(x)===key))faults.delete(key);
    refresh();
    for(const x of active){
      const key=keyOf(x);
      const prior=checked(x);
      if(!keys.has(key)||seen.has(key)||(!recheck && (prior?.adapterVersion??prior)===adapterVersion))continue;
      seen.add(key);
      try{
        const result=await adapt(x,ctx,'auto');
        await saveCheck(x,result.compat);
        faults.delete(key);
        if(result.changed&&result.compat)fallbacks.push(x);
        else if(result.changed)changed.push(labels[kind(x)]);
      }catch(e){
        if(!seen.has(key))continue;
        const label=labels[kind(x)];
        failed.set(key,{label,reason:e.message});
        refresh();
        await reportFault(x);
        errors.push(label+' · '+e.message);
      }
    }
    // Wait for the other adapters to finish before offering a window reload.
    refreshRollback();
    for(const x of fallbacks)if(checked(x)?.compat)void notifyCompatibility(x);
    if(errors.length)void w.showErrorMessage(errors.join('；'));
    if(changed.length)void notify('已备份并适配 '+changed.join('、')+'，可用「还原聊天扩展文件」分别撤销。');
  }
  if(vscode.workspace.onDidChangeConfiguration)ctx.subscriptions.push(vscode.workspace.onDidChangeConfiguration(e=>{
    if(e.affectsConfiguration('kiroTranslate'))return scan();
  }));
  if(vscode.extensions.onDidChange)ctx.subscriptions.push(vscode.extensions.onDidChange(()=>scan()));
  if(vscode.workspace.onDidGrantWorkspaceTrust)ctx.subscriptions.push(vscode.workspace.onDidGrantWorkspaceTrust(()=>scan()));
  // An already open webview can keep the old flex-shrinking renderer even
  // after the translator updated. Check the installed scripts once, including
  // a restored profile's cached "checked" flag. Never bypass consent or hashes.
  let checkedLive=false;
  return scan().then(()=>async function legacyView(){
    if(checkedLive || reloadOffered || vscode.workspace.isTrusted===false || !ctx.globalStorageUri)return;
    checkedLive=true;
    await scan(true);
    if(reloadOffered || failed.size)return;
    const actions=['重新加载'];
    if(targets().length)actions.push('重新适配');
    const choice=await w.showInformationMessage?.(
      '当前聊天仍在使用旧版翻译按钮，长译文可能被压缩。请重新加载窗口。若仍显示旧版，请在聊天扩展所在的本机或 SSH 端重新适配。',...actions);
    if(choice==='重新加载')await vscode.commands.executeCommand('workbench.action.reloadWindow');
    if(choice==='重新适配')await manual(false);
  });
}
module.exports={registerAdapters,plan,apply};
