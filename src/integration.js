'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const apps={'kiro.kiro-for-vscode':'kiro','kiro.kiroagent':'kiro','anthropic.claude-code':'claude','openai.chatgpt':'codex'};
const marker='/* KT-inline-1.3 */';
async function plan(dir,id,root,originals){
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
  const bind=x=>marker+'('+bridge+')('+x+',require("vscode"));';
  const init=x=>marker+'window.__ktButton=('+button+')('+x+')';
  const find=async(folder,test,needle)=>{
    const names=(await fs.readdir(path.join(dir,folder))).filter(n=>test.test(n));
    for(const name of names){
      const rel=path.join(folder,name);
      const file=path.join(dir,rel);
      if(!(await fs.lstat(file)).isFile()) continue;
      if((await fs.readFile(file,'utf8')).includes(needle)) return load(rel);
    }
    throw Error('没有找到兼容的聊天操作栏。');
  };
  if(app==='kiro'){
    const host=await load('dist/extension.js');
    replace(host,/getHtmlForWebview\((\w+),\w+=\{\}\)\{(?=let )/g,(s,v)=>s+bind(v));
    const ui=await find('packages/kiro-ui-agent-chat/dist/assets',/\.js$/,'kiro-turn-usage-summary-actions');
    // The native copy handler memoizes the first string for the lifetime of
    // a footer. A recycled React element must read its current props instead.
    const source=ui.next.match(/getMarkdown:(\w+),requestIds:[^{}]{0,100}\}\)\{const [^;]{0,165}"getTurnMarkdown"/);
    if(!source)throw Error('无法定位当前消息的读取函数。');
    replace(ui,/(className:"kiro-turn-usage-summary-actions",children:\[)(\w+)\.jsx\((\w+),\{getMarkdown:(\w+)\}\)/g,
      (s,start,jsx,copy,read)=>start+jsx+'.jsx("span",{ref:el=>(window.__ktButton??=('+button+')(window.vscode))(el,'+source[1]+',"kiro")}),'+s.slice(start.length));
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
function registerAdapters(vscode,register,ctx){
  const optOut='kiroTranslate.kiroRestored';
  async function run(undo,autoItem){

    const w=vscode.window;
    try {
      const items=vscode.extensions.all.filter(x=>apps[x.id.toLowerCase()] && x.extensionUri.scheme==='file')
        .map(x=>({label:x.packageJSON.displayName||x.id,description:x.id+' · '+x.packageJSON.version,x}));
      if(!items.length) throw Error('当前扩展宿主未找到可适配的聊天扩展，请确认安装位置。');
      const item=autoItem || await w.showQuickPick(items,{title:undo?'还原原消息按钮适配':'选择要添加翻译按钮的扩展'});
      if(!item) return;
      const dir=await fs.realpath(item.x.extensionPath);
      const backup=path.join(ctx.globalStorageUri.fsPath,'restore',hash(dir));
      const action=undo?'还原':'备份并启用';
      if(!autoItem && await w.showWarningMessage(action+' · '+item.description,{modal:true,detail:
        dir+'\n'+(undo?'还原备份文件。':'将修改此扩展的聊天脚本，可能触发完整性提示。升级后可能需要重新适配。可用「还原聊天扩展文件」撤销。')},action)!==action) return;
      let changes;
      if(undo){
        const entries=JSON.parse(await fs.readFile(path.join(backup,'manifest.json'),'utf8'));
        changes=await Promise.all(entries.map(async({name,before,after},i)=>{
          const file=path.resolve(dir,name);
          if(!file.startsWith(dir+path.sep) || await fs.realpath(file)!==file) throw Error('路径不匹配。');
          const raw=await fs.readFile(file,'utf8'),next=await fs.readFile(path.join(backup,i+'.orig'),'utf8');
          if(hash(raw)!==after||hash(next)!==before) throw Error('扩展已更新或备份发生变化，未覆盖。');
          return {file,raw,next};
        }));
      }else{
        changes=await plan(dir,item.x.id,ctx.extensionPath);
        if(autoItem){
          const expected=['e01b7374e339eb57e6bfa7b7a0a66e12a9905fed0d666ffbb43ebbb77540f654',
            '057b3e8807434361ca54816248536a8787b8e4dbb4be96caafebacdbd7371bc8'];
          if(changes.length!==expected.length || changes.some((c,i)=>hash(c.raw)!==expected[i]))
            throw Error('该 Kiro 构建未通过自动适配校验，未修改。');
        }
        await fs.mkdir(backup,{recursive:true});
        const entries=[];
        for(const [i,{file,raw,next}] of changes.entries()){
          await fs.writeFile(path.join(backup,i+'.orig'),raw);
          entries.push({name:path.relative(dir,file),before:hash(raw),after:hash(next)});
        }
        await fs.writeFile(path.join(backup,'manifest.json'),JSON.stringify(entries));
      }
      await apply(changes);
      if(apps[item.x.id.toLowerCase()]==='kiro')
        await ctx.globalState?.update(optOut,undo);
      const message=autoItem?'已备份并启用 Kiro 原消息翻译按钮。下次打开窗口生效，可运行「还原聊天扩展文件」撤销。':'完成。重新加载窗口后生效。';
      if(await w.showInformationMessage(message,'重新加载')==='重新加载')
        await vscode.commands.executeCommand('workbench.action.reloadWindow');
    }catch(e){void w.showErrorMessage('原消息适配失败 · '+e.message);}
  }
  register('enableInline',()=>run(false));
  register('undoInline',()=>run(true));
  async function firstInstall(){
    if(!ctx.globalState || !ctx.globalStorageUri || !vscode.extensions.all ||
       ctx.globalState.get(optOut) || vscode.workspace.isTrusted===false ||
       vscode.workspace.getConfiguration('kiroTranslate').inspect('autoEnableKiro')?.globalValue===false)return;
    const x=vscode.extensions.all.find(e=>apps[e.id.toLowerCase()]==='kiro' && e.extensionUri.scheme==='file');
    if(!x)return;
    const key='kiroTranslate.1.4.firstInstall.'+hash(x.extensionPath+'@'+x.packageJSON.version);
    if(ctx.globalState.get(key))return;
    const dir=await fs.realpath(x.extensionPath);
    const lock=path.join(ctx.globalStorageUri.fsPath,'first-install',hash('1.4@'+dir+'@'+x.packageJSON.version));
    await fs.mkdir(path.dirname(lock),{recursive:true});
    try{await fs.mkdir(lock);}catch(e){if(e.code==='EEXIST')return;throw e;}
    await ctx.globalState.update(key,true);
    const host=path.join(dir,'dist','extension.js');
    if(await fs.realpath(host)!==host)throw Error('扩展文件路径异常，未修改。');
    if((await fs.readFile(host,'utf8')).includes(marker)){
      const backup=path.join(ctx.globalStorageUri.fsPath,'restore',hash(dir));
      const manifest=path.join(backup,'manifest.json');
      const entries=JSON.parse(await fs.readFile(manifest,'utf8'));
      const originals=new Map(),current=new Map();
      const expected=['e01b7374e339eb57e6bfa7b7a0a66e12a9905fed0d666ffbb43ebbb77540f654',
        '057b3e8807434361ca54816248536a8787b8e4dbb4be96caafebacdbd7371bc8'];
      if(entries.length!==2)return;
      for(const [i,entry] of entries.entries()){
        const file=path.resolve(dir,entry.name);
        if(!file.startsWith(dir+path.sep)||await fs.realpath(file)!==file)throw Error('备份路径不匹配');
        const raw=await fs.readFile(file,'utf8'),original=await fs.readFile(path.join(backup,i+'.orig'),'utf8');
        if(hash(raw)!==entry.after||hash(original)!==entry.before||entry.before!==expected[i])
          throw Error('Kiro 脚本或备份与已验证版本不一致，未修改。');
        originals.set(file,original);current.set(file,raw);
      }
      const edits=await plan(dir,x.id,ctx.extensionPath,originals);
      if(edits.some(({file})=>!current.has(file)))throw Error('文件不匹配');
      const updated=edits.map(({file,next})=>({file,raw:current.get(file),next})).filter(c=>c.raw!==c.next);
      if(!updated.length)return;
      const nextEntries=entries.map((entry,i)=>({...entry,after:hash(edits[i].next)}));
      const oldManifest=await fs.readFile(manifest,'utf8');
      await apply([...updated,{file:manifest,raw:oldManifest,next:JSON.stringify(nextEntries)}]);
      void vscode.window.showInformationMessage('已更新原消息按钮。下次重新打开窗口生效。');
      return;
    }
    await run(false,{x});
  }
  return firstInstall().catch(e=>{void vscode.window.showErrorMessage('Kiro 自动适配失败 · '+e.message);});
}
module.exports={registerAdapters,plan,apply};
