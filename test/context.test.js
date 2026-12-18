'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { prepare } = require('../src/markdown');
const { translateWithContext } = require('../src/context');

test('moves code, KaTeX and emphasis as complete tokens and preserves the original tree', async () => {
  const doc = prepare('- Use `secret()` to calculate the **average power** of $x_i$.');
  const original = doc.render();
  const { html, used, fallback } = await translateWithContext(doc, async rows => {
    assert.deepEqual(rows, ['Use QXA to calculate the average power of QXB.', 'average power']);
    return ['要计算QXB的平均功率，请使用QXA。', '平均功率'];
  });
  assert.deepEqual([used, fallback], [1, 0]);
  const equation = prepare('$x_i$').render().trim().slice(3, -4);
  assert.ok(html.includes('<li>要计算' + equation + '的<strong>平均功率</strong>，请使用<code>secret()</code>。</li>'));
  assert.equal(doc.render(), original);
});

test('missing, duplicate, additional, split and partial markers trigger a local retry', async () => {
  for (const bad of ['只有QXA', 'QXA和QXA', 'QXA和QXB和QXC', 'QXA和Q X B', 'QXA和QXB和QX', 'QXA和QXB和QX突然', 'QXA和QXB<script>']) {
    const doc = prepare('Replace `a` with `b`.');
    const result = await translateWithContext(doc, async rows =>
      rows[0].includes('QXA') ? [bad] : rows.map(t => t === 'Replace' ? '替换' : '为'));
    assert.deepEqual([result.used, result.fallback], [0, 1]);
    assert.equal(result.html, doc.render(['替换', '为']));
  }
});

test('rejects numerical errors, dropped negation and ambiguous emphasis', async () => {
  const doc = prepare('Do not use `x`.\n\nAllocate 15 bytes for `y`.\n\nUse **both** in `z`.');
  let calls = 0;
  const result = await translateWithContext(doc, async rows => ++calls === 1
    ? ['使用QXA。', '为QXA分配50字节。', '两者的两者在QXA中。', '两者'] : rows.map(() => '原句'));
  assert.deepEqual([result.used, result.fallback], [0, 3]);
  assert.ok(result.html.includes('<strong>两者</strong>'));
  assert.doesNotMatch(result.html, /QX|50/);
});

test('fallback for complex markup never sends links, mixed-language protected content or raw TeX', async () => {
  const doc = prepare('See [this](https://host.test/private) with `secret`.\n\nUse *nested **terms*** and $\\phi$.\n\nAlready 中文 `call`.');
  const result = await translateWithContext(doc, async rows => {
    assert.deepEqual(rows, doc.texts);
    assert.doesNotMatch(rows.join(' '), /secret|private|https|phi|QX/);
    return rows;
  });
  assert.equal(result.used, 0);
  assert.equal(result.html, doc.render());
});

test('only retry a failed sentence and never leak markers into other text leaves', async () => {
  const doc = prepare('Check `x`.\n\nUse `y`.\n\nTitle');
  const calls = [];
  const result = await translateWithContext(doc, async rows => {
    calls.push(rows);
    return calls.length === 1 ? ['检查QXA。', '缺失', 'QXA'] : ['使用'];
  });
  assert.deepEqual(calls, [['Check QXA.', 'Use QXA.', 'Title'], ['Use']]);
  assert.deepEqual([result.used, result.fallback], [1, 1]);
  assert.ok(result.html.includes('检查<code>x</code>。'));
  assert.ok(result.html.includes('使用 <code>y</code>.'));
  assert.ok(result.html.includes('Title'));
  assert.doesNotMatch(result.html, /QX/);
});

test('retry model failures once, propagate cancellation and do not invoke the model for code alone', async () => {
  const doc = prepare('Run `build`.');
  let calls = 0;
  const result = await translateWithContext(doc, async () => {
    if (++calls === 1) throw Error('worker failed');
    return ['运行'];
  });
  assert.equal(result.html, doc.render(['运行']));
  const shouldNotRun = () => assert.fail('model should not run');
  await assert.rejects(translateWithContext(doc, shouldNotRun, { signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.equal((await translateWithContext(prepare('`x`'), shouldNotRun)).html, '<p><code>x</code></p>\n');
});

test('real model restores protected tokens exactly across common engineering sentences', async () => {
  const { translateOffline, disposeOffline } = require('../src/offline');
  const root = resolve(__dirname, '..');
  const doc = prepare([
    'Use `power()` to compute the **average power** of the input signal $x[n]$.',
    'The **time complexity** of `fft()` is $O(n\\log n)$, where $n$ is the number of samples.',
    'If $x$ is negative, call `reset()` to **reset** the filter state.',
    'For each frame, multiply $x_i$ by $w_i$ and store the **result** in `output[i]`.',
    'Do **not** call `release()` before `sync()` has completed.',
    'Before running `build.sh`, check that `cmake` is installed.',
    'The process will **fail** if `timeout` is less than $0$.',
    'When $n$ is large, the cost of `sort()` is proportional to $n\\log n$.'
  ].join('\n\n'));
  try {
    const result = await translateWithContext(doc, rows => translateOffline(rows, { root }));
    assert.ok(result.used >= 6);
    assert.equal(result.used + result.fallback, 8);
    const protectedTokens = s => s.match(/<code>.*?<\/code>|<annotation [^>]*>.*?<\/annotation>/g).sort();
    assert.deepEqual(protectedTokens(result.html), protectedTokens(doc.render()));
    assert.equal(result.html.match(/<strong>/g).length, doc.render().match(/<strong>/g).length);
    assert.match(result.html, /平均功率/);
    assert.match(result.html, /时间复杂度/);
    assert.doesNotMatch(result.html, /QX[A-Z]/);
  } finally { disposeOffline(); }
});
