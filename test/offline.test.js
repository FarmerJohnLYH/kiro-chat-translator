'use strict';

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { translateOffline, disposeOffline } = require('../src/offline');

const root = resolve(__dirname, '..');

describe('Mozilla offline translator', () => {
  after(disposeOffline);

  it('contains the expected local model and WASM bytes', () => {
    for (const [file, asset] of Object.entries(require('../offline/assets.json'))) {
      const bytes = readFileSync(resolve(root, 'offline', file));
      assert.equal(createHash('sha256').update(bytes).digest('hex'), asset.sha256, file);
    }
  });

  it('does not start a model for an empty or pre-cancelled request', async () => {
    assert.deepEqual(await translateOffline([], { root }), []);
    await assert.rejects(translateOffline(['unused'], { root, signal: AbortSignal.abort() }),
      { name: 'AbortError' });
  });

  it('cancels an active and a queued job without blocking the next job', async () => {
    const first = new AbortController();
    const second = new AbortController();
    const active = translateOffline(['Hello world!'], { root, signal: first.signal });
    const queued = translateOffline(['Hello world!'], { root, signal: second.signal });
    const checks = Promise.all([active, queued].map(p => assert.rejects(p, { name: 'AbortError' })));
    second.abort();
    first.abort();
    await checks;
  });

  it('translates real technical English locally and preserves order and Chinese', async () => {
    const input = [
      'The microphone records audio at a sampling rate of 16 kHz.',
      'The algorithm reduces memory usage by half without changing the output.',
      '', '这里是中文', 'CPU', '  ', 'where', '中文 Hello world!', 'This code computes the mean squared error.'
    ];
    const progress = [];
    const result = await translateOffline(input, { root, onProgress: (done, total) => progress.push([done, total]) });
    assert.equal(result.length, input.length);
    assert.match(result[0], /麦克风.*16\s*kHz/);
    assert.match(result[1], /内存/);
    assert.deepEqual(result.slice(2, 6), input.slice(2, 6));
    assert.equal(result[6], '其中');
    assert.match(result[7], /^中文 .*你好/);
    assert.match(result[8], /误差/);
    assert.deepEqual(progress.at(-1), [input.length, input.length]);
  });

  it('uses the mathematical sense of isolated fragments around equations', async () => {
    const values = ['Where:', 'is the mean and', 'is the variance.', 'is proportional to', 'is the sample rate.'];
    assert.deepEqual(await translateOffline(values, { root }), ['其中：', '是均值，', '是方差。', '正比于', '是采样率。']);
  });

  it('corrects engineering terms in complete sentences without changing unrelated prose', async () => {
    const output = await translateOffline([
      'Use a mutex to avoid race conditions when multiple threads access shared memory.',
      'The microphone has a low noise floor and a high signal-to-noise ratio.',
      'The fix is to release the lock before calling the callback.',
      'We use the fast Fourier transform to convert a time-domain signal into a frequency-domain representation.',
      'I borrowed a book from the public library.'
    ], { root });
    assert.match(output[0], /互斥锁.*竞态条件/);
    assert.match(output[1], /底噪.*信噪比/);
    assert.match(output[2], /回调函数.*释放锁/);
    assert.match(output[3], /快速傅里叶变换.*时域.*频域/);
    assert.match(output[4], /图书馆/);
  });

  it('keeps heap and stack distinct in both directions', async () => {
    const values = [
      'Allocate the memory on the stack instead of the heap.',
      'Allocate the memory on the heap instead of on the stack.',
      'The array is allocated on the stack, but the buffer is allocated on the heap.'
    ];
    const output = await translateOffline(values, { root });
    assert.match(output[0], /栈.*堆/);
    assert.match(output[1], /堆.*栈/);
    assert.match(output[2], /栈.*堆/);
  });

  it('distinguishes DSP terms from physical objects and non-audio filters', async () => {
    const out = await translateOffline([
      'We configured the adaptive filter to reduce wind noise.',
      'The audio filter runs on the first channel only.',
      'Enable echo cancellation before joining a conference.',
      'The device did not use echo cancellation in that mode.',
      'Clean the water filter if the pump makes noise.',
      'The image filter adds noise to the picture.',
      'A filter can remove unread emails from the list.',
      'The cancellation of the train was unexpected.'
    ], { root });
    assert.match(out[0], /自适应滤波器/);
    assert.match(out[1], /音频滤波器/);
    assert.match(out[2], /回声消除/);
    assert.match(out[3], /(?:未|没有|不).*回声消除/);
    for (const text of out.slice(4, 7)) assert.doesNotMatch(text, /滤波器/);
    assert.match(out[7], /取消/);
  });

  it('keeps timeout settings distinct from elapsed time and deliberate disconnects', async () => {
    const out = await translateOffline([
      'Increase the connection timeout to 40 seconds and reconnect.',
      'The default connection timeout is 45 seconds.',
      'The connection timed out after eight seconds.',
      'If the request timed out, retry it once.',
      'The server reports the total connection time in milliseconds.',
      'The connection was terminated by the server.',
      'The connection timeout and the connection time are different measurements.'
    ], { root });
    assert.match(out[0], /连接超时.*40/);
    assert.match(out[1], /连接超时.*45/);
    assert.match(out[2], /超时/);
    assert.match(out[3], /超时/);
    assert.doesNotMatch(out[4], /超时/);
    assert.doesNotMatch(out[5], /超时/);
    assert.match(out[6], /连接超时.*连接时间/);
  });

  it('can dispose immediately with two pending calls', async () => {
    const calls = [1, 2].map(() => translateOffline(['Another sentence.'], { root }));
    disposeOffline();
    await Promise.all(calls.map(p => assert.rejects(p, { name: 'AbortError' })));
  });
});

it('handles engineering terms and clauses that introduce a display formula', async () => {
  try {
    const result = await translateOffline(['Signal-to-noise ratio','The time complexity is','The power of a discrete signal is given by'], { root });
    assert.deepEqual(result.slice(0,2),['信噪比','时间复杂度为']);
    assert.match(result[2], /信号.*功率为$/);
  } finally { disposeOffline(); }
});

it('uses SSH and decoder terminology while keeping ordinary meetings distinct',async()=>{
  try {
    const [ssh,decoder,meeting] = await translateOffline([
      'The SSH session closed because the key had expired.',
      'The decoder drops frames only if the queue is full.',
      'The meeting was closed after a vote.'
    ],{root});
    assert.match(ssh,/SSH\s*会话/);
    assert.match(decoder,/丢帧|丢弃帧/);
    assert.doesNotMatch(meeting,/会话/);
  } finally {disposeOffline();}
});
