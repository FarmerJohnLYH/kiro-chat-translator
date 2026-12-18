'use strict';
const path = require('node:path');

// Workspace extensions receive the Linux filesystem directly. In a window
// running this extension on Windows only, preserve POSIX paths and authority.
function connection(vscode, ctx) {
  const folders = (vscode.workspace.workspaceFolders || []).map(f => f.uri);
  const ssh = !!vscode.env.remoteName;
  const local = ssh && ctx.extension?.extensionKind === (vscode.ExtensionKind?.UI ?? 1);
  const anchor = folders[0];
  if (local && (!anchor || !anchor.authority || anchor.scheme !== 'vscode-remote' ||
      folders.some(uri => uri.authority !== anchor.authority || uri.scheme !== anchor.scheme))) {
    throw Error('请先在 SSH 窗口中打开一个 Linux 项目文件夹，或使用剪贴板翻译。');
  }
  return {
    workspaces: folders.map(uri => local ? uri.path : uri.fsPath),
    remote: local ? { fs: vscode.workspace.fs, uri: anchor } : undefined,
    key: local ? 'kiroTranslate.folder.' + anchor.authority : undefined
  };
}

async function chooseSessionRoot(vscode, ctx, peer) {
  if (!peer.remote) {
    await vscode.commands.executeCommand('workbench.action.openSettings', 'kiroTranslate.sessionsRoot');
    return;
  }
  const { uri, fs } = peer.remote;
  const old = ctx.workspaceState.get(peer.key);
  const root = await vscode.window.showInputBox({
    title: 'SSH · 虚拟机上的 Kiro 会话目录',
    prompt: '在本机离线翻译，通过现有 SSH 读取回复。请填写远端 .kiro/sessions 的完整路径，仅需为本工作区设置一次。',
    value: old || '', placeHolder: '/home/user/.kiro/sessions',
    validateInput(raw) {
      const p = raw.trim();
      return !p.startsWith('/') || p.includes('\0') || p === '/' || p.split('/').includes('..')
        ? '请使用 Linux 绝对路径，如 /home/user/.kiro/sessions' : undefined;
    }
  });
  if (root === undefined) return;
  const value = path.posix.normalize(root.trim());
  const stat = await fs.stat(uri.with({ path: value, fragment:'', query:'' })).catch(() => undefined);
  if (stat?.type !== 2) throw Error('未找到该 SSH 目录，请检查当前登录用户、路径和权限。');
  await ctx.workspaceState.update(peer.key, value);
  return value;
}

async function sessionOptions(vscode, ctx, settings) {
  const peer = connection(vscode, ctx);
  if (peer.remote) {
    const sessionsRoot = ctx.workspaceState.get(peer.key) || await chooseSessionRoot(vscode, ctx, peer);
    if (!sessionsRoot) return;
    return { ...peer, sessionsRoot };
  }
  if (settings.sessionsRoot && !path.isAbsolute(settings.sessionsRoot)) throw Error('请为扩展宿主设置会话目录的绝对路径。');
  return { ...peer, sessionsRoot:settings.sessionsRoot };
}

module.exports = { connection, chooseSessionRoot, sessionOptions };
