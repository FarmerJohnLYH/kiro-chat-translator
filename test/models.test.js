'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const {models, resolveModel, ranked} = require('../src/models');
const {translateCompatible} = require('../src/engine');
const {translateWithContext} = require('../src/context');
const {prepare} = require('../src/markdown');

const opts = {model:'custom',endpoint:'https://example.test/v1',ollamaModel:'qwen3:1.7b'};
const response = obj => new Response(JSON.stringify(obj));
const run = (config, texts, request, token='test-key') =>
  translateCompatible(texts, {config,request,token,signal:new AbortController().signal});

test('settings and picker agree, published metrics sort only within a benchmark',()=>{
  const settings = require('../package.json').contributes.configuration.properties['kiroTranslate.provider'];
  assert.deepEqual(settings.enum,models.map(m=>m.id));
  assert.equal(new Set(settings.enum).size,models.length);
  assert.equal(settings.default,'offline');
  const wmt = models.filter(m=>m.group==='wmt').map(m=>m.score);
  assert.deepEqual(wmt,[79.3,75.6,75.3,73.3,72.3,63.8,55.4]);
  assert.deepEqual(models.filter(m=>m.group==='gemma').map(m=>m.score),[1.86,2.07,2.66]);
  const scores = {};
  for (const [id,passed] of [['offline',8],['compatible',9],['deepl',0]]) scores[resolveModel(id,opts).fingerprint]={passed};
  assert.deepEqual(ranked(opts,scores).slice(0,3).map(x=>x.m.id),['compatible','offline','deepl']);
  assert.equal(ranked({...opts,model:'new-id'},scores)[0].m.id,'offline');
  assert.equal(ranked({...opts,endpoint:'https://new.test'},scores)[0].m.id,'offline');
});

test('local presets never accept a remote host, credentials in a URL, or cloud tags',()=>{
  for (const host of ['https://example.test','http://localhost.test','http://127.0.0.1@evil.example','https://example.test:8443/v1','file:///etc/']) {
    assert.throws(()=>resolveModel('qingqiu-9b',{localEndpoint:host}));
    assert.throws(()=>resolveModel('translategemma-4b',{ollamaEndpoint:host}));
  }
  for (const model of ['gpt-oss:120b-cloud','qwen3:cloud','gemma4:31b-cloud','x\ny']) {
    assert.throws(()=>resolveModel('ollama',{ollamaModel:model}));
  }
  assert.throws(()=>resolveModel('unconfigured'));
  assert.notEqual(resolveModel('deepl').keyId,resolveModel('deepl-free').keyId);
  assert.equal(resolveModel('qwen-mt-plus').keyId,resolveModel('qwen-mt-lite').keyId);
  assert.equal(resolveModel('offline').url,undefined);
});

test('all service profiles encode valid model-specific requests, never send tokens to local presets',async()=>{
  for (const m of models.filter(m=>m.id!=='offline')) {
    const c = resolveModel(m.id,opts), calls=[];
    const result = await run(c,['First','Second'],async (url,init)=>{
      calls.push({url,init});
      if (url===c.modelsUrl) return response({data:[{id:c.model}]});
      const body=JSON.parse(init.body);
      if (c.protocol==='deepl') return response({translations:[{text:'一'},{text:'二'}]});
      if (c.protocol==='google') return response({data:{translations:[{translatedText:'一'},{translatedText:'二'}]}});
      const content=body.messages.length===1 ? (body.messages[0].content.includes('First')?'一':'二') : '["一","二"]';
      return response(url.endsWith('/api/chat') ? {done:true,message:{content}} : {choices:[{message:{content}}]});
    });
    assert.deepEqual(result,['一','二'],m.id);
    const posts = calls.filter(({init})=>init.method==='POST');
    assert.equal(posts.length,['hy','qingqiu','translategemma','qwen-mt'].includes(c.protocol)?2:1);
    for(const {url,init} of calls){
      assert.equal(init.redirect,'error');
      assert.ok(!url.includes('test-key'));
      if(c.local) assert.doesNotMatch(JSON.stringify(init),/test-key/);
      if(init.method!=='POST')continue;
      assert.equal(url,c.url);
      const data=JSON.parse(init.body);
      assert.doesNotMatch(init.body,/test-key/);
      if (c.protocol==='google') assert.equal(init.headers['X-Goog-Api-Key'],'test-key');
      else if(c.protocol==='deepl')assert.equal(init.headers.Authorization,'DeepL-Auth-Key test-key');
      else {
        assert.equal(data.model,c.model);
        if (!c.local) assert.equal(init.headers.Authorization,'Bearer test-key');
        if(c.protocol==='qwen-mt')assert.deepEqual(data.translation_options,{source_lang:'auto',target_lang:'Chinese'});
        if(c.protocol==='deepseek')assert.equal(data.thinking.type,'disabled');
        if(c.protocol==='translategemma')assert.match(data.messages[0].content,/\n\n\n(First|Second)$/);
        if(c.protocol==='ollama')assert.equal(data.format.type,'array');
        if(c.protocol==='hy')assert.match(data.messages[0].content,/简体中文/);
        if(c.protocol==='qingqiu')assert.match(data.messages[0].content,/Simplified Chinese/);
      }
    }
  }
});

test('native Ollama protocol works with loopback HTTP and restores formula and code without exposing them',async t=>{
  const requests=[];
  const socket=http.createServer(async (req,res)=>{
    const bytes=[];
    for await (const b of req) bytes.push(b);
    const data=JSON.parse(Buffer.concat(bytes));
    requests.push([req.url,req.headers,data]);
    res.end(JSON.stringify({done:true,message:{content:JSON.stringify(['用 QXA 计算 QXB。'])}}));
  });
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
  t.after(()=>{socket.closeAllConnections();socket.close();});
  const c=resolveModel('gemma4-31b',{ollamaEndpoint:'http://127.0.0.1:'+socket.address().port});
  const doc=prepare('Use `privateFFT()` to compute $x^2$.');
  const result=await translateWithContext(doc, texts=>run(c,texts,fetch),{retryOnError:false});
  assert.equal(requests.length,1);
  assert.equal(requests[0][0],'/api/chat');
  assert.doesNotMatch(JSON.stringify(requests),/privateFFT|x\^2|test-key/);
  assert.match(result.html,/<code>privateFFT\(\)<\/code>/);
  assert.match(result.html,/class="katex"/);
  assert.doesNotMatch(result.html,/QXA|QXB/);
});

test('invalid local model name, missing key, HTTP errors and truncated replies do not trigger another request',async()=>{
  let calls=0;
  const c=resolveModel('hy-mt3-7b');
  await assert.rejects(run(c,['First'],async()=>{calls++;return response({data:[{id:'other'}]});}),/未列出/);
  assert.equal(calls,1);
  await assert.rejects(run(resolveModel('google'),['First'],async()=>{calls++;},''),/密钥/);
  assert.equal(calls,1);
  await assert.rejects(translateWithContext(prepare('Read $x$ now.'),texts=>run(resolveModel('deepseek-v4-pro'),texts,async()=>{
    calls++;return new Response('never log a private error',{status:429});
  }),{retryOnError:false}),/429/);
  assert.equal(calls,2);
  await assert.rejects(run(resolveModel('translategemma-4b'),['First'],async()=>response({done:true,done_reason:'length',message:{content:'译'}})),/格式异常/);
  await assert.rejects(run(resolveModel('qwen-mt-plus'),['First'],async()=>response({choices:[{finish_reason:'length',message:{content:'译'}}]})),/格式异常/);
});
