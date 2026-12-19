'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { withLock } = require('../src/setup-lock');

function setup(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-lock-'));
  t.after(() => fs.rmSync(base, {recursive:true, force:true}));
  const dir = path.join(base, 'extension', 'models');
  return {base, dir, lock:path.join(dir, '.ollama-install.lock')};
}

function tryChild(dir) {
  // Exit inside the callback to simulate a crash with a live lock on disk.
  const run = spawnSync(process.execPath, ['-e', `
    const {withLock} = require(process.argv[1]);
    withLock(process.argv[2], undefined, () => process.exit(0))
      .catch(error => { console.error(error.message); process.exit(1); });
  `, require.resolve('../src/setup-lock'), dir], {encoding:'utf8', timeout:5000});
  if (run.error) throw run.error;
  return run;
}

test('storage is private, the task result propagates, and errors always release the lock', async t => {
  const {dir, lock} = setup(t);
  const result = await withLock(dir, undefined, async () => {
    if (process.getuid) assert.equal(fs.statSync(dir).mode & 0o077, 0);
    assert.equal(fs.readdirSync(lock).length, 1);
    return 42;
  });
  assert.equal(result, 42);
  await assert.rejects(withLock(dir, undefined, () => {throw Error('failure');}), /failure/);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('reject concurrent windows and processes without releasing a live lock', async t => {
  const {dir, lock} = setup(t);
  await withLock(dir, undefined, async () => {
    const marker = fs.readdirSync(lock);
    await assert.rejects(withLock(dir, undefined, assert.fail), /另一个窗口/);
    const child = tryChild(dir);
    assert.equal(child.status, 1);
    assert.match(child.stderr, /另一个窗口/);
    assert.deepEqual(fs.readdirSync(lock), marker);
  });
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('only one contender may recover the lock of an exited process at a time', async t => {
  const {dir} = setup(t);
  const crashed = tryChild(dir);
  assert.equal(crashed.status, 0, crashed.stderr);
  let active = 0, max = 0;
  const attempts = await Promise.allSettled(Array.from({length:12}, () => withLock(dir, undefined, async () => {
    max = Math.max(max, ++active);
    await delay(40);
    --active;
  })));
  for (const item of attempts) {
    if (item.status === 'rejected') assert.match(item.reason.message, /另一个窗口/);
  }
  assert.equal(max, 1);
  assert.equal(active, 0);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('a replaced lock belongs to a new owner, even if it has the same PID', async t => {
  const {dir, lock} = setup(t);
  const replacement = process.pid + '-00000000-0000-0000-0000-000000000000';
  await withLock(dir, undefined, () => {
    fs.renameSync(lock, lock+'.old');
    fs.mkdirSync(path.join(lock, replacement), {recursive:true, mode:0o700});
  });
  assert.deepEqual(fs.readdirSync(lock), [replacement]);
  await assert.rejects(withLock(dir, undefined, assert.fail), /另一个窗口/);
});

test('abort before setup creates nothing, and cancellation during work waits for that task to stop', async t => {
  const {dir} = setup(t);
  const control = new AbortController();
  control.abort();
  await assert.rejects(withLock(dir, control.signal, assert.fail), {name:'AbortError'});
  assert.equal(fs.existsSync(dir), false);
  const current = new AbortController();
  await assert.rejects(withLock(dir, current.signal, async () => {
    current.abort();
    await assert.rejects(withLock(dir, undefined, assert.fail), /另一个窗口/);
    current.signal.throwIfAborted();
  }), {name:'AbortError'});
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('preserve malformed locks and reject unsafe storage paths', async t => {
  const {dir, lock, base} = setup(t);
  await assert.rejects(withLock('relative', undefined, assert.fail), /不安全/);
  fs.mkdirSync(lock, {recursive:true, mode:0o700});
  fs.writeFileSync(path.join(lock,'unexpected'), 'keep');
  await assert.rejects(withLock(dir, undefined, assert.fail), /不安全/);
  assert.equal(fs.readFileSync(path.join(lock,'unexpected'), 'utf8'), 'keep');
  if (process.platform !== 'win32') {
    const link = path.join(base,'alias');
    fs.symlinkSync(dir, link);
    await assert.rejects(withLock(link, undefined, assert.fail), /不安全/);
    fs.chmodSync(dir, 0o777);
    await assert.rejects(withLock(dir, undefined, assert.fail), /不安全/);
  }
});
