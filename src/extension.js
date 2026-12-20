'use strict';
const vscode = require('vscode');
const { sessionOptions, connection, chooseSessionRoot } = require('./connection');
const { listReplies } = require('./sessions');
const { translateOffline, disposeOffline, warmOffline } = require('./offline');
const { htmlFor } = require('./reader');

const languages = require('./languages');
const base = 'kiroTranslate';
const viewId = base + '.reader';
const maxLength = 256 * 1024;
const { window: win, commands, workspace, env, Uri } = vscode;
const clean = value => value.replace(/[\s\u0000-\u001f]+/g, ' ').trim();
const fmt = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

function configuredOptions() {
  // Exclude workspace-folder/workspace overrides even on older forks.
  const settings = workspace.getConfiguration(base);
  function read(key) {
    const spec = settings.inspect(key);
    return spec?.globalValue ?? spec?.defaultValue ?? '';
  }
  return {
    target: Object.hasOwn(languages,read('targetLanguage')) ? read('targetLanguage') : 'zh',
    profile:['m2m','beam3','qwen4','qwen8'].includes(read('translationProfile')) && workspace.isTrusted!==false
      ?read('translationProfile'):'fast',
    pretranslate:read('pretranslate')!==false,
    position: read('buttonPosition')==='left'?'left':'right',
    sessionsRoot: read('sessionsRoot').trim() || undefined
  };
}

function editorSession(arg) {
  const uri = arg?.scheme === 'kiro-session' ? arg : arg?.uri;
  if (uri?.scheme !== 'kiro-session') return;
  if (/^\/remote\//.test(uri.path) && !env.remoteName) throw Error('云端聊天没有本地副本，请复制该回复后翻译。');
  return uri.path.match(/\/(sess_[A-Za-z0-9_-]+)\/?$/)?.[1];
}

async function sourceFor(kind, arg, ctx, config, signal) {
  if (kind === 'check') {
    const where = env.remoteName && ctx.extension?.extensionKind !== 1 ? '远端工作区' : '本机';
    return { title: '离线自检 · ' + where, text: [
      '## Signal-to-noise ratio', '',
      'The microphone records audio at a sampling rate of 16 kHz.', '',
      'The power of a discrete signal is given by', '',
      '$$P=\\frac{1}{N}\\sum_{n=0}^{N-1}|x_n|^2$$', '',
      'The sampling rate is stored in \x60sample_rate\x60.', '',
      '| Method | Time complexity |', '| --- | --- |', '| Direct | $O(N^2)$ |', '| FFT | $O(N\\log N)$ |'
    ].join('\n') };
  }
  if (kind === 'clipboard') {
    const text = await env.clipboard.readText();
    if (!text?.trim()) throw Error('剪贴板中没有文本。请用聊天回复旁的复制按钮复制全文。');
    return { text, title: '剪贴板' };
  }
  if (kind === 'codex' || kind === 'claude') {
    const peer = connection(vscode, ctx);
    const label = kind === 'codex' ? 'Codex' : 'Claude Code';
    if (peer.remote) throw Error('请在 SSH 远端安装翻译扩展，或复制回复后使用剪贴板翻译。');
    const replies = await require('./agents').agentReplies(kind, peer.workspaces, signal);
    if (!replies.length) throw Error('未找到当前项目的 ' + label + ' 本地记录，请复制回复后使用剪贴板翻译。');
    if (replies.length === 1) return replies[0];
    return (await win.showQuickPick(replies.map(item => ({
      label: clean(item.text).slice(0,115), description: fmt.format(item.timestamp), detail:item.title, item
    })), {title:'选择 ' + label + ' 回复 · 最新在前', matchOnDetail:true}))?.item;
  }
  const location = await sessionOptions(vscode, ctx, config);
  if (!location) return;
  signal.throwIfAborted();
  const { replies, activeId } = await listReplies({
    ...location, signal, storagePath: ctx.storageUri?.fsPath,
    editorId: editorSession(arg), onlyActive: kind === 'latest'
  });
  signal.throwIfAborted();
  if (!replies.length) {
    throw Error(activeId && kind === 'latest'
      ? '当前会话还没有可读取的回复。请等待回复完成，或手动选择其他回复。'
      : '未找到本工作区的 Kiro 回复。可以复制整条回复，再点“翻译剪贴板”。');
  }
  if (kind === 'latest') {
    if (activeId) {
      const match = replies.find(item => item.sessionId === activeId);
      if (!match) throw Error('未找到当前会话的回复，请手动选择。');
      return match;
    }
    if (new Set(replies.map(item => item.sessionId)).size === 1) return replies[0];
  }
  const items = replies.map(item => ({
    label: clean(item.text).replace(/^#+\s*/, '').slice(0, 115),
    description: fmt.format(item.timestamp),
    detail: (item.sessionId === activeId ? '当前会话 · ' : '') + clean(item.title).slice(0, 120), item
  }));
  if (activeId) items.sort((a, b) => Number(b.item.sessionId === activeId) - Number(a.item.sessionId === activeId));
  const choice = await win.showQuickPick(items, {
    title: '选择一条 Kiro 回复', matchOnDetail: true,
    placeHolder: !activeId ? '无法确定当前标签，请按内容或会话标题选择' : '按回复内容或会话标题搜索'
  });
  return choice?.item;
}

let activeSetup;
function activate(ctx) {
  let setup;
  function options() {
    const cfg=configuredOptions();
    if(cfg.profile.startsWith('qwen') && !setup?.ready(cfg.profile))cfg.profile='fast';
    return cfg;
  }
  const subs = ctx.subscriptions;
  const run = (id, ...args) => commands.executeCommand(id, ...args);
  const register = (key, action) => subs.push(commands.registerCommand(base + '.' + key, action));
  const assets = Uri.joinPath(ctx.extensionUri, 'dist', 'media');
  let side, panel, active;
  let snapshot = { notice: '翻译当前会话的最新回复，或选择一条历史回复。' };
  let last, currentReply, agent;
  const engineName = () => {
    const {profile,target}=options();
    if(target!=='zh'||profile==='m2m')return 'M2M100 · 离线';
    if(profile.startsWith('qwen'))return '本地 Qwen3 '+profile.slice(4)+'B / 多语';
    return (profile==='beam3'?'英中多候选':'快速英中')+' / 多语 · 离线';
  };
  const hasKiro = /kiro/i.test(env.appName) || !!vscode.extensions.getExtension('kiro.kiroAgent') || !!vscode.extensions.getExtension('kiro.kiro-for-vscode');


  function post(msg) {
    for (const target of [side, panel]) {
      if (target?.visible) Promise.resolve(target.webview.postMessage(msg)).catch(() => {});
    }
  }
  function refresh() {
    const cfg=options();
    post({ type: 'view', position:cfg.position, language:languages[cfg.target][0], ...snapshot, engine:engineName() });
  }
  function update(value) { snapshot = value; refresh(); }
  function attach(target) {
    const w = target.webview;
    w.options = { enableScripts: true, enableCommandUris: false, localResourceRoots: [assets] };
    const events = [];
    events.push(w.onDidReceiveMessage(async msg => {
      if (!msg || typeof msg.type !== 'string') return;
      if (msg.type === 'ready') return refresh();
      if (msg.type === 'model') return run(base+'.model');
      if (msg.type === 'language') return run(base+'.language');

      if (msg.type === 'stop') return active?.abort();
      if (msg.type === 'copy') {
        if (typeof msg.text !== 'string' || msg.text.length > maxLength * 4) return;
        let ok = false;
        try { await env.clipboard.writeText(msg.text); ok = true; } catch {}
        return post({ type: 'copied', ok });
      }
      if (agent && ['latest', 'pick'].includes(msg.type)) return translate(agent);
      if (['latest', 'pick', 'clipboard', 'settings'].includes(msg.type)) await run(base + '.' + msg.type);
    }));
    if (target.onDidChangeVisibility) events.push(target.onDidChangeVisibility(() => { if (target.visible) refresh(); }));
    target.onDidDispose(() => {
      events.forEach(item => item.dispose());
      if (target === side) side = undefined;
      if (target === panel) panel = undefined;
    });
    w.html = htmlFor(name => w.asWebviewUri(Uri.joinPath(assets, name)).toString(), w.cspSource);
  }
  subs.push(win.registerWebviewViewProvider(viewId, {
    resolveWebviewView(view) { side = view; attach(side); }
  }));

  async function reveal() {
    if (hasKiro) {
      try {
        await run('setContext', base + '.available', true);
        await run(viewId + '.focus');
        if (side?.visible || !win.createWebviewPanel) return;
        // A hidden or unregistered chat container can silently ignore focus.
        for(let i=0;i<12;i++){
          await new Promise(resolve=>setTimeout(resolve,50));
          if(side?.visible) return;
        }
      } catch { /* Standalone or a fork without a chat view. */ }
    }
    if (panel) panel.reveal();
    else {
      panel = win.createWebviewPanel(base + '.fallback', '聊天翻译', vscode.ViewColumn.Beside, {});
      attach(panel);
    }
  }
  function localModel(){
    const dep=vscode.extensions.getExtension('YuanhaoLiu.m2m100-418m-encoder');
    const encoder=dep&&require('node:path').join(dep.extensionPath,'encoder_model_quantized.onnx');
    return {root:ctx.extensionPath,encoder};
  }
  // Start only on an active chat host. Avoid allocating memory for idle editor windows.
  const chatIds=['kiro.kiro-for-vscode','kiro.kiroagent','openai.chatgpt','anthropic.claude-code'];
  function canWarm(){
    if(workspace.isTrusted===false)return false;
    const {profile,target}=options();
    if(!require('./memory').fits(target==='zh'?profile:'m2m'))return false;
    return win.state?.focused && require('node:os').freemem()>(target==='zh' && profile!=='m2m'?1024:2048)*1024**2 &&
      chatIds.some(id=>vscode.extensions.getExtension(id)?.isActive);
  }
  function startWhenActive(){
    if(!canWarm())return false;
    const cfg=options();
    warmOffline({...localModel(),profile:cfg.target==='zh'?cfg.profile:'m2m'});
    return true;
  }
  if(!startWhenActive()){
    const timer=setInterval(()=>{if(startWhenActive())clearInterval(timer);},3000);
    timer.unref();
    subs.push({dispose:()=>clearInterval(timer)});
  }
  if(win.onDidChangeWindowState)subs.push(win.onDidChangeWindowState(e=>{
    if(e.focused)startWhenActive();
    else pretranslator.clear();
  }));
  async function renderTranslation(doc,cfg,signal,onProgress,emit){
    let first=true;
    const onDelta=emit?delta=>{
      if(signal.aborted)return;
      if(first){delta.html=doc.skeleton(delta.initial);delete delta.initial;first=false;}
      emit(delta);
    }:undefined;
    const values=await translateOffline(doc.texts,{...localModel(),target:cfg.target,profile:cfg.profile,signal,onProgress,onDelta,
      onFallback:reason=>{cfg.fallback=reason||true;}});
    return doc.render(values);
  }

  const pretranslator=require('./pretranslate').createPretranslator({
    prepare:(text,target)=>require('./markdown').prepare(text,target),
    translate:translateOffline,model:localModel,label:cfg=>languages[cfg.target][0],
    allow:cfg=>workspace.isTrusted===true && win.state?.focused!==false &&
      require('./memory').fits('fast') && require('./memory').available()>768
  });
  setup=activeSetup=require('./model-setup').createSetup(vscode,ctx,()=>configuredOptions().profile,()=>{
    pretranslator.clear();
    refresh();
  });
  subs.push(setup);
  register('model',setup.choose);
  register('installModel',setup.retry);
  if(workspace.onDidGrantWorkspaceTrust)subs.push(workspace.onDidGrantWorkspaceTrust(()=>{void setup.sync();refresh();}));
  void setup.sync(false,true);
  async function inline(text,emit,signal=new AbortController().signal,background=false){
    const cfg=options();
    if(background)return pretranslator.prefetch(text,cfg,signal);
    if (text===undefined) return {position:cfg.position, language:languages[cfg.target][0],
      pretranslate:cfg.pretranslate && cfg.target==='zh' && workspace.isTrusted===true,relay:true};
    if (typeof text!=='string' || !text.trim() || text.length>maxLength) throw Error('消息为空或超过 256 Ki 字符。');
    return pretranslator.read(text,cfg,emit,signal);
  }
  const relay=require('./relay').createRelay(inline);
  subs.push(relay,{dispose:pretranslator.clear});
  // Older bridges do not send a layout revision. Keep their translations
  // working while the host checks whether the running view needs a reload.
  let adapters;
  register('inline',(text,layout)=>{
    if(layout!=='flow-2')void adapters?.then(check=>check()).catch(()=>{});
    return inline(text??undefined);
  });
  register('openInline',(text,bg)=>relay.open(text,bg===true));
  register('pollInline',relay.poll);
  adapters=require('./integration').registerAdapters(vscode,register,ctx);
  async function translate(kind, arg) {
    active?.abort();
    const job = active = new AbortController();
    const { signal } = job;
    const before = last || { notice: '选择一条回复开始翻译。' };
    let displayed;

    try {
      const cfg = options();
      if (kind === 'check') {cfg.target='zh';cfg.profile='fast';}
      const reply = kind === 'again' ? arg : await sourceFor(kind, arg, ctx, cfg, signal);
      signal.throwIfAborted();
      if (!reply) return update(snapshot);
      if (reply.text.length > maxLength) throw Error('回复超过 256 Ki 个字符，请分段复制后翻译。');
      const { prepare } = require('./markdown');
      const doc = prepare(reply.text,cfg.target);
      const title = clean(reply.title).slice(0, 100) + (reply.timestamp ? ' · ' + fmt.format(reply.timestamp) : '');
      if (kind !== 'again') agent = ['codex','claude'].includes(kind) ? kind : undefined;
      currentReply = kind === 'check' ? undefined : reply;
      displayed = { title, source: doc.render(), engine: kind==='check'?'快速英中 / 多语 · 离线':engineName() };
      if (displayed.source.length > 8 * 1024 * 1024) throw Error('回复排版过大，请分段复制后翻译。');
      await reveal();
      signal.throwIfAborted();
      if (!doc.texts.length) return update(last={...displayed,zh:displayed.source,notice:'没有可翻译的正文。已保留原内容。'});
      const pending = { ...displayed, busy: true, notice: '正在离线翻译…' };
      update(pending);
      const onProgress = (done, total) => {
        if (job === active && !signal.aborted) post({ type: 'progress', done, total });
      };
      const zh = await renderTranslation(doc, cfg, signal, onProgress,delta=>{
        if(job===active&&!signal.aborted)post({type:'delta',...delta});
      });
      if (kind === 'check') {
        if (!/麦克风/.test(zh) || !zh.includes('<code>sample_rate</code>') || (zh.match(/class="katex"/g) || []).length !== 3) {
          throw Error('自检未通过，请检查模型及公式资源。');
        }
        displayed.notice = '模型、代码和 3 个公式自检通过。未读取聊天或请求外部服务。';
      }
      if(cfg.fallback==='memory')displayed.notice='可用内存偏低，已自动切换到快速英中模型。';
      else if(cfg.fallback)displayed.notice='本地大模型不可用，已改用内置模型。';
      update(last = { ...displayed, zh });
    } catch (error) {
      if (active !== job) return;
      if (signal.aborted) return update({ ...(displayed || before), notice: '已取消翻译。' });
      if (!displayed) { currentReply = undefined; await reveal(); }
      if (active === job) update({ ...displayed, failed: true, notice: error.message || '翻译失败，请重试。' });
    } finally { if (active === job) active = undefined; }
  }
  for (const kind of ['latest', 'pick', 'clipboard', 'check', 'codex', 'claude']) register(kind, arg => translate(kind, arg));
  register('language', async () => {
    const item = await win.showQuickPick(Object.entries(languages).map(([id,[label]])=>({
      id,label,description:options().target===id?'当前目标语言':''
    })),{title:'翻译为'});
    if(!item) return;
    await workspace.getConfiguration(base).update('targetLanguage',item.id,vscode.ConfigurationTarget.Global);
    refresh();
    if(currentReply) return translate('again',currentReply);
  });
  register('folder', async () => {
    try {
      const root = await chooseSessionRoot(vscode, ctx, connection(vscode, ctx));
      if (root) void win.showInformationMessage('已保存此 SSH 工作区的会话目录。');
    } catch (e) { void win.showErrorMessage(e.message); }
  });
  register('settings', () => run('workbench.action.openSettings', '@ext:YuanhaoLiu.kiro-chat-translator'));
  subs.push(workspace.onDidChangeConfiguration(e => {
    if (!e.affectsConfiguration(base)) return;
    void setup.sync();

    active?.abort();
    pretranslator.clear();
    refresh();
  }));
  subs.push({ dispose() { active?.abort(); panel?.dispose(); disposeOffline(); } });
  return {streamInline:inline,prefetchInline:(text,signal)=>inline(text,undefined,signal,true)};
}

function deactivate(){
  activeSetup?.dispose();
  activeSetup=undefined;
  disposeOffline();
}
module.exports = { activate, deactivate };

