'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { listReplies } = require('../src/sessions');

const alpha = '/projects/alpha';
const alphaHash = '3b0ff746da6011d1';
const sqlite = process.getBuiltinModule?.('node:sqlite');

function row(id, content, sec = 0, fields = {}) {
  return {
    id, timestamp: new Date(1700000000000 + sec * 1000).toISOString(),
    payload: { type: 'assistant', operationType: 'Say', content, executionId: 'exec-' + id, ...fields }
  };
}

async function setup(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'kiro-translator-test-'));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const sessionsRoot = path.join(base, 'sessions');
  const storagePath = path.join(base, 'workspaceStorage', 'wsid', 'test.translator');
  await fs.mkdir(path.dirname(storagePath), { recursive: true });
  const database = path.join(path.dirname(storagePath), 'state.vscdb');
  async function session(id, rows, fields = {}, bucket = alphaHash) {
    const dir = path.join(sessionsRoot, bucket, id);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'session.json'), JSON.stringify({
      id, title: id + ' title', workspacePaths: [alpha], ...fields
    }));
    const data = rows.map(r => typeof r === 'string' ? r : JSON.stringify(r));
    await fs.writeFile(path.join(dir, 'messages.jsonl'), data.join('\n'));
    return dir;
  }
  const list = opts => listReplies({ workspaces: [alpha], storagePath, sessionsRoot, ...opts });
  return { list, session, sessionsRoot, storagePath, database };
}

test('keeps original Markdown, never reads tool output, reasoning or sub-executions', async t => {
  const { list, session } = await setup(t);
  const md = '## Results\n\n  $a^2+b^2=c^2$  \n\n```c\nreturn 42;\n```\n';
  const dir = await session('sess_main', [
    row('start', 'ignored', 0, { type: 'turn_start' }),
    row('user', 'ignored', 0, { type: 'user' }),
    row('m1', md, 1), row('r1', 'hidden', 2, { operationType: 'Reasoning' }),
    row('print', 'hidden', 3, { operationType: 'Print' }),
    row('sum', 'hidden', 4, { operationType: 'Summary' }),
    row('sub', 'hidden', 5, { subExecutionId: 'sub' }),
    row('tool', 'hidden', 6, { type: 'tool_result' }),
    row('end', '', 7, { type: 'turn_end' }),
    'broken line', row('m2', 'Latest response', 8), '{"id":"being-written"'
  ]);
  await fs.mkdir(path.join(dir, 'sub-executions'));
  await fs.writeFile(path.join(dir, 'sub-executions', 'child.jsonl'), JSON.stringify(row('m', 'hidden', 100)));
  const { replies, activeId } = await list();
  assert.equal(activeId, undefined);
  assert.deepEqual(replies.map(r => r.text), ['Latest response', md]);
  assert.equal(replies[1].title, 'sess_main title');
  assert.equal(replies[1].timestamp, 1700000001000);
  assert.equal(replies[1].sessionId, 'sess_main');
});

test('determines focus from the Kiro workspace DB, with editor priority, without writing', { skip: !sqlite }, async t => {
  const { database, list, session } = await setup(t);
  await session('sess_first', [row('m1', 'Earlier', 1)]);
  await session('sess_second', [row('m1', 'Later', 2)]);
  const db = new sqlite.DatabaseSync(database);
  db.exec('CREATE TABLE ItemTable(key TEXT UNIQUE, value BLOB)');
  const insert = db.prepare('INSERT INTO ItemTable VALUES (?, ?)');
  insert.run('unrelated', '{"sessionPanels.focused":"sess_other"}');
  insert.run('kiro.kiroAgent', Buffer.from(JSON.stringify({
    'sessions.lastFocused': 'sess_old',
    'sessionPanels.focused': 'sess_first',
    'sessionPanels.entries': [{ id: 'sess_first', title: 'First', location: 'sidebar' }]
  })));
  db.close();
  const before = await fs.readFile(database);
  const { replies, activeId } = await list();
  assert.equal(activeId, 'sess_first');
  assert.deepEqual(replies.map(r => r.text), ['Later', 'Earlier']);
  assert.equal(new Set(replies.map(r => r.id)).size, 2);
  assert.equal((await list({ editorId: 'sess_second' })).activeId, 'sess_second');
  assert.deepEqual((await list({ onlyActive: true })).replies.map(r => r.text), ['Earlier']);
  assert.deepEqual(await fs.readFile(database), before);
});

test('merges one execution, preserves split formulas, separates turns and hides tools', async t => {
  const { list, session } = await setup(t);
  const exec = { executionId: 'e14' };
  const stream = { ...exec, responseMessageId: 'reply-14' };
  await session('sess_math', [
    row('a', 'I will check this.', 1, exec),
    row('b', 'private', 2, { ...exec, type: 'tool_result' }),
    row('c', 'private', 3, { ...exec, operationType: 'Reasoning' }),
    row('d', 'Result: $a^2', 4, stream),
    row('e', '+b^2=c^2$.', 5, stream),
    row('f', '', 6, { ...exec, type: 'turn_end' }),
    row('g', 'Next reply', 7, exec),
    row('h', 'Final reply', 8, { executionId: 'e15' })
  ]);
  const { replies } = await list();
  assert.deepEqual(replies.map(r => r.text), [
    'Final reply', 'Next reply', 'I will check this.\n\nResult: $a^2+b^2=c^2$.'
  ]);
  assert.equal(replies[2].timestamp, 1700000005000);
});

test('onlyActive avoids other sessions and falls back to selection when focus is unknown', async t => {
  const { list, session } = await setup(t);
  await session('sess_a', [row('a', 'Alpha', 1)], { title: undefined });
  await session('sess_b', [row('b', 'Beta', 2, { operationType: undefined })], { title: '   ' });
  const all = await list({ onlyActive: true });
  assert.deepEqual(all.replies.map(r => r.title), ['sess_b', 'sess_a']);
  const active = await list({ onlyActive: true, editorId: 'sess_a' });
  assert.deepEqual(active.replies.map(r => r.text), ['Alpha']);
  const none = await list({ onlyActive: true, editorId: 'sess_new' });
  assert.equal(none.activeId, 'sess_new');
  assert.deepEqual(none.replies, []);
});

test('respects workspace and session boundaries, rejects invalid session IDs and metadata', async t => {
  const { list, session } = await setup(t);
  const bad = [row('bad', 'hidden')];
  await session('sess_other', bad, { workspacePaths: ['/projects/other'] });
  await session('sess_many', bad, { workspacePaths: [alpha, '/projects/other'] });
  await session('sess_mismatch', bad, { id: 'sess_wrong' });
  await session('sess_child', bad, { createdReason: 'subagent' });
  await session('sess_nested', bad, { _meta: { kiro: { serverSession: { role: 'subagent' } } } });
  await session('sess_cloud', bad, { executionTarget: { kind: 'cloud-sandbox' } });
  await session('sess_empty', bad, { workspacePaths: [] });
  await session('sess_oversize', bad, { title: 'a'.repeat(270000) });
  await session('sess_outside', bad, {}, '0123456789abcdef');
  await session('sess_correct', [row('m', 'ok')]);
  const { replies, activeId } = await list({ editorId: 'sess_../../bad' });
  assert.equal(activeId, undefined);
  assert.deepEqual(replies.map(r => r.text), ['ok']);
  assert.deepEqual((await list({ workspaces: ['.'] })).replies, []);
  assert.deepEqual((await list({ workspaces: ['/projects/Alpha'] })).replies, []);
});

test('matches Kiro workspace hashes for Windows drives, UNC paths and multiple roots', async t => {
  const { session, list } = await setup(t);
  for (const [bucket, stored, request] of [
    ['f1e43041216643e7', ['c:/src/demo'], ['C:\\Src\\Demo\\']],
    ['1a630804c9931b2e', ['//files/share/demo'], ['\\\\FILES\\Share\\Demo']],
    ['5259845bf74da927', ['/srv/a', '/srv/b'], ['/srv/b/', '/srv/x/../a']]
  ]) {
    await session('sess_' + bucket, [row('m', bucket)], { workspacePaths: stored }, bucket);
    const { replies } = await list({ workspaces: request });
    assert.deepEqual(replies.map(r => r.text), [bucket]);
  }
});

test('supports a workspace host without a local state database and tolerates a damaged one', async t => {
  const { session, database, list } = await setup(t);
  const workspaces = ['/srv/ssh'];
  await session('sess_on_remote', [row('m', 'remote')], { workspacePaths: workspaces }, 'c38f1b6dfacbc130');
  const remote = await list({ workspaces });
  assert.equal(remote.activeId, undefined);
  assert.equal(remote.replies[0].text, 'remote');
  await assert.rejects(fs.stat(database), { code: 'ENOENT' });
  await fs.writeFile(database, 'broken');
  assert.deepEqual(await list({ workspaces }), remote);
  assert.equal(await fs.readFile(database, 'utf8'), 'broken');
});

test('empty windows require an exact active ID and never list unrelated global replies', async t => {
  const { list, session } = await setup(t);
  for (const id of ['sess_a', 'sess_b']) {
    await session(id, [row('m', id)], { workspacePaths: [] }, '_global');
  }
  assert.equal((await list({ workspaces: [] })).replies.length, 0);
  const res = await list({ workspaces: [], editorId: 'sess_b' });
  assert.deepEqual(res.replies.map(r => r.text), ['sess_b']);
});

test('bounded transcript tail, checkpoint reverts, duplicate message IDs and concurrent append', async t => {
  const { list, session } = await setup(t);
  await session('sess_long', [
    row('old', 'outside'),
    row('output', '多'.repeat(230000), 0, { type: 'tool_result' }),
    row('m', 'keep', 1), row('u', 'q', 2, { type: 'user' }),
    row('answer', 'rolled back', 3),
    { id: 'r', payload: { type: 'tombstone', kind: 'checkpoint_revert', effectiveFromMessageId: 'u' } },
    row('n', 'before', 4), row('n', 'after', 5),
    row('large', 'x'.repeat(270000), 6),
    '{"id":"partial"'
  ]);
  assert.deepEqual((await list()).replies.map(r => r.text), ['after', 'keep']);
});

test('skips symlinked transcripts and session directories', { skip: process.platform === 'win32' }, async t => {
  const { session, list } = await setup(t);
  const dir = await session('sess_redir', []);
  const target = await session('sess_secret', [row('m', 'secret')], {}, 'ffffffffffffffff');
  await fs.unlink(path.join(dir, 'messages.jsonl'));
  await fs.symlink(path.join(target, 'messages.jsonl'), path.join(dir, 'messages.jsonl'));
  await fs.symlink(target, path.join(path.dirname(dir), 'sess_secret'));
  assert.deepEqual((await list()).replies, []);
});

test('loads the active session even with many newer candidates and limits history', async t => {
  const { session, list } = await setup(t);
  for (let i = 0; i < 40; i++) await session('sess_' + i, [row('m', String(i), i)]);
  const { replies, activeId } = await list({ editorId: 'sess_0' });
  assert.equal(activeId, 'sess_0');
  assert.equal(replies.length, 12);
  assert.equal(replies.at(-1).text, '0');
});
