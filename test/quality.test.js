'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { samples, evaluate } = require('../src/quality');

const correct = [
  'ADC 以 48 kHz 的速率对信号进行采样。',
  '每帧包含 320 个采样点，持续 20 毫秒。',
  '滤波器在不增加时延的情况下降低了噪声。',
  '通话期间，请勿关闭回声消除功能。',
  '增益从 12 dB 降至 3 dB。',
  'FFT 将信号从时域转换到频域。',
  'SSH 客户端连接到服务器的 2222 端口。',
  '请在调用回调函数之前释放互斥锁。',
  '缓冲区分配在堆上，而不是栈上。',
  '如果连接超时，请重试该请求两次。'
];
const alternate = [
  '模数转换器对信号的采样频率为４８，０００赫兹。',
  '每一帧时长 0.02 秒，有三百二十个样本。',
  '这个滤波器可以降噪，延迟保持不变。',
  '请在通话中保持 AEC 开启。',
  '增益由十二分贝下降到了三分贝。',
  '快速傅立叶变换把时域信号变换成频域信号。',
  '通过端口 2222，SSH 客户机接入服务端。',
  '先解锁互斥量，再执行回调。',
  '别在栈上申请缓冲区，应改在堆上分配。',
  '连接超时后，将请求重新发送 2 次。'
];

test('frozen independent probes and meaningful Chinese paraphrases', () => {
  assert.equal(Object.isFrozen(samples), true);
  assert.equal(samples.length, correct.length);
  assert.equal(new Set(samples).size, samples.length);
  assert.ok(samples.every(s => /^[a-z0-9 ,.-]+$/i.test(s)));
  for (const translations of [correct, alternate]) {
    const result = evaluate(translations);
    assert.deepEqual(result.details.filter(x => !x.passed), []);
    assert.equal(result.score, 100);
    assert.equal(result.passed, samples.length);
    assert.equal(result.total, samples.length);
  }
});

test('detects polarity, topic, unit, count and direction errors with the same keywords', () => {
  const wrong = [
    'ADC 以 48 Hz 的速率对信号进行采样。',
    '每帧包含 20 个样本，持续 320 毫秒。',
    '滤波器降低了噪声，但增加了延迟。',
    '通话期间请禁用回声消除功能。',
    '增益从 3 dB 降至 12 dB。',
    'FFT 将信号从频域转换到时域。',
    'SSH 服务器通过 2222 端口连接客户端。',
    '请在调用回调函数之后释放互斥锁。',
    '缓冲区分配在栈上，而不是堆上。',
    '连接超时时请重试三次请求。'
  ];
  const result = evaluate(wrong);
  assert.deepEqual(result.details.filter(x => x.passed), []);
  assert.ok(result.details.every(x => x.missing.length));
  assert.equal(result.score, 0);
});

test('rejects unchanged, unrelated, empty, shifted and keyword-only answers', () => {
  for (const values of [samples, samples.map(s => s + ' 这是译文。'), samples.map(() => ''),
    samples.map(() => '这是一个完全无关的句子。'), correct.slice(1).concat(correct[0]),
    samples.map(() => 'ADC、采样、信号、48 kHz、滤波器、回声消除、通话、SSH')]) {
    assert.equal(evaluate(values).passed, 0);
  }
});

test('diagnostics preserve exact input, scoring is deterministic, and malformed arrays fail', () => {
  const input = correct.slice();
  input[0] = ' ADC 对信号的采样率是 148 kHz。 ';
  const measured = evaluate(Object.freeze(input));
  assert.deepEqual(measured, evaluate(input));
  assert.equal(measured.passed, 9);
  assert.equal(measured.score, 90);
  assert.deepEqual(measured.details[0].source, samples[0]);
  assert.deepEqual(measured.details[0].translation, input[0]);
  assert.equal(measured.details[0].passed, false);
  assert.ok(measured.details[0].missing.includes('数值一致'));
  assert.deepEqual(measured.details[1].missing, []);
  for (const malformed of [null, [], new Array(samples.length), samples.slice(1), [...samples, ''],
    [5, ...correct.slice(1)]]) assert.throws(() => evaluate(malformed), TypeError);
});

test('does not accept partial numeric matches, reversed timing or hidden negations', () => {
  const invalid = [
    '模数转换器使用 48 MHz 对信号采样。',
    '每帧包含 320 个采样点，时长 320 ms。',
    '滤波器不会降低噪声且不会增加时延。',
    '通话结束后请勿关闭回声消除。',
    '增益从负 12 分贝降至 3 分贝。',
    'FFT 无法将信号从时域转换为频域。',
    'SSH 客户端通过端口 2222 连接服务器失败。',
    '在释放互斥锁之前再调用回调函数。',
    '缓冲区分配在堆上，也分配在栈上。',
    '连接超时后，不要重试该请求两次。'
  ];
  assert.deepEqual(evaluate(invalid).details.filter(x => x.passed), []);
});
