'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { prepare } = require('../src/markdown');

test('translate text leaves and retain headings, quotes, lists, emphasis, links and tables', () => {
  const doc = prepare([
    '# Main idea', '',
    '> **Read this** and *inspect* [the docs](https://example.test/s?x=5&k=7).', '',
    '1. Select `input.cpp`.', '2. Run the app.', '',
    '| Name | Size |', '|:-----|-----:|', '| Sample | 128 |'
  ].join('\n'));
  assert.deepEqual(doc.texts, ['Main idea', 'Read this', 'and', 'inspect', 'the docs',
    'Select', 'Run the app.', 'Name', 'Size', 'Sample']);
  const html = doc.render(['主旨', '阅读本文', '并', '查看', '文档', '选择', '运行应用。', '名称', '大小', '样例']);
  assert.match(html, /<h1>主旨<\/h1>/);
  assert.match(html, /<blockquote>\s*<p><strong>阅读本文<\/strong> 并 <em>查看<\/em>/);
  assert.ok(html.includes('href="https://example.test/s?x=5&amp;k=7"'));
  assert.ok(html.includes('>文档</a>'));
  assert.match(html, /<ol>\s*<li>选择 <code>input.cpp<\/code>\.<\/li>/);
  assert.match(html, /<table>[\s\S]*<th[^>]*>大小<\/th>[\s\S]*>样例<\/td>[\s\S]*>128<\/td>/);
});

test('TeX stays local in inline, multiline, lists, quotes and math fences', () => {
  const doc = prepare([
    'For $x_i^2 + y$ and \\(a \\cdot b\\):',
    '$$', '\\begin{aligned}', 'a &= b + c \\\\', 'd &= e', '\\end{aligned}', '$$',
    'Then', '\\[', '\\frac{m}{n}', '\\]', '',
    '- $$\\alpha$$', '', '> \\[z=5\\]', '',
    '```math', '\\sqrt{x}', '```'
  ].join('\n'));
  assert.deepEqual(doc.texts, ['For', 'and', 'Then']);
  const html = doc.render(['对于', '和', '然后']);
  assert.equal((html.match(/class="katex"/g) || []).length, 7);
  assert.equal((html.match(/class="katex-display"/g) || []).length, 5);
  assert.ok(html.includes('\\frac{m}{n}'));
  assert.ok(html.includes('对于'));
  assert.doesNotMatch(html, /tex-fallback/);
});

test('skip fenced, indented and inline code, URLs, email, images and Han-only text', () => {
  const doc = prepare([
    'Use `privateKey = 3`.', '',
    '```cpp', 'int value = 1 < 2; // $hidden$', '```', '', '    constant = SECRET', '',
    'See https://example.com/a?a=x, <reader@example.org> or [docs](https://example.org/b).',
    '![alt](https://example.test/pixel.png)', '已完成。'
  ].join('\n'));
  assert.deepEqual(doc.texts, ['Use', 'See', 'or', 'docs']);
  const html = doc.render(['使用', '参阅', '或', '文档']);
  assert.match(html, /<code class="language-cpp">int value = 1 &lt; 2; \/\/ \$hidden\$/);
  assert.ok(html.includes('constant = SECRET'));
  assert.ok(html.includes('已完成。'));
  assert.doesNotMatch(html, /<img|pixel\.png|class="katex"/);
});

test('malicious source and translators cannot inject markup, local links or KaTeX HTML', () => {
  const doc = prepare([
    'Original', 'Text <code>hidden</code> here.', '<img src="https://example.org/pixel" onerror="steal()">', '',
    '<script type="module">', 'privateCall()', '</script>', '',
    '[run](command:bad) [a](javascript:bad) [file](file:///tmp/secret)',
    '$\\href{javascript:run}{X}$ and $\\includegraphics{https://example.org/image}$'
  ].join('\n'));
  for (const html of [doc.render(), doc.render(doc.texts.map(() => '<script>hack()</script> [run](command:bad)'))]) {
    assert.doesNotMatch(html, /<(?:img|script|iframe|object|embed)\b|\bhref\s*=/i);
  }
  assert.match(doc.render(['<script>']), /&lt;script&gt;/);
  assert.doesNotMatch(doc.texts.join(' '), /hidden|steal|privateCall|pixel/);
});

test('bad TeX stays readable and escaped, dollar prices and escaped dollars stay literal', () => {
  const doc = prepare('Pay $5 or $10 and \\$12. Use $\\unknowncmd{<x>}$');
  const html = doc.render();
  assert.ok(html.includes('Pay $5 or $10 and $12.'));
  assert.ok(html.includes('<code class="tex-fallback">\\unknowncmd{&lt;x&gt;}</code>'));
  assert.ok(!doc.texts.join('').includes('unknowncmd'));
});

test('partial translation and toggling never mutate the source or reparse model output', () => {
  const doc = prepare('A sentence with &amp; escaped \\*literal\\*.\n\nSecond paragraph.');
  assert.deepEqual(doc.texts, ['A sentence with & escaped *literal*.', 'Second paragraph.']);
  const original = doc.render();
  const translated = doc.render(['**译文** & <u>', ' ']);
  assert.ok(translated.includes('**译文** &amp; &lt;u&gt;'));
  assert.ok(translated.includes('Second paragraph.'));
  assert.equal(doc.render(), original);
  assert.equal(prepare('').render(), '');
});

test('table pipes in absolute values, norms and inline code stay inside their cells', () => {
  const doc = prepare([
    '| Expression | Label |', '| --- | --- |',
    '| $|x_i|^2$ | Power |', '| \\(\\|y\\|_2\\) | Norm |',
    '| \x60a | b\x60 | Bitwise OR |', '', '~~~js', 'const expr = "$|x|$";', '~~~'
  ].join('\n'));
  assert.deepEqual(doc.texts,['Expression','Label','Power','Norm','Bitwise OR']);
  const html=doc.render(['表达式','名称','功率','范数','按位或']);
  assert.equal((html.match(/class="katex"/g)||[]).length,2);
  assert.match(html,/\|x_i\|\^2/);
  assert.ok(html.includes('\\|y\\|_2'));
  assert.match(html,/<code>a \| b<\/code>/);
  assert.ok(html.includes('$|x|$'));
  assert.equal((html.match(/<td>/g)||[]).length,6);
});
