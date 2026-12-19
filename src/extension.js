'use strict';
const vscode = require('vscode');
const { sessionOptions, connection, chooseSessionRoot } = require('./connection');
const { listReplies } = require('./sessions');
const { translateOffline, disposeOffline } = require('./offline');
const { translateCompatible } = require('./engine');
const { lookup, resolveModel } = require('./models');
const { modelUI } = require('./picker');
const { translateWithContext } = require('./context');
const { htmlFor } = require('./reader');

const languages = require('./languages');
const base = 'kiroTranslate';
const viewId = base + '.reader';
const maxLength = 256 * 1024;
const { window: win, commands, workspace, env, Uri } = vscode;
const clean = value => value.replace(/[\s\u0000-\u001f]+/g, ' ').trim();
const fmt = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

function options() {
  // Exclude workspace-folder/workspace overrides even on older forks.
  const settings = workspace.getConfiguration(base);
  function read(key) {
    const spec = settings.inspect(key);
    return spec?.globalValue ?? spec?.defaultValue ?? '';
  }
  return {
    target: Object.hasOwn(languages,read('targetLanguage')) ? read('targetLanguage') : 'zh',
    position: read('buttonPosition')==='left'?'left':'right',
    provider: read('provider') || 'offline',
    localEndpoint: read('localEndpoint'), ollamaEndpoint: read('ollamaEndpoint'),
    ollamaModel: read('ollamaModel') || 'qwen3:1.7b',
    sessionsRoot: read('sessionsRoot').trim() || undefined,
    endpoint: read('endpoint'), model: read('model')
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

function activate(ctx) {
  const subs = ctx.subscriptions;
  const run = (id, ...args) => commands.executeCommand(id, ...args);
  const register = (key, action) => subs.push(commands.registerCommand(base + '.' + key, action));
  const assets = Uri.joinPath(ctx.extensionUri, 'dist', 'media');
  let side, panel, active;
  let snapshot = { notice: '翻译当前会话的最新回复，或选择一条历史回复。' };
  let last, currentReply, agent;
  const ui = modelUI(vscode,ctx,options);
  const engineName = () => {
    try { return lookup(options().provider).label; } catch { return '选择模型'; }
  };
  const hasKiro = /kiro/i.test(env.appName) || !!vscode.extensions.getExtension('kiro.kiroAgent') || !!vscode.extensions.getExtension('kiro.kiro-for-vscode');
  const accepted = new Set();

  function post(msg) {
    for (const target of [side, panel]) {
      if (target?.visible) Promise.resolve(target.webview.postMessage(msg)).catch(() => {});
    }
  }
  function refresh() {
    const cfg=options();
    post({ type: 'view', engine: engineName(), position:cfg.position, language:languages[cfg.target][0], ...snapshot });
  }
  function update(value) { snapshot = value; refresh(); }
  function attach(target) {
    const w = target.webview;
    w.options = { enableScripts: true, enableCommandUris: false, localResourceRoots: [assets] };
    const events = [];
    events.push(w.onDidReceiveMessage(async msg => {
      if (!msg || typeof msg.type !== 'string') return;
      if (msg.type === 'ready') return refresh();
      if (msg.type === 'language') return run(base+'.language');
      if (msg.type === 'models') return chooseModel(true);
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
  async function renderTranslation(doc,cfg,config,signal,onProgress=()=>{}) {
      const builtin=config.id==='offline';
      if (builtin && cfg.target!=='zh') throw Error('内置模型仅支持译为简体中文，请在「选择翻译模型」中选择多语模型。');
      if (builtin && doc.texts.some(t=>/[\p{Script=Arabic}\p{Script=Cyrillic}\p{Script=Hangul}\p{Script=Thai}\p{Script=Hiragana}\p{Script=Katakana}]/iu.test(t))) {
        throw Error('检测到内置模型不支持的语言，请通过「选择翻译模型」切换到多语模型。');
      }
      let zh;
      if (!builtin) {
        if (!accepted.has(config.fingerprint)) {
          const where = env.remoteName && ctx.extension?.extensionKind !== 1 ? 'SSH 远端' : '本机';
          const answer = await win.showWarningMessage('允许将所选回复正文发送到此翻译服务？', {
            modal: true,
            detail: config.label + ' · ' + config.model + '\n' + config.url + '\n' +
              (config.loopback ? '回环地址指向' + where + '。请确认服务可信且没有转发到外网。' : '在线服务可能计费。请确认允许发送内部信息。') +
              '本窗口中选择相同模型后续不再询问。'
          }, '允许发送');
          signal.throwIfAborted();
          if (answer !== '允许发送') throw Error('已取消，未发送正文。');
          accepted.add(config.fingerprint);
        }
        const token = await ui.tokenFor(config);
        signal.throwIfAborted();
        if (config.needsKey && !token) throw Error('未设置密钥，未发送正文。');
        const external = texts => translateCompatible(texts, {config,token,signal,onProgress});
        zh = cfg.target==='zh' ? (await translateWithContext(doc, external, {signal,retryOnError:false})).html
          : doc.render(await external(doc.texts));
      } else {
        const offline = texts => translateOffline(texts, { root: ctx.extensionPath, signal, onProgress });
        zh = (await translateWithContext(doc, offline, { signal })).html;
      }
      signal.throwIfAborted();
      return zh;
  }

  register('inline', async (text) => {
    const cfg=options();
    if (text===undefined) return {position:cfg.position, language:languages[cfg.target][0]};
    if (typeof text!=='string' || !text.trim() || text.length>maxLength) throw Error('消息为空或超过 256 Ki 字符。');
    const config={...resolveModel(cfg.provider,cfg),target:cfg.target};
    const doc=require('./markdown').prepare(text,cfg.target);
    if(!doc.texts.length) throw Error('没有需要翻译的正文。');
    const html=await renderTranslation(doc,cfg,config,new AbortController().signal);
    return {html,language:languages[cfg.target][0]};
  });
  require('./integration').registerAdapters(vscode,register,ctx);
  async function translate(kind, arg) {
    active?.abort();
    const job = active = new AbortController();
    const { signal } = job;
    const before = last || { notice: '选择一条回复开始翻译。' };
    let displayed;

    try {
      const cfg = options();
      if (kind === 'check') { cfg.provider = 'offline'; cfg.target='zh'; }
      const config = {...resolveModel(cfg.provider,cfg),target:cfg.target};
      const builtin = config.id === 'offline';
      const reply = kind === 'again' ? arg : await sourceFor(kind, arg, ctx, cfg, signal);
      signal.throwIfAborted();
      if (!reply) return update(snapshot);
      if (reply.text.length > maxLength) throw Error('回复超过 256 Ki 个字符，请分段复制后翻译。');
      const { prepare } = require('./markdown');
      const doc = prepare(reply.text,cfg.target);
      const title = clean(reply.title).slice(0, 100) + (reply.timestamp ? ' · ' + fmt.format(reply.timestamp) : '');
      if (kind !== 'again') agent = ['codex','claude'].includes(kind) ? kind : undefined;
      currentReply = kind === 'check' ? undefined : reply;
      displayed = { title, source: doc.render(), engine: config.label };
      if (displayed.source.length > 8 * 1024 * 1024) throw Error('回复排版过大，请分段复制后翻译。');
      await reveal();
      signal.throwIfAborted();
      if (!doc.texts.length) return update(last={...displayed,zh:displayed.source,notice:'没有可翻译的正文。已保留原内容。'});
      const pending = { ...displayed, busy: true, notice: builtin ? '正在离线翻译…' : '准备翻译…' };
      update(pending);
      const onProgress = (done, total) => {
        if (job === active && !signal.aborted) post({ type: 'progress', done, total });
      };
      const zh = await renderTranslation(doc, cfg, config, signal, onProgress);
      if (kind === 'check') {
        if (!/麦克风/.test(zh) || !zh.includes('<code>sample_rate</code>') || (zh.match(/class="katex"/g) || []).length !== 3) {
          throw Error('自检未通过，请检查模型及公式资源。');
        }
        displayed.notice = '模型、代码和 3 个公式自检通过。未读取聊天或请求外部服务。';
      }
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
    })),{title:'翻译为 · 内置模型仅支持译为简体中文'});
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
  async function chooseModel(fromView) {
    const reply = fromView && currentReply;
    try {
      if (!await ui.select(!!reply)) return;
      if (reply && reply === currentReply) return translate('again',reply);
      if (snapshot.source) update({...snapshot, notice:'模型已切换，下次翻译生效。上方显示当前译文来源。'});
      else refresh();
    } catch (e) { void win.showErrorMessage(e.message); }
  }
  register('models', () => chooseModel(false));
  register('benchmark', async () => {
    try { await ui.benchmark(); } catch (e) { void win.showErrorMessage(e.message); }
  });
  register('key', async () => {
    try {
      const cfg = options();
      await ui.editToken(resolveModel(cfg.provider,cfg));
    } catch { void win.showErrorMessage('请检查接口地址和系统密钥存储是否可用。'); }
  });
  subs.push(workspace.onDidChangeConfiguration(e => {
    if (!e.affectsConfiguration(base)) return;
    accepted.clear();
    ui.abort();
    active?.abort();
    refresh();
  }));
  subs.push({ dispose() { active?.abort(); panel?.dispose(); disposeOffline(); } });
}

module.exports = { activate, deactivate: disposeOffline };

