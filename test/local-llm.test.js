'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {EventEmitter}=require('node:events');
const {Readable}=require('node:stream');
const {translateLocal}=require('../src/local-llm.cjs');

const s='Please check the build.';
const model='qwen3:4b';
const profile='qwen4';
const inventory=(entry={})=>JSON.stringify({models:[{name:model,model,details:{format:'gguf'},...entry}]});
const delta=(content,extra={})=>JSON.stringify({model,message:{role:'assistant',content},done:false,...extra});
const end=delta('',{done:true,done_reason:'stop'});

// Intercept the HTTP transport entirely. The tests do not touch a real daemon.
function fake(t,replies){
  const requests=[];
  t.mock.method(http,'request',opts=>{
    const req=new EventEmitter();
    const reply=replies[requests.length];
    req.end=payload=>{
      requests.push({opts,payload});
      if (reply===undefined) return;
      const res=Readable.from(Array.isArray(reply)?reply:[Buffer.from(reply.body??reply)]);
      res.statusCode=reply.status??200;
      req.emit('response',res);
    };
    req.destroy=err=>{if(err) req.emit('error',err);};
    return req;
  });
  return requests;
}

test('only explicit profiles may start an Ollama request',async t=>{
 const requests=fake(t,[]);
 for(const key of [undefined,'auto','qwen3:8b','qwen4-cloud','qwen8:cloud','constructor','http://example.test']){
   await assert.rejects(translateLocal({s,profile:key}));
 }
 const c=new AbortController();
 c.abort();
 await assert.rejects(translateLocal({s,profile,signal:c.signal}),{name:'AbortError'});
 assert.equal(requests.length,0);
});

test('reject remote aliases, missing weights, redirects and malformed inventory before sending text',async t=>{
 const denied=[
   inventory({remote_host:'https://example.test'}),inventory({remote_model:'different'}),
   inventory({model:'qwen3:4b-cloud'}),inventory({details:{format:'remote'}}),
   {status:302,body:inventory()},'{}','{"models":[]}','bad json'
 ];
 const requests=fake(t,denied);
 for(const ignored of denied)await assert.rejects(translateLocal({s,profile}));
 assert.equal(requests.length,denied.length);
 for(const {opts,payload} of requests){
   assert.equal(opts.path,'/api/tags');
   assert.equal(opts.method,'GET');
   assert.equal(payload,undefined);
 }
});

for(const [key,tag] of [['qwen4','qwen3:4b'],['qwen8','qwen3:8b']]){
 test(key+' streams UTF-8 across byte and NDJSON boundaries without tools or thinking',async t=>{
   const data=Buffer.from([delta('请'),delta('检查构建。'),end].join('\r\n').replaceAll(model,tag));
   const i=data.indexOf('请')+1;
   const requests=fake(t,[inventory({name:tag,model:tag}),[data.subarray(0,i),data.subarray(i)]]);
   const seen=[];
   assert.equal(await translateLocal({s,profile:key,preview:v=>seen.push(v)}),'请检查构建。');
   assert.deepEqual(seen,['请','请检查构建。']);
   assert.deepEqual(requests.map(x=>x.opts.path),['/api/tags','/api/chat']);
   for(const {opts} of requests){
     assert.equal(opts.hostname,'127.0.0.1');
     assert.equal(opts.port,11434);
     assert.equal(opts.agent,false);
   }
   const body=JSON.parse(requests[1].payload);
   assert.equal(body.model,tag);
   assert.equal(body.think,false);
   assert.equal(body.stream,true);
   assert.equal(body.tools,undefined);
   assert.deepEqual(body.messages[1],{role:'user',content:s});
 });
}

test('reject incomplete, oversized, tool, cloud, and misleading content without returning backend details',async t=>{
 const denied=[
   delta('不完整'),delta('截断',{done:true,done_reason:'length'}),
   delta('不应出现',{remote_host:'remote'}),delta('错误模型',{model:'unlisted'}),
   delta('思考',{message:{role:'assistant',content:'',thinking:'思考'}}),
   delta('工具',{message:{role:'assistant',content:'',tool_calls:[{}]}}),
   delta('x'.repeat(4097)),delta('x'.repeat(530000)),
   delta('结果')+'\n'+end+'\n'+delta('多余内容'),
   delta('<think>'),end,'{"error":"'+s+'"}','{bad data}',{status:307,body:end}
 ];
 const requests=fake(t,denied.flatMap(x=>[inventory(),x]));
 for(const ignored of denied)await assert.rejects(translateLocal({s,profile}),{message:'本机 Ollama 模型不可用或响应不完整。'});
 assert.equal(requests.length,2*denied.length);
});

test('abort interrupts pending local request',async t=>{
 const requests=fake(t,[inventory()]);
 const c=new AbortController();
 const result=translateLocal({s,profile,signal:c.signal});
 setImmediate(()=>c.abort());
 await assert.rejects(result,{name:'AbortError'});
 assert.equal(requests.length,2);
});
