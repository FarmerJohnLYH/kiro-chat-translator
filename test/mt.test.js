'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { encode, decode } = require('../src/mt');
const { prepare } = require('../src/markdown');

const group = Object.freeze(['Open the port.', 'Restart the server.']);
const expected = ['打开端口。', '重新启动服务器。'];
const deepl = { protocol: 'deepl' };
const google = { protocol: 'google' };

test('DeepL uses quality mode and only the supplied prose for context', () => {
  assert.deepEqual(encode(deepl, group, 'mock:fx'), {
    headers: { 'Content-Type': 'application/json', Authorization: 'DeepL-Auth-Key mock:fx' },
    body: { text: group, target_lang: 'ZH-HANS', model_type: 'quality_optimized', context: group.join(' ') }
  });
  assert.equal(encode(deepl, [group[0]], 'mock').body.context, undefined);
  assert.deepEqual(decode(deepl, {
    translations: expected.map(text => ({ detected_source_language: 'EN', text }))
  }), expected);
});

test('Google Basic v2 requests plain text, with the key only in a header', () => {
  assert.deepEqual(encode(google, group, 'mock'), {
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': 'mock' },
    body: { q: group, target: 'zh-CN', format: 'text' }
  });
  assert.deepEqual(decode(google, {
    data: { translations: expected.map(translatedText => ({ detectedSourceLanguage: 'en', translatedText })) }
  }), expected);
});

test('invalid keys, unknown protocols and malformed responses fail without leaking details', () => {
  for (const config of [deepl, google]) {
    for (const key of [undefined, '  ', 'mock\r\nX-Test: bad']) {
      assert.throws(() => encode(config, group, key), /密钥/);
    }
    for (const translations of [null, {}, [null], [{ text: 42, translatedText: 42 }]]) {
      assert.throws(() => decode(config, { translations, data: { translations } }), /格式异常/);
    }
  }
  assert.throws(() => encode({}, group, 'mock'), /翻译协议/);
  assert.throws(() => decode({}, {}), /翻译协议/);
});

test('provider HTML remains literal and source math and code stay local', () => {
  const doc = prepare('Check $x^2$ and `secret()`.');
  const payload = '<img src=x onerror=alert(1)> & **格式**';
  for (const config of [deepl, google]) {
    const { body } = encode(config, doc.texts, 'mock');
    assert.doesNotMatch(JSON.stringify(body), /secret|x\^2/);
    const rows = doc.texts.map(() => ({ text: payload, translatedText: payload }));
    const html = doc.render(decode(config, { translations: rows, data: { translations: rows } }));
    assert.doesNotMatch(html, /<img|<strong>/);
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt; &amp; \*\*格式\*\*/);
    assert.match(html, /class="katex"/);
    assert.match(html, /<code>secret\(\)<\/code>/);
  }
});
