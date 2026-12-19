'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {once} = require('node:events');
const {createHash} = require('node:crypto');
const {inspectModel,installModel,modelInfo} = require('../src/ollama-install');
const pins = require('../scripts/qwen/pins.json');
const create = require('../models/qwen3/create.json');
const digest = data => createHash('sha256').update(data).digest('hex');

test('bundled GGUF metadata, prompt, generation defaults and license match the upstream pins',()=>{
  for (const [profile, scale] of [['qwen4','4b'],['qwen8','8b']]) {
    const pin = pins[scale];
    const spec = require('../models/qwen3/qwen3-'+scale+'-manifest.json');
    assert.deepEqual(modelInfo(profile),{model:pin.alias,bytes:pin.model.bytes});
    assert.equal(spec.release,'offline-qwen3-v1');
    assert.equal(spec.sha256,pin.model.sha256);
    for (const [index,p] of spec.parts.entries()) {
      assert.equal(p.name,'qwen3-'+scale+'-q4_k_m.gguf.part00'+(index+1));
      assert.match(p.sha256,/^[0-9a-f]{64}$/);
    }
    assert.deepEqual(Object.keys(create),['template','license','parameters']);
    assert.equal(digest(create.template),pin.template.sha256);
    assert.equal(digest(create.license),pin.license.sha256);
    const params = JSON.stringify(create.parameters).replaceAll('<','\\u003c').replaceAll('>','\\u003e');
    assert.equal(digest(params+'\n'),pin.params.sha256);
  }
});

// Real HTTP on an ephemeral loopback port, with tiny synthetic weights.
// No connection is made to a user's Ollama daemon or to an external server.
async function setup(t, profile='qwen4') {
  const spec = require('../models/qwen3/qwen3-'+(profile==='qwen4'?'4b':'8b')+'-manifest.json');
  const original = {...spec};
  const chunks = spec.parts.map((p,i)=>Buffer.alloc(43+i, 80+i));
  const gguf = Buffer.concat(chunks);
  spec.parts = spec.parts.map((p,i)=>({...p, bytes:chunks[i].length,sha256:digest(chunks[i])}));
  spec.sha256 = digest(gguf);
  t.after(()=>Object.assign(spec,original));
  const storage = await fs.mkdtemp(path.join(os.tmpdir(),'kt-model-'));
  t.after(()=>fs.rm(storage,{recursive:true,force:true}));
  const dir = path.join(storage,'weights-'+spec.sha256);
  const model = spec.model;
  const details = {format:'gguf', family:'qwen3',parameter_size:profile==='qwen4'?'4.0B':'8.2B'};
  const blobPath = '/api/blobs/sha256:'+spec.sha256;
  const entries = [{name:model,model,details}];
  const from = '# Ollama\n# FROM '+model+'\n\nFROM /home/test/.ollama/models/blobs/sha256-'+spec.sha256+'\n';
  const state = {installed:false,blob:false};
  const requests = [], downloads = [], events = [];
  const server = http.createServer(async(req,res)=>{
    const data = [];
    try {
      for await (const chunk of req) data.push(chunk);
    } catch (error) {
      if (error.code==='ECONNRESET') return;
      throw error;
    }
    const body = Buffer.concat(data);
    requests.push({method:req.method,url:req.url,headers:req.headers,body});
    function send(status,value) {
      res.writeHead(status,{'Content-Type':'application/json'});
      res.end(value===undefined ? '' : JSON.stringify(value));
    }
    if (state.intercept?.(req,res,send)) return;
    if (req.url==='/api/tags') return send(200,{models:state.installed ? entries : []});
    if (req.url==='/api/show') return state.installed
      ? send(200,{details, modelfile:from})
      : send(404,{error:'model not found'});
    if (req.url===blobPath && req.method==='HEAD') return send(state.blob?200:404);
    if (req.url===blobPath && req.method==='POST') {
      state.blob = body.equals(gguf);
      return send(state.blob?201:400);
    }
    if (req.url==='/api/create' && state.blob) {
      state.installed = true;
      return send(200,{status:'success'});
    }
    send(500,{error:'not expected'});
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const port = server.address().port;
  t.after(()=>{server.close();server.closeAllConnections();});
  const request = http.request;
  t.mock.method(http,'request',opts=>{
    assert.equal(opts.hostname,'127.0.0.1');
    assert.equal(opts.protocol,'http:');
    assert.equal(opts.port,11434);
    assert.equal(opts.agent,false);
    return request({...opts,port});
  });
  const controller = new AbortController();
  const options = {
    profile, storage, signal:controller.signal, progress:event=>events.push(event),
    download:async ({url,bytes,sha256,file,signal,onBytes})=>{
      const index = spec.parts.findIndex(p=>path.basename(file)===p.name);
      const part = spec.parts[index];
      assert.equal(url,'https://github.com/FarmerJohnLYH/kiro-chat-translator/releases/download/offline-qwen3-v1/'+part.name);
      assert.equal(signal,controller.signal);
      assert.equal(bytes,part.bytes);
      assert.equal(sha256,part.sha256);
      assert.equal(path.dirname(file),dir);
      downloads.push(file);
      await fs.writeFile(file,chunks[index]);
      onBytes(bytes);
    }
  };
  return {options,profile,controller,state,requests,events,downloads,model,spec,gguf,blobPath,entries,dir,server};
}

for (const profile of ['qwen4','qwen8']) {
  test(profile+' streams verified weight parts into Ollama and detects repeat installs offline',async t=>{
    const {state,options,requests,downloads,model,spec,gguf,events,blobPath,dir} = await setup(t,profile);
    await installModel(options);
    assert.equal(state.installed,true);
    assert.equal(downloads.length,spec.parts.length);
    const [upload] = requests.filter(r=>r.url===blobPath && r.method==='POST');
    assert.deepEqual(upload.body,gguf);
    assert.equal(upload.headers['content-length'],String(gguf.length));
    assert.equal(upload.headers['content-type'],'application/octet-stream');
    const createReq = requests.find(r=>r.url==='/api/create');
    assert.deepEqual(JSON.parse(createReq.body),{
      model, files:{'model.gguf':'sha256:'+spec.sha256},stream:false,...create
    });
    for (const stage of ['weights','assemble','import']) {
      const steps = events.filter(e=>e.stage===stage);
      assert.ok(steps.every(e=>e.total===gguf.length));
      assert.equal(steps.at(-1).received,gguf.length);
    }
    await assert.rejects(fs.stat(dir),{code:'ENOENT'});
    assert.deepEqual(await inspectModel(profile),{service:'running',model:'present'});
    requests.length=0;
    await installModel(options);
    assert.equal(downloads.length,spec.parts.length);
    assert.deepEqual(requests.map(r=>r.url),['/api/tags','/api/show']);
  });
}

test('a cached Ollama blob skips GitHub and avoids duplicate uploads',async t=>{
  const {options,state,downloads,requests,blobPath} = await setup(t);
  state.blob=true;
  await installModel(options);
  assert.equal(state.installed,true);
  assert.equal(downloads.length,0);
  assert.deepEqual(requests.filter(r=>r.url===blobPath).map(r=>r.method),['HEAD']);
});

test('untrusted profiles, remote aliases, non-GGUFs and ambiguous aliases are never installed',async t=>{
  const {options,state,requests,downloads,entries,model} = await setup(t);
  for (const profile of ['constructor','__proto__','qwen4-cloud','qwen3:8b','fast',undefined]) {
    await assert.rejects(inspectModel(profile));
    await assert.rejects(installModel({...options,profile}));
  }
  assert.equal(requests.length,0);
  const [entry] = entries;
  state.installed=true;
  for (const extra of [{remote_host:'https://remote.example'}, {remote_model:'cloud'},
    {model:'different'}, {details:{format:'remote'}}, {name:'library/'+model},
    {details:{...entry.details,family:'llama'}}, {details:{...entry.details,parameter_size:'8.2B'}},
    {name:'registry.ollama.ai/library/QWEN3:4b'}]) {
    entries[0] = {...entry,...extra};
    assert.equal((await inspectModel(options.profile)).model,'conflict');
    await assert.rejects(installModel(options),/未覆盖/);
  }
  entries[0] = entry;
  entries.push(entry);
  await assert.rejects(installModel(options),/未覆盖/);
  assert.ok(requests.every(r=>r.url==='/api/tags'));
  assert.equal(downloads.length,0);
});

test('verify only first FROM, windows paths, and detect aliases missing from /tags',async t=>{
  const {options,state,spec,entries} = await setup(t);
  const path = 'C:\\Users\\User Name\\.ollama\\models\\blobs\\sha256-'+spec.sha256;
  let modelfile = 'FROM "'+path+'"\r\nTEMPLATE """text"""';
  state.intercept = (req,res,send)=>{
    if (req.url!=='/api/show') return false;
    send(200,{details:entries[0].details,modelfile});
    return true;
  };
  await assert.rejects(installModel(options),/未覆盖/);
  state.installed = true;
  assert.equal((await inspectModel(options.profile)).model,'present');
  modelfile = 'FROM remote-model\n'+modelfile;
  await assert.rejects(installModel(options),/未覆盖/);
});

test('accept existing local Qwen quantizations, but require exact GGUF after import',async t=>{
  const {options,state,entries,downloads} = await setup(t);
  entries[0].details.quantization_level='Q4_0';
  state.intercept = (req,res,send)=>{
    if (req.url!=='/api/show' || !state.installed) return false;
    send(200,{details:entries[0].details,modelfile:'FROM /models/sha256-'+'1'.repeat(64)});
    return true;
  };
  state.installed=true;
  assert.equal((await inspectModel(options.profile)).model,'present');
  await installModel(options);
  assert.equal(downloads.length,0);
  state.installed=false;
  await assert.rejects(installModel(options),/未覆盖/);
  assert.equal(downloads.length,2);
});

test('re-check an alias after upload, refuse a false success response and retain reusable parts',async t=>{
  const {options,state,requests,downloads} = await setup(t);
  state.intercept = (req,res,send)=>{
    if (state.blob && req.url==='/api/tags') {
      send(200,{models:[{name:'qwen3:4b',remote_model:'cloud'}]});
      return true;
    }
  };
  await assert.rejects(installModel(options),/未覆盖/);
  assert.equal(requests.some(r=>r.url==='/api/create'),false);
  state.intercept = (req,res,send)=>{
    if (req.url==='/api/create') {
      send(200,{status:'success'});
      return true;
    }
  };
  await assert.rejects(installModel(options),/Ollama/);
  for (const file of downloads) await fs.access(file);
  state.intercept = undefined;
  await installModel(options);
  assert.equal(downloads.length,2);
  for (const file of downloads) await assert.rejects(fs.stat(file),{code:'ENOENT'});
});

test('bad aggregate digest and unsafe cache directories fail before upload',async t=>{
  const {options,requests,dir,downloads} = await setup(t);
  await fs.writeFile(dir,'other file');
  await assert.rejects(installModel(options));
  assert.equal(downloads.length,0);
  assert.equal(await fs.readFile(dir,'utf8'),'other file');
  await fs.unlink(dir);
  const valid = options.download;
  await assert.rejects(installModel({...options,download:async part=>{
    await valid(part);
    await fs.writeFile(part.file,Buffer.alloc(part.bytes));
  }}),/SHA-256/);
  assert.ok(!requests.some(r=>r.url==='/api/create' || (r.method==='POST' && r.url.startsWith('/api/blobs/'))));
});

test('cancellation after one part stops new downloads and leaves verified data for resume',async t=>{
  const {options,controller,downloads,state} = await setup(t);
  await assert.rejects(installModel({...options,progress:()=>controller.abort()}),{name:'AbortError'});
  assert.equal(downloads.length,1);
  await fs.access(downloads[0]);
  assert.equal(state.blob,false);
  await assert.rejects(inspectModel(options.profile,controller.signal),{name:'AbortError'});
});

for (const stage of ['assemble','import']) {
  test('abort during '+stage+' preserves the parts and never creates an alias',async t=>{
    const {options,controller,downloads,requests} = await setup(t);
    const progress = event=>{
      if (event.stage===stage && event.received>0) controller.abort();
    };
    await assert.rejects(installModel({...options,progress}),{name:'AbortError'});
    assert.equal(requests.some(req=>req.url==='/api/create'),false);
    for (const file of downloads) await fs.access(file);
  });
}

test('a stalled request is cancellable, malformed and redirected services are unavailable, refused means stopped',async t=>{
  const {options,controller,downloads,state,server} = await setup(t);
  for (const [status,body] of [[307,{}],[200,{models:[null]}],[200,{models:[],error:'sensitive'}],
    [200,'invalid'],[200,{models:[],payload:'x'.repeat(1024*1024)}]]) {
    state.intercept=(req,res,send)=>{send(status,body); return true;};
    assert.equal((await inspectModel(options.profile)).service,'unavailable');
    await assert.rejects(installModel(options),/Ollama/);
  }
  assert.equal(downloads.length,0);
  state.intercept=()=>{controller.abort();return true;};
  await assert.rejects(installModel(options),{name:'AbortError'});
  await new Promise(resolve=>server.close(resolve));
  assert.equal((await inspectModel(options.profile)).service,'stopped');
});

test('only an unexpired, already loaded, matching local model can reduce the memory requirement',async t=>{
  const {options,state,entries}=await setup(t);
  const {resident}=require('../src/ollama-install');
  const item={...entries[0],size:2600000000,expires_at:new Date(Date.now()+300000).toISOString()};
  state.intercept=(req,res,send)=>{
    if(req.url!=='/api/ps')return false;
    send(200,{models:[item]});
    return true;
  };
  assert.equal(await resident(options.profile),true);
  assert.equal(await resident('qwen8'),false);
  item.remote_host='external';
  assert.equal(await resident(options.profile),false);
  delete item.remote_host;
  item.expires_at=new Date().toISOString();
  assert.equal(await resident(options.profile),false);
});

for(const lost of ['blob','create','write'])test('recover interrupted local '+lost+' without a second download',async t=>{
  const {options,state,spec,requests,downloads,blobPath}=await setup(t);
  let once=true;
  state.intercept=(req,res)=>{
    if(!once || req.method!=='POST' || req.url!==(lost==='create'?'/api/create':blobPath))return false;
    once=false;
    if(lost==='blob')state.blob=true;
    if(lost==='create')state.installed=true;
    res.destroy();
    return true;
  };
  await installModel(options);
  assert.equal(state.installed,true);
  assert.equal(downloads.length,spec.parts.length);
  assert.equal(requests.filter(r=>r.method==='POST' && r.url===blobPath).length,lost==='write'?2:1);
  assert.equal(requests.filter(r=>r.url==='/api/create').length,1);
});
