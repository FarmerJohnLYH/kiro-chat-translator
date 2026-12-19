'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const zlib = require('node:zlib');
const {execFileSync} = require('node:child_process');
const {runtimeInfo, findRuntime, installRuntime} = require('../src/ollama-runtime');

test('Ollama CLI releases are pinned for each supported host, not the remote workspace', () => {
  for (const platform of ['win32', 'darwin', 'linux']) {
    for (const arch of ['x64', 'arm64']) {
      const info = runtimeInfo(platform, arch);
      assert.equal(info.url, 'https://github.com/ollama/ollama/releases/download/v0.40.24/' + info.name);
      assert.match(info.sha256, /^[0-9a-f]{64}$/);
      assert.ok(info.bytes > 100_000_000);
      assert.ok(!path.isAbsolute(info.executable));
      assert.ok(info.directory.endsWith(platform + '-' + arch));
    }
  }
  assert.equal(runtimeInfo('linux', 'x64').sha256, '0c19ca9dd31b1c942442ddbe2eb901a9961ee55d127e3d0828f34cb4beef2245');
  assert.equal(runtimeInfo('win32', 'x64').sha256, 'facd06d85ff7375a14e8f32a0b32295357a8325500090b7768ab3d3b05dbda7d');
  assert.equal(runtimeInfo('linux', 'ia32'), undefined);
  assert.equal(runtimeInfo('freebsd', 'x64'), undefined);
});

// Isolate lookup from real installations without changing the user's files.
const info = runtimeInfo();
const host = {skip: !info};
const windows = process.platform === 'win32';
async function temporary(t) {
  const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'Ollama 测试 ')));
  t.after(() => fs.rm(home, {recursive:true, force:true}));
  const realpath = fs.realpath;
  t.mock.method(os, 'homedir', () => home);
  t.mock.method(fs, 'realpath', file => {
    if (file === home || file.startsWith(home + path.sep)) return realpath(file);
    throw Object.assign(Error('No external files'), {code:'ENOENT'});
  });
  return {home, storage:path.join(home, 'global storage')};
}

// A tiny archive exercises the real system extractor. The downloader tests
// cover hashing and HTTP, this fixture substitutes only the verified download.
async function fixture(home) {
  const cwd = path.join(home, 'fixture');
  const executable = path.join(cwd, info.executable);
  await fs.mkdir(path.dirname(executable), {recursive:true});
  await fs.writeFile(executable, 'fixture', {mode:0o755});
  for (const gpu of ['cuda_v13', 'rocm', 'vulkan']) {
    const directory = path.join(cwd, 'lib', 'ollama', gpu);
    await fs.mkdir(directory, {recursive:true});
    await fs.writeFile(path.join(directory, 'test'), 'skip');
  }
  await fs.writeFile(path.join(cwd, 'lib/ollama/cpu'), 'keep');
  const archive = path.join(home, info.name);
  if (windows) {
    execFileSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-acf', archive, info.executable, 'lib'], {cwd});
  } else {
    const tar = execFileSync('/usr/bin/tar', ['-cf', '-', info.executable, 'lib'], {cwd});
    const compressed = process.platform === 'darwin' ? zlib.gzipSync(tar)
      : zlib.zstdCompressSync ? zlib.zstdCompressSync(tar) : execFileSync('/usr/bin/zstd', ['-q', '-c'], {input:tar});
    await fs.writeFile(archive, compressed, {mode:0o600});
  }
  return async ({file, url, sha256, bytes, onBytes}) => {
    assert.deepEqual({url, sha256, bytes}, {url:info.url, sha256:info.sha256, bytes:info.bytes});
    assert.equal(path.isAbsolute(file), true);
    onBytes(1024);
    await fs.copyFile(archive, file);
    onBytes(bytes);
  };
}

test('extracts a private CPU runtime atomically, reports progress, releases archive and reuses offline', host, async t => {
  const {home, storage} = await temporary(t);
  const download = await fixture(home);
  const events = [];
  const file = await installRuntime({storage, download, progress:event => events.push(event)});
  assert.equal(file, path.join(storage, 'ollama', info.directory, info.executable));
  assert.equal(await fs.readFile(file, 'utf8'), 'fixture');
  assert.deepEqual(await fs.readdir(path.join(storage, 'ollama')), [info.directory]);
  assert.deepEqual(await fs.readdir(path.join(storage, 'ollama', info.directory, 'lib/ollama')), ['cpu']);
  if (!windows) assert.equal((await fs.stat(path.join(storage, 'ollama'))).mode & 0o077, 0);
  assert.deepEqual(events.map(e => [e.stage, e.received]), [
    ['runtime', 0], ['runtime', 1024], ['runtime', info.bytes], ['extract', 0], ['extract', info.bytes]
  ]);
  assert.ok(events.every(e => e.total === info.bytes));
  assert.equal(await findRuntime(storage), file);
  assert.equal(await installRuntime({storage, download:assert.fail}), file);
});

test('recognizes a user installation without probing PATH or running a process', host, async t => {
  const {home, storage} = await temporary(t);
  const fake = path.join(home, path.basename(info.executable));
  await fs.writeFile(fake, 'project binary', {mode:0o700});
  const previous = process.env.PATH;
  process.env.PATH = home;
  t.after(() => { process.env.PATH = previous; });
  assert.equal(await findRuntime(storage), undefined);
  const file = path.join(home, windows ? 'AppData/Local/Programs/Ollama/ollama.exe' : '.local/bin/ollama');
  await fs.mkdir(path.dirname(file), {recursive:true});
  await fs.writeFile(file, 'installed', {mode:0o700});
  assert.equal(await installRuntime({storage, download:assert.fail}), file);
});

test('a linked private directory and an unsafe binary are never used', host, async t => {
  const {home, storage} = await temporary(t);
  await fs.mkdir(storage, {mode:0o700});
  const root = path.join(storage, 'ollama');
  await fs.symlink(home, root, windows ? 'junction' : 'dir');
  await assert.rejects(installRuntime({storage, download:assert.fail}), /不安全/);
  await fs.unlink(root);
  const file = path.join(root, info.directory, info.executable);
  await fs.mkdir(path.dirname(file), {recursive:true, mode:0o700});
  const foreign = path.join(home, 'project');
  await fs.writeFile(foreign, 'external', {mode:0o700});
  await fs.link(foreign, file);
  assert.equal(await findRuntime(storage), undefined);
  await assert.rejects(installRuntime({storage, download:assert.fail}), /未覆盖/);
  if (!windows) {
    await fs.unlink(file);
    await fs.symlink(foreign, file);
    assert.equal(await findRuntime(storage), undefined);
    await fs.unlink(file);
    await fs.writeFile(file, 'world-writable');
    await fs.chmod(file, 0o777);
    assert.equal(await findRuntime(storage), undefined);
  }
});

test('older Linux extension hosts can extract with system zstd, or fail before downloading', {
  skip:process.platform !== 'linux' || !info
}, async t => {
  const {home, storage} = await temporary(t);
  const native = Object.getOwnPropertyDescriptor(zlib, 'createZstdDecompress');
  if (native) {
    delete zlib.createZstdDecompress;
    t.after(() => Object.defineProperty(zlib, 'createZstdDecompress', native));
  }
  if (await fs.access('/usr/bin/zstd').then(() => true, () => false)) {
    const file = await installRuntime({storage, download:await fixture(home)});
    assert.equal(await fs.readFile(file, 'utf8'), 'fixture');
  }
  const access = fs.access;
  t.mock.method(fs, 'access', (file, flags) => {
    if (file === '/usr/bin/zstd') throw Error('No zstd');
    return access(file, flags);
  });
  await assert.rejects(installRuntime({storage:storage + '-minimal', download:assert.fail}), /zstd/);
});

test('cancel during extraction cleans staging and never publishes an executable', host, async t => {
  const {home, storage} = await temporary(t);
  const download = await fixture(home);
  const controller = new AbortController();
  await assert.rejects(installRuntime({storage, download, signal:controller.signal, progress:e => {
    if (e.stage === 'extract' && !e.received) setImmediate(() => controller.abort());
  }}), {name:'AbortError'});
  assert.equal(await findRuntime(storage), undefined);
  assert.deepEqual(await fs.readdir(path.join(storage, 'ollama')), [info.directory + '-' + info.name]);
  await assert.rejects(installRuntime({storage, download:assert.fail, signal:controller.signal}), {name:'AbortError'});
});

test('failed verification or extraction cannot publish a private binary', host, async t => {
  const {storage} = await temporary(t);
  await assert.rejects(installRuntime({storage, download:async () => { throw Error('SHA-256'); }}), /SHA-256/);
  assert.deepEqual(await fs.readdir(path.join(storage, 'ollama')), []);
  await assert.rejects(installRuntime({storage, download:({file}) => fs.writeFile(file, 'bad', {mode:0o600})}), /解压失败/);
  assert.equal(await findRuntime(storage), undefined);
  assert.deepEqual(await fs.readdir(path.join(storage, 'ollama')), [info.directory + '-' + info.name]);
});
