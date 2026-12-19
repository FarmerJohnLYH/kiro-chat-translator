'use strict';

const { createHash } = require('node:crypto');
const { constants, promises: fs } = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const KiB = 1024;
const validSession = id => typeof id === 'string' && /^sess_[a-zA-Z0-9_-]{1,128}$/.test(id);
const hash = key => createHash('sha256').update(key).digest('hex').slice(0, 16);

// Kiro IDE 1.7 uses path-normalized, order-independent workspace hashes.
// Both the bucket and session.json must match. Never look up unrelated projects
// by modification time, even if this window has no folder or uses Remote-SSH.
function workspaceKey(paths) {
  if (!Array.isArray(paths)) return;
  const keys = [];
  for (const folder of paths) {
    if (typeof folder !== 'string' || !folder || folder.includes('\0')) return;
    const windows = /^(?:[a-z]:[/\\]|[/\\]{2}[^/\\])/i.test(folder);
    if (!windows && !folder.startsWith('/')) return;
    const absolute = folder.replace(/\\/g, '/');
    let normalized = path.posix.normalize(absolute);
    if (windows && absolute.startsWith('//')) normalized = '/' + normalized;
    if (!/^(?:[a-z]:)?\/$/i.test(normalized)) normalized = normalized.replace(/\/+$/, '');
    keys.push(windows ? normalized.toLowerCase() : normalized);
  }
  return keys.sort().join('\0');
}

function defaultRoot() {
  const home = os.homedir();
  const custom = process.env.KIRO_HOME?.trim();
  return path.join(custom && path.isAbsolute(custom) ? custom : path.join(home, '.kiro'), 'sessions');
}

async function focusedSession(storagePath) {
  if (!storagePath) return;
  let db;
  try {
    const file = path.join(path.dirname(storagePath), 'state.vscdb');
    if (!(await fs.lstat(file)).isFile()) return;
    // Avoid a hard dependency on node:sqlite in older hosts and bundlers.
    const sqlite = process.getBuiltinModule?.('node:sqlite');
    if (!sqlite) return;
    db = new sqlite.DatabaseSync(file, { readOnly: true });
    const row = db.prepare(
      "SELECT value FROM ItemTable WHERE key COLLATE NOCASE IN ('kiro.kiroagent','kiro.kiro-for-vscode') AND length(value) <= 2097152"
    ).get();
    if (!row) return;
    const value = typeof row.value === 'string' ? row.value : Buffer.from(row.value).toString('utf8');
    const state = JSON.parse(value);
    const id = state['sessionPanels.focused'];
    if (validSession(id)) return id;
  } catch {
    // Remote hosts can lack the local state DB. The caller offers a picker.
  } finally {
    db?.close();
  }
}

async function readBounded(filename, limit, tail = false) {
  const file = await fs.open(filename, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || (!tail && stat.size > limit)) return '';
    const offset = Math.max(0, stat.size - limit);
    const bytes = Buffer.allocUnsafe(stat.size - offset);
    let used = 0;
    while (used < bytes.length) {
      const { bytesRead } = await file.read(bytes, used, bytes.length - used, offset + used);
      if (!bytesRead) break;
      used += bytesRead;
    }
    const data = bytes.subarray(0, used);
    // A truncated first row can contain part of a multibyte character.
    const start = offset ? data.indexOf(10) + 1 : 0;
    if (offset && !start) return '';
    return data.toString('utf8', start);
  } finally {
    await file.close();
  }
}

function parseRows(jsonl, session, mtime) {
  const messages = [];
  const positions = new Map();
  let boundary = 0;
  for (const line of jsonl.split('\n')) {
    if (!line.trim()) continue;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue; // Kiro may be appending the final row right now.
    }
    const p = row?.payload;
    if (!p || p.subExecutionId || p._meta?.kiro?.agentSubtaskId ||
        typeof row.id !== 'string' || !row.id || row.id.length > 256) continue;
    if (p.type === 'tombstone' && p.kind === 'checkpoint_revert') {
      // If the target predates the bounded tail, all prior rows may be stale.
      messages.length = Math.min(positions.get(p.effectiveFromMessageId) ?? 0, messages.length);
      boundary++;
      continue;
    }
    positions.set(row.id, messages.length);
    if (['user', 'turn_start', 'turn_end'].includes(p.type)) boundary++;
    // The operation field is optional on migrated messages. Never translate
    // thoughts, summaries, raw tool/print output, or the user's questions.
    if (p.type !== 'assistant' || (p.operationType !== undefined && p.operationType !== 'Say') ||
        typeof p.content !== 'string' || !p.content) continue;
    const timestamp = typeof row.timestamp === 'number' ? row.timestamp : Date.parse(row.timestamp);
    messages.push({
      boundary, id: row.id, execution: p.executionId || p.turnId,
      response: p.responseMessageId, text: p.content,
      timestamp: Number.isFinite(timestamp) ? timestamp : Math.trunc(mtime)
    });
  }

  const title = typeof session.title === 'string' && session.title.trim() || session.id;
  const replies = [];
  let previous;
  for (const [index, message] of messages.entries()) {
    if (positions.get(message.id) !== index) continue;
    if (message.execution && message.execution === previous?.execution &&
        message.boundary === previous.boundary) {
      // A single response can split an inline formula or fenced block across
      // chunks. Independent responses in the same turn are separate paragraphs.
      const sameResponse = message.response && message.response === previous.response;
      const reply = replies.at(-1);
      reply.text += (sameResponse ? '' : '\n\n') + message.text;
      reply.timestamp = message.timestamp;
    } else {
      replies.push({
        id: session.id + ':' + message.id, sessionId: session.id, title,
        text: message.text, timestamp: message.timestamp
      });
    }
    previous = message;
  }
  return replies.filter(r => r.text.trim() && r.text.length <= 256 * KiB).slice(-24).reverse();
}

// When the VSIX is installed only on the UI side of an SSH window, reuse
// the editor's existing connection. No second SSH session or credentials.
// A remote URI never goes through Windows path.join or a local readFile.
function remoteIO({ fs: vfs, uri }) {
  const address = remotePath => uri.with({ path: remotePath, query: '', fragment: '' });
  let budget = 24 * 1024 * KiB;
  let tooLarge = false;
  return {
    join: path.posix.join,
    get tooLarge() { return tooLarge; },
    async lstat(file) {
      const stat = await vfs.stat(address(file));
      // FileType.SymbolicLink is a bit flag. Require the exact plain type.
      return { isDirectory: () => stat.type === 2, isFile: () => stat.type === 1,
        size: stat.size, mtimeMs: stat.mtime };
    },
    async opendir(folder) {
      const items = await vfs.readDirectory(address(folder));
      return items.slice(0, 128).map(([name, type]) => ({ name, isDirectory: () => type === 2 }));
    },
    async read(filename, limit, tail = false) {
      const ref = address(filename);
      const stat = await vfs.stat(ref);
      if (stat.type !== 1) return '';
      // workspace.fs does not offer range reads. Prefer workspace installation
      // for very large transcripts, where native reads are tail-bounded.
      if (!Number.isSafeInteger(stat.size) || stat.size < 0 || stat.size > budget ||
          stat.size > (tail ? 16 * 1024 * KiB : limit)) { tooLarge = true; return ''; }
      budget -= stat.size;
      const full = Buffer.from(await vfs.readFile(ref));
      if (full.length <= limit) return full.toString('utf8');
      if (!tail) return '';
      const start = full.indexOf(10, full.length - limit);
      return start < 0 ? '' : full.toString('utf8', start + 1);
    }
  };
}
const localIO = { join: path.join, lstat: fs.lstat, opendir: fs.opendir, read: readBounded };

async function candidates(bucket, activeId, allowHistory, io) {
  if (!(await io.lstat(bucket)).isDirectory()) return [];
  const ids = new Set(activeId ? [activeId] : []);
  if (allowHistory) {
    const dir = await io.opendir(bucket);
    let visited = 0;
    for await (const entry of dir) {
      if (entry.isDirectory() && validSession(entry.name)) ids.add(entry.name);
      if (++visited >= 512) break;
    }
  }
  const files = [];
  const all = Array.from(ids);
  for (let i = 0; i < all.length; i += 16) {
    await Promise.all(all.slice(i, i + 16).map(async id => {
      try {
        const dir = io.join(bucket, id);
        if (!(await io.lstat(dir)).isDirectory()) return;
        const log = io.join(dir, 'messages.jsonl');
        const stat = await io.lstat(log);
        if (stat.isFile() && stat.size) files.push({ id, dir, log, mtime: stat.mtimeMs });
      } catch {
        // Empty or removed session.
      }
    }));
  }
  return files.sort((a, b) =>
    Number(b.id === activeId) - Number(a.id === activeId) || b.mtime - a.mtime
  ).slice(0, 32);
}

/** Return only original, visible assistant Markdown. Never update Kiro's store. */
async function listReplies({ workspaces = [], storagePath, sessionsRoot, editorId, onlyActive = false, remote, signal } = {}) {
  const activeId = validSession(editorId) ? editorId : await focusedSession(storagePath);
  const key = workspaceKey(workspaces);
  if (key === undefined || (!key && !activeId)) return { replies: [], activeId };
  if (remote && (!sessionsRoot || !path.posix.isAbsolute(sessionsRoot))) throw Error('请指定虚拟机上的会话目录。');
  const io = remote ? remoteIO(remote) : localIO;
  const root = sessionsRoot || defaultRoot();
  const bucket = io.join(root, key ? hash(key) : '_global');
  const history = !!key && !(onlyActive && activeId);
  const files = await candidates(bucket, activeId, history, io).catch(error => {
    if (remote && error.code !== 'FileNotFound') throw Error('读取 SSH 会话失败。请检查连接，或重新选择远端会话目录。');
    return [];
  });
  const found = new Map();
  let logsRead = 0;
  for (const file of files) {
    signal?.throwIfAborted();
    try {
      const metadata = io.join(file.dir, 'session.json');
      if (!(await io.lstat(metadata)).isFile()) continue;
      const session = JSON.parse(await io.read(metadata, 256 * KiB));
      if (session.id !== file.id || workspaceKey(session.workspacePaths) !== key ||
          session.createdReason === 'subagent' ||
          session._meta?.kiro?.serverSession?.role === 'subagent' ||
          session.executionTarget?.kind === 'cloud-sandbox') continue;
      const size = file.id === activeId ? 2048 * KiB : 512 * KiB;
      const rows = await io.read(file.log, size, true);
      for (const reply of parseRows(rows, session, file.mtime)) {
        if (!found.has(reply.id)) found.set(reply.id, reply);
      }
      if (++logsRead >= 12 || found.size >= 96) break;
    } catch {
      // A partial/corrupt or locked session must not block other candidates.
    }
  }
  if (remote && io.tooLarge && (!found.size || (onlyActive && !activeId))) {
    throw Error('远端会话文件过大，请将扩展安装到 SSH 工作区，或复制该回复后翻译。');
  }
  const replies = Array.from(found.values()).sort((a, b) => b.timestamp - a.timestamp);
  return { replies, activeId };
}

module.exports = { listReplies, workspaceKey };
