'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { service, translateCompatible } = require('../src/engine');
const { prepare } = require('../src/markdown');

test('only HTTPS or explicit loopback, keys are scoped to the normalized URL', () => {
  const api = service('http://localhost:11434/v1/', 'test');
  assert.equal(api.url, 'http://localhost:11434/v1/chat/completions');
  assert.equal(service(api.url, 'different').keyId, api.keyId);
  assert.notEqual(service('http://localhost:11434/v2', 'test').keyId, api.keyId);
  for (const url of ['http://localhost.example.com/v1', 'file:///test', 'https://abc:q@test/v1',
    'https://example.test/v1?key=1', 'http://192.168.0.2']) {
    assert.throws(() => service(url, 'test'));
  }
});

const defaults = {config: service('https://example.test/v1','model'), token: 'mocktoken', onProgress() {}, signal: new AbortController().signal};
const mockResponse = content => new Response(JSON.stringify({choices:[{message:{content}}]}));

test('compatible service receives only text leaves, keeps order across multiple requests', async () => {
  const doc = prepare('Read [the document](https://private.example) for $x^2$ and ' + '\x60secret()\x60.');
  let count = 0;
  const input = doc.texts.concat(Array.from({length:38},(_,i)=>'message '+i));
  const output = await translateCompatible(input, { ...defaults, request: async (url, init) => {
    assert.equal(url, defaults.config.url);
    assert.equal(init.headers.Authorization,'Bearer mocktoken');
    assert.equal(init.redirect, 'error');
    assert.doesNotMatch(init.body,/private\.example|secret\(\)|x\^2/);
    const texts = JSON.parse(JSON.parse(init.body).messages[1].content);
    count++;
    return mockResponse(JSON.stringify(texts.map(t => '译' + t)));
  }});
  assert.equal(count,2);
  assert.deepEqual(output, input.map(t => '译' + t));
});

test('malformed or incomplete model replies cannot replace the source', async () => {
  for (const content of ['oops', '[]', '["a","b"]', '[false]', '[""]']) {
    await assert.rejects(translateCompatible(['test'], { ...defaults, request: async () => mockResponse(content) }), /格式异常/);
  }
  await assert.rejects(translateCompatible(['test'], { ...defaults, request: async () => new Response('hidden',{status:403}) }), /403/);
  await assert.rejects(translateCompatible(['test'], { ...defaults, signal: AbortSignal.abort() }), {name:'AbortError'});
});

