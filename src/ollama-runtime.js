'use strict';
const fs = require('node:fs/promises');
const {constants, createReadStream} = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const {spawn} = require('node:child_process');
const {pipeline} = require('node:stream/promises');

// GitHub release asset sizes and SHA-256 digests, pinned together. Never run
// the upstream installer, follow a "latest" link or change the system PATH.
const version = 'v0.40.24';
const darwin = ['ollama-darwin.tgz', 195073699, 'c80e7b0e96d5ba001f5c3a46c4d9eab36274c8a108c1523d093f68d0550a8eb1', 'ollama'];
const releases = new Map([
  ['darwin-x64', darwin], ['darwin-arm64', darwin],
  ['linux-x64', ['ollama-linux-amd64.tar.zst', 1727167319, '0c19ca9dd31b1c942442ddbe2eb901a9961ee55d127e3d0828f34cb4beef2245', 'bin/ollama']],
  ['linux-arm64', ['ollama-linux-arm64.tar.zst', 1795222095, 'd80d0c87e7b4a279982629c5df4e77f7b2c472ce95a587711e62218c915e375b', 'bin/ollama']],
  ['win32-x64', ['ollama-windows-amd64.zip', 1784363396, 'facd06d85ff7375a14e8f32a0b32295357a8325500090b7768ab3d3b05dbda7d', 'ollama.exe']],
  ['win32-arm64', ['ollama-windows-arm64.zip', 461115271, 'e10e01b07c6d50cd744e3e4c8d0cd9e03ffc0b5e4c3c0ef810d82c6f072b7e6e', 'ollama.exe']]
]);

function runtimeInfo(platform = process.platform, arch = process.arch) {
  const target = platform + '-' + arch;
  const entry = releases.get(target);
  if (!entry) return;
  const [name, bytes, sha256, executable] = entry;
  const url = 'https://github.com/ollama/ollama/releases/download/' + version + '/' + name;
  return {version, name, url, bytes, sha256, executable, directory:version + '-' + target};
}

const unsafe = () => Error('Ollama 安装目录或文件不安全，请检查扩展存储目录及其权限。');
const owned = stat => !process.getuid || stat.uid === process.getuid();
const writableByOthers = stat => process.getuid && (stat.mode & 0o022);

// Only the caller's global extension storage is accepted here. In particular,
// never search the open project, the current directory, or the user's PATH.
async function privateRoot(storage, create) {
  if (!storage || !path.isAbsolute(storage)) throw unsafe();
  if (create) await fs.mkdir(storage, {recursive:true, mode:0o700});
  const parent = await fs.lstat(storage);
  if (!parent.isDirectory() || !owned(parent) || writableByOthers(parent)) throw unsafe();
  const root = path.join(await fs.realpath(storage), 'ollama');
  if (create) await fs.mkdir(root, {recursive:true, mode:0o700});
  const stat = await fs.lstat(root);
  if (!stat.isDirectory() || !owned(stat) || (process.getuid && (stat.mode & 0o077))) throw unsafe();
  return root;
}

async function privateBinary(directory, info) {
  const folder = await fs.lstat(directory);
  if (!folder.isDirectory() || !owned(folder) || writableByOthers(folder)) throw unsafe();
  const file = path.join(directory, info.executable);
  const stat = await fs.lstat(file);
  if (!stat.isFile() || !stat.size || stat.nlink !== 1 || !owned(stat) ||
      writableByOthers(stat) || path.relative(file, await fs.realpath(file))) throw unsafe();
  await fs.access(file, constants.X_OK);
  return file;
}

function candidates() {
  const home = os.homedir();
  if (process.platform === 'win32') {
    const roots = [process.env.LOCALAPPDATA, path.join(home, 'AppData', 'Local')];
    const programs = [...roots.filter(Boolean).map(dir => path.join(dir, 'Programs')),
      process.env.ProgramFiles, process.env.ProgramW6432];
    return programs.filter(dir => dir && path.isAbsolute(dir)).map(dir => path.join(dir, 'Ollama', 'ollama.exe'));
  }
  const files = ['/usr/local/bin/ollama', '/usr/bin/ollama', path.join(home, '.local/bin/ollama')];
  if (process.platform === 'darwin') files.unshift('/Applications/Ollama.app/Contents/Resources/ollama',
    path.join(home, 'Applications/Ollama.app/Contents/Resources/ollama'), '/opt/homebrew/bin/ollama');
  return files;
}

async function findRuntime(storage) {
  const info = runtimeInfo();
  if (storage && info) {
    try {
      const root = await privateRoot(storage, false);
      return await privateBinary(path.join(root, info.directory), info);
    } catch { /* A missing or unsafe private install cannot be executed. */ }
  }
  const locations = candidates();
  for (const file of locations) {
    try {
      if (!path.isAbsolute(file)) continue;
      const actual = await fs.realpath(file);
      // The macOS app and Homebrew both install symlinks in bin.
      if (path.relative(file, actual) && !locations.includes(actual) &&
          !/^\/(?:opt\/homebrew|usr\/local)\/Cellar\/ollama\/[^/]+\/bin\/ollama$/.test(actual)) continue;
      const stat = await fs.lstat(actual);
      if (!stat.isFile() || !stat.size || (!owned(stat) && stat.uid !== 0) || writableByOthers(stat)) continue;
      await fs.access(actual, constants.X_OK);
      return actual;
    } catch { /* Not installed here. */ }
  }
}

async function extractionTool() {
  const windows = process.platform === 'win32';
  const system = process.env.SystemRoot || 'C:\\Windows';
  const tar = windows ? path.join(system, 'System32', 'tar.exe') : '/usr/bin/tar';
  if (!path.isAbsolute(tar)) throw unsafe();
  try { await fs.access(tar, constants.X_OK); }
  catch { throw Error('系统缺少 tar 解压工具，请安装系统 tar 或先启动已有的 Ollama。'); }
  const stream = process.platform === 'linux' && typeof zlib.createZstdDecompress === 'function';
  if (process.platform === 'linux' && !stream) {
    try { await fs.access('/usr/bin/zstd', constants.X_OK); }
    catch { throw Error('此版本的编辑器不支持 Zstandard 解压。请升级编辑器或安装 zstd 后重试。'); }
  }
  const env = windows ? {SystemRoot:system, PATH:path.dirname(tar)} : {PATH:'/usr/bin:/bin', LC_ALL:'C'};
  return {tar, env, stream};
}

async function extract({tar, env, stream}, file, cwd, signal) {
  // Keep the portable runtime small. Existing user installs retain their GPU
  // support. Use system bsdtar for Windows ZIP and macOS tgz archives.
  const args = ['--exclude=*cuda*', '--exclude=*rocm*', '--exclude=*vulkan*'];
  if (process.platform !== 'win32') args.push('--no-same-owner');
  // Read to EOF (including zero padding) so the zstd pipeline cannot get EPIPE.
  args.push(...(stream ? ['-xif', '-'] : ['-xf', file]));
  signal?.throwIfAborted();
  const child = spawn(tar, args, {cwd, env, windowsHide:true, stdio:[stream ? 'pipe' : 'ignore', 'ignore', 'pipe']});
  let diagnostics = '', failure;
  const done = new Promise(resolve => {
    child.on('error', error => { failure = error; });
    child.once('close', resolve);
  });
  child.stderr?.on('data', data => { diagnostics = (diagnostics + data).slice(-2048); });
  const stop = () => child.kill();
  signal?.addEventListener('abort', stop, {once:true});
  try {
    if (stream) {
      try {
        const input = createReadStream(file, {highWaterMark:512*1024});
        await pipeline(input, zlib.createZstdDecompress({chunkSize:256*1024}), child.stdin, {signal});
      } catch (error) {
        failure = error;
        stop();
      }
    }
    const code = await done;
    signal?.throwIfAborted();
    if (failure || code !== 0) {
      if (/no space left|disk quota|disk full/i.test(diagnostics)) throw Error('磁盘空间不足，无法解压 Ollama。');
      throw Error('Ollama 解压失败，请检查磁盘空间和系统 tar 工具后重试。');
    }
  } finally {
    signal?.removeEventListener('abort', stop);
  }
}

async function installRuntime({storage, download, signal, progress}) {
  signal?.throwIfAborted();
  const existing = await findRuntime(storage);
  if (existing) return existing;
  const info = runtimeInfo();
  if (!info) throw Error('当前系统或架构暂不支持自动安装 Ollama。');
  const root = await privateRoot(storage, true);
  const destination = path.join(root, info.directory);
  // A usable copy would already have been found above. Avoid a multi-GB
  // download if a damaged directory or link blocks the atomic rename.
  try {
    await fs.lstat(destination);
    throw Error('现有 Ollama 安装目录不完整或不安全，未覆盖。请检查扩展存储目录后重试。');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const file = path.join(root, info.directory + '-' + info.name);
  const tool = await extractionTool();
  const report = (stage, received) => progress?.({stage, received, total:info.bytes});
  // verified-download checks both cached and new archives against these pins
  // before returning. Retain the verified archive on cancellation for retry.
  report('runtime', 0);
  await download({url:info.url, bytes:info.bytes, sha256:info.sha256, file, signal, onBytes:n => report('runtime', n)});
  signal?.throwIfAborted();
  const archive = await fs.lstat(file);
  if (!archive.isFile() || archive.nlink !== 1 || !owned(archive) || writableByOthers(archive)) throw unsafe();
  const stage = await fs.mkdtemp(path.join(root, '.extract-'));
  try {
    report('extract', 0);
    await extract(tool, file, stage, signal);
    try { await privateBinary(stage, info); }
    catch { throw Error('Ollama 解压后找不到可安全执行的程序，请检查磁盘和执行权限。'); }
    signal?.throwIfAborted();
    await fs.rename(stage, destination);
  } catch (error) {
    await fs.rm(stage, {recursive:true, force:true}).catch(() => {});
    throw error;
  }
  await fs.unlink(file).catch(() => {});
  report('extract', info.bytes);
  return path.join(destination, info.executable);
}

module.exports = {runtimeInfo, findRuntime, installRuntime};
