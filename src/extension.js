'use strict';
const vscode = require('vscode');
const { sessionOptions, connection, chooseSessionRoot } = require('./connection');
const { listReplies } = require('./sessions');
const { translateOffline, disposeOffline } = require('./offline');
const { service, translateCompatible } = require('./engine');
const { translateWithContext } = require('./context');
const { htmlFor } = require('./reader');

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
    compatible: read('provider') === 'compatible',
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
    if (!text?.trim()) throw Error('剪贴板中没有文本。请用 Kiro 回复旁的复制按钮复制全文。');
    return { text, title: '剪贴板' };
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
  let last;
  const engineName = () => options().compatible ? '自选模型' : '离线英译中';
  const hasKiro = /kiro/i.test(env.appName) || !!vscode.extensions.getExtension('kiro.kiroAgent');
  const accepted = new Set();

  function post(msg) {
    for (const target of [side, panel]) {
      if (target?.visible) Promise.resolve(target.webview.postMessage(msg)).catch(() => {});
    }
  }
  function refresh() { post({ type: 'view', engine: engineName(), ...snapshot }); }
  function update(value) { snapshot = value; refresh(); }
  function attach(target) {
    const w = target.webview;
    w.options = { enableScripts: true, enableCommandUris: false, localResourceRoots: [assets] };
    const events = [];
    events.push(w.onDidReceiveMessage(async msg => {
      if (!msg || typeof msg.type !== 'string') return;
      if (msg.type === 'ready') return refresh();
      if (msg.type === 'stop') return active?.abort();
      if (msg.type === 'copy') {
        if (typeof msg.text !== 'string' || msg.text.length > maxLength * 4) return;
        let ok = false;
        try { await env.clipboard.writeText(msg.text); ok = true; } catch {}
        return post({ type: 'copied', ok });
      }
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
        return; // resolveWebviewView may run later. The ready message replays snapshot.
      } catch { /* Standalone or a fork without a chat view. */ }
    }
    if (panel) panel.reveal();
    else {
      panel = win.createWebviewPanel(base + '.fallback', 'Kiro 中文翻译', vscode.ViewColumn.Beside, {});
      attach(panel);
    }
  }
  async function translate(kind, arg) {
    active?.abort();
    const job = active = new AbortController();
    const { signal } = job;
    const before = last || { notice: '选择一条回复开始翻译。' };
    let displayed;
    try {
      const cfg = options();
      if (kind === 'check') cfg.compatible = false;
      const reply = await sourceFor(kind, arg, ctx, cfg, signal);
      signal.throwIfAborted();
      if (!reply) return update(before);
      if (reply.text.length > maxLength) throw Error('回复超过 256 Ki 个字符，请分段复制后翻译。');
      const { prepare } = require('./markdown');
      const doc = prepare(reply.text);
      const title = clean(reply.title).slice(0, 100) + (reply.timestamp ? ' · ' + fmt.format(reply.timestamp) : '');
      displayed = { title, source: doc.render(), engine: cfg.compatible ? '自选模型' : '离线英译中' };
      if (displayed.source.length > 8 * 1024 * 1024) throw Error('回复排版过大，请分段复制后翻译。');
      await reveal();
      signal.throwIfAborted();
      if (!doc.texts.length || (!cfg.compatible && !doc.texts.some(t => /[a-z]{2}/i.test(t)))) {
        const foreign = doc.texts.length && doc.texts.some(t => /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Cyrillic}]/u.test(t));
        return update(last = { ...displayed, zh: displayed.source, notice: foreign ?
          '内置模型仅支持英文。可在翻译设置中选择其他模型。' : '没有需要翻译的英文正文，已保留原内容。' });
      }
      const pending = { ...displayed, busy: true, notice: cfg.compatible ? '准备翻译…' : '正在离线翻译…' };
      update(pending);
      const onProgress = (done, total) => {
        if (job === active && !signal.aborted) post({ type: 'progress', done, total });
      };
      let zh;
      if (cfg.compatible) {
        const config = service(cfg.endpoint, cfg.model);
        if (!accepted.has(config.url)) {
          const answer = await win.showWarningMessage('允许将本次及本窗口后续选中的正文发送到翻译接口？', {
            modal: true,
            detail: config.url + '\n正文可能含有内部信息。请确认该接口可以接收这些内容。关闭窗口后需要重新确认。'
          }, '允许发送');
          signal.throwIfAborted();
          if (answer !== '允许发送') return update({ ...displayed, notice: '已取消，未发送正文。' });
          accepted.add(config.url);
        }
        const token = await ctx.secrets.get(config.keyId);
        signal.throwIfAborted();
        const segments = await translateCompatible(doc.texts, { config, token, signal, onProgress });
        zh = doc.render(segments);
      } else {
        const offline = texts => translateOffline(texts, { root: ctx.extensionPath, signal, onProgress });
        zh = (await translateWithContext(doc, offline, { signal })).html;
      }
      signal.throwIfAborted();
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
      if (!displayed) await reveal();
      if (active === job) update({ ...displayed, failed: true, notice: error.message || '翻译失败，请重试。' });
    } finally { if (active === job) active = undefined; }
  }
  for (const kind of ['latest', 'pick', 'clipboard', 'check']) register(kind, arg => translate(kind, arg));
  register('folder', async () => {
    try {
      const root = await chooseSessionRoot(vscode, ctx, connection(vscode, ctx));
      if (root) void win.showInformationMessage('已保存此 SSH 工作区的会话目录。');
    } catch (e) { void win.showErrorMessage(e.message); }
  });
  register('settings', () => run('workbench.action.openSettings', '@ext:YuanhaoLiu.kiro-chat-translator'));
  register('key', async () => {
    try {
      const cfg = options();
      const target = service(cfg.endpoint, cfg.model);
      const token = await win.showInputBox({
        title: '设置翻译密钥', prompt: target.url + '  ·  提交空值可清除该接口的密钥',
        password: true, ignoreFocusOut: true
      });
      if (token === undefined) return;
      if (token.trim()) await ctx.secrets.store(target.keyId, token.trim());
      else await ctx.secrets.delete(target.keyId);
      void win.showInformationMessage(token.trim() ? '翻译密钥已保存。' : '翻译密钥已清除。');
    } catch { void win.showErrorMessage('请检查接口地址和系统密钥存储是否可用。'); }
  });
  subs.push(workspace.onDidChangeConfiguration(e => {
    if (!e.affectsConfiguration(base)) return;
    accepted.clear();
    active?.abort();
    if (!snapshot.engine) refresh();
  }));
  subs.push({ dispose() { active?.abort(); panel?.dispose(); disposeOffline(); } });
}

module.exports = { activate, deactivate: disposeOffline };

