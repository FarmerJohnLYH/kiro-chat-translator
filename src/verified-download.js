'use strict';
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const { createHash } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');

const hosts = new Set([
  'github.com', 'release-assets.githubusercontent.com',
  'objects.githubusercontent.com', 'github-releases.githubusercontent.com'
]);
const redirects = new Set([301, 302, 303, 307, 308]);
const temporary = new Set([408, 429, 500, 502, 503, 504]);
const invalid = () => new Error('下载地址或重定向不受信任。');
const incomplete = () => new Error('下载内容与预期大小或分段不符，请稍后重试。');
const interrupted = () => Object.assign(new Error('下载中断，已保留进度。请检查网络后重试。'), { retry:true });
const unsafe = () => new Error('下载目录或文件不安全，请检查扩展存储目录。');

function address(value, base) {
  let url;
  try { url = new URL(value, base); } catch { throw invalid(); }
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
      !hosts.has(url.hostname) || url.hash) throw invalid();
  if (!base && (url.hostname !== 'github.com' || url.search ||
      !/^\/[^/]+\/[^/]+\/releases\/download\/[^/]+\/[^/]+$/.test(url.pathname))) throw invalid();
  return url;
}

// Build a new request on every hop. No cookies, referrers or authorization.
// Always resume from the canonical public URL so expired CDN signatures are
// never persisted or included in user-visible errors.
async function receive(start, offset, signal, consume) {
  let url = start;
  for (let i = 0; i <= 5; i++) {
    signal.throwIfAborted();
    const headers = {'User-Agent':'Kiro-Chat-Translator', 'Accept-Encoding':'identity'};
    if (offset) headers.Range = 'bytes=' + offset + '-';
    let request, response, timer, timedOut, abort;
    try {
      response = await new Promise((resolve, reject) => {
        abort = () => {
          reject(interrupted());
          response?.destroy();
          request?.destroy();
        };
        request = https.request(url, {headers, method:'GET'}, res => {
          // A socket may close between headers and the first async read.
          res.on('error', reject);
          resolve(res);
        });
        request.on('error', reject);
        timer = setTimeout(() => { timedOut = true; abort(); }, 60000);
        signal.addEventListener('abort', abort, {once:true});
        request.end();
      }).catch(() => { throw interrupted(); });
      signal.throwIfAborted();
      const status = response.statusCode;
      if (redirects.has(status)) {
        if (!response.headers.location) throw invalid();
        url = address(response.headers.location, url);
        continue;
      }
      if (temporary.has(status)) throw interrupted();
      if (status === 416 && offset) return 'restart';
      if (status !== 200 && status !== 206) throw Error('下载失败（HTTP ' + status + '）。');
      await consume(response, () => timer.refresh());
      if (timedOut) throw interrupted();
      return;
    } catch (error) {
      signal.throwIfAborted();
      if (timedOut || ['ECONNRESET','ETIMEDOUT','ECONNABORTED','EPIPE','ERR_STREAM_PREMATURE_CLOSE'].includes(error.code)) {
        throw interrupted();
      }
      throw error;
    } finally {
      clearTimeout(timer);
      if (abort) signal.removeEventListener('abort', abort);
      response?.destroy();
      request?.destroy();
    }
  }
  throw invalid();
}

function validate(stat) {
  if (!stat.isFile() || stat.nlink !== 1 ||
      (process.getuid && stat.uid !== process.getuid())) throw unsafe();
}

async function inspect(name) {
  try {
    const stat = await fs.lstat(name);
    validate(stat);
    return stat;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function open(name, prior, writable) {
  const flags = writable ? constants.O_RDWR : constants.O_RDONLY;
  const handle = await fs.open(name, flags | (constants.O_NOFOLLOW || 0) |
    (prior ? 0 : constants.O_CREAT | constants.O_EXCL), 0o600);
  try {
    const stat = await handle.stat();
    validate(stat);
    if (prior && (stat.ino !== prior.ino || stat.dev !== prior.dev)) throw unsafe();
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}

async function matches(handle, bytes, expected, signal) {
  if ((await handle.stat()).size !== bytes) return false;
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(Math.min(1024*1024, bytes));
  for (let read = 0; read < bytes;) {
    signal.throwIfAborted();
    const {bytesRead} = await handle.read(buffer, 0, Math.min(bytes-read, buffer.length), read);
    if (!bytesRead) return false;
    hash.update(buffer.subarray(0, bytesRead));
    read += bytesRead;
  }
  signal.throwIfAborted();
  return hash.digest('hex') === expected;
}

// The installer owns a cross-window lock and provides a private, absolute
// cache path. All network writes stay in .part until verification succeeds.
async function download({url, bytes, sha256, file, signal, onBytes}) {
  const start = address(url);
  if (!Number.isSafeInteger(bytes) || bytes < 1 || typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256) ||
      typeof file !== 'string' || !path.isAbsolute(file)) throw Error('下载清单无效。');
  const control = new AbortController();
  const cancel = () => control.abort();
  signal?.throwIfAborted();
  signal?.addEventListener('abort', cancel, {once:true});
  const deadline = setTimeout(() => control.abort(Error('下载超时，已保留进度。请重试。')), 8*60*60*1000);
  const token = control.signal;
  const dir = path.dirname(file), part = file + '.part';
  let last, received = 0, handle;
  function report(force) {
    const now = Date.now();
    if (force || now-last >= 200) {
      onBytes?.(received);
      last = now;
    }
  }
  try {
    await fs.mkdir(dir, {recursive:true, mode:0o700});
    const root = await fs.lstat(dir);
    if (!root.isDirectory() || (process.getuid && (root.uid !== process.getuid() || (root.mode & 0o022)))) throw unsafe();
    const existing = await inspect(file);
    if (existing) {
      handle = await open(file, existing, false);
      if (!await matches(handle, bytes, sha256, token)) throw Error('已有文件的 SHA-256 校验失败，未覆盖原文件。');
      received = bytes;
      report(true);
      return file;
    }
    const partial = await inspect(part);
    handle = await open(part, partial, true);
    received = (await handle.stat()).size;
    if (received < bytes) report(true);
    let failures = 0;
    while (received < bytes) {
      token.throwIfAborted();
      try {
        const action = await receive(start, received, token, async (res, touch) => {
          const headers = res.headers;
          if (headers['content-encoding'] && headers['content-encoding'] !== 'identity') throw incomplete();
          let end = bytes;
          if (res.statusCode === 206) {
            const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(headers['content-range']);
            if (!range || Number(range[1]) !== received || Number(range[3]) !== bytes) throw incomplete();
            end = Number(range[2]) + 1;
            if (end > bytes || end <= received) throw incomplete();
          }
          const begin = res.statusCode === 206 ? received : 0;
          if (headers['content-length'] !== undefined && Number(headers['content-length']) !== end-begin) throw incomplete();
          if (res.statusCode === 200 && received) {
            // Full response to a Range request. Never append duplicate data.
            await handle.truncate(0);
            received = 0;
            report(true);
          }
          for await (const chunk of res) {
            token.throwIfAborted();
            touch();
            if (received + chunk.length > end) throw incomplete();
            for (let at = 0; at < chunk.length;) {
              token.throwIfAborted();
              const {bytesWritten} = await handle.write(chunk, at, chunk.length-at, received);
              if (!bytesWritten) throw Error('磁盘写入失败。');
              at += bytesWritten;
              received += bytesWritten;
            }
            if (received < bytes) report(false);
          }
          if (received !== end) throw interrupted();
        });
        if (action === 'restart') {
          await handle.truncate(0);
          received = 0;
          report(true);
        }
      } catch (error) {
        token.throwIfAborted();
        if (!error.retry || failures >= 3) throw error;
        await delay(500 * 2**failures++, undefined, {signal:token});
      }
    }
    token.throwIfAborted();
    const ok = await matches(handle, bytes, sha256, token);
    const disk = await inspect(part), actual = await handle.stat();
    if (!disk || disk.dev !== actual.dev || disk.ino !== actual.ino || disk.size !== received) throw unsafe();
    await handle.close();
    handle = undefined;
    if (!ok) {
      await fs.unlink(part);
      throw Error('下载文件的 SHA-256 校验失败，已移除损坏的分片，请重试。');
    }
    token.throwIfAborted();
    // link() is atomic and cannot replace another file if the target appeared.
    await fs.link(part, file);
    await fs.unlink(part);
    report(true);
    return file;
  } catch (error) {
    token.throwIfAborted();
    if (error.code === 'ENOSPC' || error.code === 'EDQUOT') throw Error('磁盘空间不足，已保留下载进度。请释放空间后重试。');
    throw error;
  } finally {
    clearTimeout(deadline);
    signal?.removeEventListener('abort', cancel);
    if (handle) await handle.close();
  }
}

module.exports = {download};
