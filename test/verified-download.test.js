'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { download } = require('../src/verified-download');

const url = 'https://github.com/owner/models/releases/download/v1/model.gguf';
const cdn = 'https://release-assets.githubusercontent.com/asset?sig=private';
const redirect = {status:302, headers:{location:cdn}};
const resume = {status:206, headers:{'content-range':'bytes 3-5/6','content-length':'3'}, body:'def'};

function setup(t, ...responses) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-download-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const file = path.join(dir, 'model.gguf'), part = file + '.part';
  const calls = [], progress = [];
  const options = {
    file, url, bytes:6,
    sha256:createHash('sha256').update('abcdef').digest('hex'),
    onBytes:n => progress.push(n)
  };
  t.mock.method(https, 'request', (target, opts, respond) => {
    const request = new EventEmitter();
    request.end = () => {
      const reply = responses[calls.length];
      calls.push({target:target.href, opts, request});
      if (!reply) return request.emit('error', Error('unexpected request'));
      if (typeof reply === 'function') return reply(request);
      const stream = reply.stream || Readable.from([Buffer.from(reply.body || '')]);
      respond(Object.assign(stream, {statusCode:reply.status || 200, headers:reply.headers || {}}));
    };
    request.destroy = () => {request.closed = true;};
    return request;
  });
  return {file, part, calls, progress, options};
}

test('stream a release, throttle updates and recheck a completed asset without a request', async t => {
  const stream = Readable.from(Array.from('abcdef', s => Buffer.from(s)));
  const {file, part, calls, progress, options} = setup(t, redirect, {stream});
  t.mock.method(Date, 'now', () => 2000);
  assert.equal(await download(options), file);
  assert.equal(fs.readFileSync(file, 'utf8'), 'abcdef');
  assert.equal(fs.existsSync(part), false);
  assert.deepEqual(progress, [0,6]);
  assert.equal(await download(options), file);
  assert.deepEqual(calls.map(x => x.target), [url, cdn]);
  for (const {opts} of calls) {
    assert.equal(opts.method, 'GET');
    assert.deepEqual(Object.keys(opts.headers).sort(), ['Accept-Encoding','User-Agent']);
  }
  fs.writeFileSync(file, 'xxxxxx');
  await assert.rejects(download(options), /SHA-256/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'xxxxxx');
  assert.equal(calls.length, 2);
});

test('cancel after writing, then resume the same .part from a new call through an HTTPS redirect', async t => {
  const {file, part, calls, progress, options} = setup(t, {body:'abc'}, redirect, resume);
  const control = new AbortController();
  let time = 0;
  t.mock.method(Date, 'now', () => time += 300);
  await assert.rejects(download({...options, signal:control.signal, onBytes:n => {
    if (n === 3) control.abort();
  }}), {name:'AbortError'});
  assert.equal(fs.readFileSync(part, 'utf8'), 'abc');
  assert.equal(fs.existsSync(file), false);
  await download(options);
  assert.deepEqual(calls.map(x => x.opts.headers.Range), [undefined,'bytes=3-','bytes=3-']);
  assert.equal(progress[0], 3);
  assert.equal(progress.at(-1), 6);
  assert.equal(fs.readFileSync(file, 'utf8'), 'abcdef');
});

test('a truncated response and temporary HTTP failure retry against the public URL', async t => {
  const {calls, options} = setup(t, redirect, {body:'abc'}, {status:503}, resume);
  await download(options);
  assert.deepEqual(calls.map(x => x.target), [url, cdn, url, url]);
  assert.deepEqual(calls.map(x => x.opts.headers.Range), [undefined, undefined,'bytes=3-','bytes=3-']);
});

test('when Range is ignored the full response replaces the partial data', async t => {
  const {file, part, calls, options} = setup(t, {body:'abcdef', headers:{'content-length':'6'}});
  fs.writeFileSync(part, 'abc');
  await download(options);
  assert.equal(calls[0].opts.headers.Range, 'bytes=3-');
  assert.equal(fs.readFileSync(file, 'utf8'), 'abcdef');
});

test('416 restarts once without requesting a range', async t => {
  const {part, calls, options} = setup(t, {status:416}, {body:'abcdef'});
  fs.writeFileSync(part, 'abc');
  await download(options);
  assert.deepEqual(calls.map(x => x.opts.headers.Range), ['bytes=3-',undefined]);
});

test('reject an invalid range, bogus size, overrun or compressed data before damaging a partial', async t => {
  const {file, part, options} = setup(t,
    {...resume, headers:{'content-range':'bytes 2-5/6'}},
    {...resume, headers:{'content-range':'bytes 3-5/9'}},
    {headers:{'content-length':'4'}, body:'oops'},
    {...resume, body:'xxxx'},
    {headers:{'content-encoding':'gzip'}, body:'xxxxxx'});
  fs.writeFileSync(part, 'abc');
  for (let i=0; i<5; i++) {
    await assert.rejects(download(options), /大小或分段/);
    assert.equal(fs.readFileSync(part, 'utf8'), 'abc');
    assert.equal(fs.existsSync(file), false);
  }
});

test('only a verified hash can publish a file, stale and corrupt .part files are cleared', async t => {
  const {file, part, calls, options} = setup(t, {body:'abcdeX'});
  await assert.rejects(download(options), /SHA-256/);
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.existsSync(part), false);
  fs.writeFileSync(part, 'too large');
  await assert.rejects(download(options), /SHA-256/);
  assert.equal(fs.existsSync(part), false);
  fs.writeFileSync(part, 'abcdef');
  await download(options);
  assert.equal(calls.length, 1);
  assert.equal(fs.existsSync(part), false);
  assert.equal(fs.readFileSync(file, 'utf8'), 'abcdef');
});

test('reject unsafe origins, credentials, unsigned downgrade paths and unexpected redirect targets', async t => {
  const redirects = [
    'http://github.com/file', 'https://objects.githubusercontent.com.evil.example/',
    'https://user:secret@github.com/path', 'https://github.com:8443/file',
    '//localhost/file', 'file:///tmp/x'
  ];
  const {options, calls} = setup(t, ...redirects.map(location => ({status:307, headers:{location}})));
  for (const bad of [...redirects, url+'?token=secret', cdn, 'https://github.com/']) {
    await assert.rejects(download({...options, url:bad}), /不受信任/);
  }
  assert.equal(calls.length, 0);
  for (const target of redirects) {
    await assert.rejects(download(options), error => /不受信任/.test(error.message) && !error.message.includes(target));
  }
  assert.deepEqual(calls.map(x => x.target), redirects.map(() => url));
});

test('redirect loops stop and error messages do not expose signed asset URLs', async t => {
  const {options, calls} = setup(t, ...Array(7).fill(redirect), {status:403});
  await assert.rejects(download(options), /不受信任/);
  assert.equal(calls.length, 6);
  await assert.rejects(download(options), error => /403/.test(error.message) && !error.message.includes('private'));
});

test('do not write through links or replace another file that appeared during download', async t => {
  const {file, part, options, calls} = setup(t, {body:'abcdef'});
  const other = file + '.original';
  fs.writeFileSync(other, 'abc');
  fs.linkSync(other, part);
  await assert.rejects(download(options), /不安全/);
  fs.unlinkSync(part);
  if (process.platform !== 'win32') {
    fs.symlinkSync(other, part);
    await assert.rejects(download(options), /不安全/);
    fs.unlinkSync(part);
  }
  assert.equal(calls.length, 0);
  await assert.rejects(download({...options, onBytes:n => {
    if (n === 0) fs.writeFileSync(file, 'keep me');
  }}), {code:'EEXIST'});
  assert.equal(fs.readFileSync(file, 'utf8'), 'keep me');
  assert.equal(fs.readFileSync(other, 'utf8'), 'abc');
});

test('5 GiB offsets retain their high bits and can be cancelled before response headers', async t => {
  const control = new AbortController();
  const {options, calls, part, file} = setup(t, () => control.abort());
  const bytes = 5*1024**3;
  fs.writeFileSync(part, '');
  // Simulate an existing large partial without allocating any model data on disk.
  const open = fs.promises.open;
  t.mock.method(fs.promises, 'open', async (...args) => {
    const handle = await open(...args);
    const stat = handle.stat.bind(handle);
    handle.stat = async () => Object.assign(await stat(), {size:bytes-7});
    return handle;
  });
  await assert.rejects(download({...options, bytes, signal:control.signal}), {name:'AbortError'});
  assert.equal(calls[0].opts.headers.Range, 'bytes='+(bytes-7)+'-');
  assert.equal(calls[0].request.closed, true);
  assert.equal(fs.existsSync(file), false);
});

test('deadline closes a hung request even if no bytes have arrived', async t => {
  let expire;
  const setTimer = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => {
    if (ms > 60000) expire = fn;
    return setTimer(fn, ms, ...args);
  });
  const {options, calls} = setup(t, () => expire());
  await assert.rejects(download(options), /超时/);
  assert.equal(calls[0].request.closed, true);
});

test('a disk-full failure keeps verified progress and is not retried as a network error', async t => {
  const {file, part, options, calls} = setup(t, resume);
  fs.writeFileSync(part, 'abc');
  const open = fs.promises.open;
  t.mock.method(fs.promises, 'open', async (...args) => {
    const handle = await open(...args);
    handle.write = async () => {throw Object.assign(Error('disk'), {code:'ENOSPC'});};
    return handle;
  });
  await assert.rejects(download(options), /磁盘空间不足/);
  assert.equal(calls.length, 1);
  assert.equal(fs.readFileSync(part, 'utf8'), 'abc');
  assert.equal(fs.existsSync(file), false);
});

test('cancel while waiting for a response body and before the first request', async t => {
  const control = new AbortController();
  const stream = new Readable({read() { setImmediate(() => control.abort()); }});
  const {file, part, options, calls} = setup(t, {stream});
  await assert.rejects(download({...options, signal:control.signal}), {name:'AbortError'});
  assert.equal(stream.destroyed, true);
  assert.equal(fs.statSync(part).size, 0);
  await assert.rejects(download({...options, signal:control.signal}), {name:'AbortError'});
  assert.equal(calls.length, 1);
  assert.equal(fs.existsSync(file), false);
});
