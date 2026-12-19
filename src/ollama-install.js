'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');
const {constants} = require('node:fs');
const http = require('node:http');
const {createHash} = require('node:crypto');
const {once} = require('node:events');
const {pipeline} = require('node:stream/promises');
const {setTimeout:delay}=require('node:timers/promises');

// Bundled with the extension. Never fetch filenames, checksums, a Modelfile,
// or an endpoint from the workspace, another extension, or the release server.
const create = require('../models/qwen3/create.json');
const manifests = new Map([
  ['qwen4', require('../models/qwen3/qwen3-4b-manifest.json')],
  ['qwen8', require('../models/qwen3/qwen3-8b-manifest.json')]
]);
const base = 'https://github.com/FarmerJohnLYH/kiro-chat-translator/releases/download/offline-qwen3-v1/';

function manifest(profile) {
  const spec = manifests.get(profile);
  if (!spec) throw Error('请选择已验证的 Qwen3 模型。');
  return spec;
}

function modelInfo(profile) {
  const {model,parts} = manifest(profile);
  return {model, bytes:parts.reduce((n,p)=>n+p.bytes,0)};
}

const failed = () => Error('本机 Ollama 接口异常，请检查服务版本及磁盘空间后重试。');
const conflict = model => Error('已有同名模型 ' + model + '，权重不同或无法确认来源，未覆盖。');

// Use an independent loopback socket even with remote SSH, proxy settings,
// or OLLAMA_HOST. No redirects. Never surface backend data as error text.
async function request(method, route, signal, {json, stream, bytes, timeout=5000}={}) {
  signal?.throwIfAborted();
  const body = json && Buffer.from(JSON.stringify(json));
  const headers = body || stream ? {
    'Content-Type':body ? 'application/json' : 'application/octet-stream',
    'Content-Length':body ? body.length : bytes
  } : {};
  const req = http.request({
    protocol:'http:', hostname:'127.0.0.1', port:11434, agent:false,
    method, path:'/api/'+route, headers, signal
  });
  const timer = setTimeout(()=>req.destroy(failed()),timeout);
  try {
    // Read the reply as soon as it arrives. The server can accept the last
    // byte while the asynchronous file iterator still closes its descriptor.
    const response = once(req,'response').then(async ([res])=>{
      const chunks=[];
      let size=0;
      for await(const chunk of res) {
        size+=chunk.length;
        if(size>1024*1024)throw failed();
        chunks.push(chunk);
      }
      return {status:res.statusCode,chunks};
    });
    const sending=stream ? pipeline(stream,req,{signal}) : req.end(body);
    const [{status,chunks}]=await Promise.all([response,sending]);
    signal?.throwIfAborted();
    if(method==='HEAD' || stream)return {status};
    const data = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
    if (!data || Array.isArray(data) || typeof data!=='object') throw failed();
    return {status, data};
  } catch (error) {
    signal?.throwIfAborted();
    if (route==='tags' && error.code==='ECONNREFUSED') throw error;
    throw failed();
  } finally {
    clearTimeout(timer);
    req.destroy();
  }
}

function isLocal(item,model) {
  const details = item.details;
  if (details?.format!=='gguf' || details.family!=='qwen3' || typeof details.parameter_size!=='string' ||
      item.remote_model || item.remote_host || (item.model!==undefined && item.model!==model)) return false;
  const scale = /^(4|8)(?:\.\d+)?B$/i.exec(details.parameter_size)?.[1];
  return scale && model==='qwen3:'+scale+'b';
}
const normalized = name => name?.trim().toLowerCase().replace(/^(?:registry\.ollama\.ai\/)?library\//,'');

async function inspectModel(profile, signal, requirePinned=false) {
  const {model,sha256} = manifest(profile);
  const state = model => ({service:'running',model});
  try {
    const {status, data} = await request('GET','tags',signal);
    if (status!==200 || data.error || !Array.isArray(data.models) || data.models.some(item=>
      typeof item?.name!=='string' || !item.name.trim() ||
      (item.model!==undefined && typeof item.model!=='string'))) throw failed();
    const aliases = data.models.filter(item=>
      normalized(item.name)===model || normalized(item.model)===model);
    const [item] = aliases;
    if (aliases.length>1 || (item && (item.name!==model || !isLocal(item,model)))) return state('conflict');

    // /tags reports a manifest digest, NOT the digest of the GGUF. Match
    // the first FROM exactly as the standalone offline importer does. Check
    // /show even for absent tags to protect aliases omitted from /tags.
    const show = await request('POST','show',signal,{json:{model}, timeout:15000});
    if (show.status===404 && typeof show.data.error==='string') return state(item?'conflict':'missing');
    if (show.status!==200 || show.data.error) throw failed();
    if (!item || !isLocal(show.data,model) || typeof show.data.modelfile!=='string') return state('conflict');
    const from = /^FROM[ \t]+([^\r\n]+)/im.exec(show.data.modelfile)?.[1].trim();
    const digest = /^"?(?:(?:[a-z]:)?[\\/](?![\\/])(?:[^"\r\n]*[\\/])?)?sha256[-:]([a-f\d]{64})"?$/i.exec(from)?.[1];
    // An existing local Qwen3 GGUF can use a different quantization. Only
    // our own newly imported weights must match the exact release digest.
    return state(digest && (!requirePinned || digest===sha256) ? 'present' : 'conflict');
  } catch (err) {
    signal?.throwIfAborted();
    return {service:err.code==='ECONNREFUSED'?'stopped':'unavailable', model:'missing'};
  }
}

// A loaded model already owns most of its memory. Avoid budgeting the GGUF
// twice, but keep a minimum reserve for the extension and decoder.
async function resident(profile,signal) {
  const {model}=manifest(profile);
  try {
    const {status,data}=await request('GET','ps',signal,{timeout:1500});
    return status===200 && !data.error && Array.isArray(data.models) &&
      data.models.some(item=>item.name===model && isLocal(item,model) &&
        Number.isFinite(item.size) && item.size>0 && Date.parse(item.expires_at)>Date.now()+5000);
  } catch {
    signal?.throwIfAborted();
    return false;
  }
}

async function missing(profile, signal, requirePinned=false) {
  const state = await inspectModel(profile,signal,requirePinned);
  if (state.service!=='running') throw failed();
  if (state.model==='conflict') throw conflict(manifest(profile).model);
  return state.model==='missing';
}

// Read in order with bounded memory. Verify the full file locally before
// uploading. The server independently checks the requested blob digest.
// No second copy of the GGUF is assembled in the extension cache.
async function* readParts(dir, spec, signal, report) {
  let received = 0, last = 0;
  for (const part of spec.parts) {
    signal?.throwIfAborted();
    const file = path.join(dir,part.name);
    const before = await fs.lstat(file);
    if (!before.isFile() || before.nlink!==1 || before.size!==part.bytes) throw Error('模型分片不完整。');
    const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    try {
      const at = received;
      const stat = await handle.stat();
      if (stat.ino!==before.ino || stat.dev!==before.dev) throw Error('模型分片已被替换。');
      const input = handle.createReadStream({highWaterMark:1024*1024, end:part.bytes-1, autoClose:false, signal});
      for await (const chunk of input) {
        signal?.throwIfAborted();
        yield chunk;
        received += chunk.length;
        if (Date.now()-last>=200) {
          report(received);
          last = Date.now();
        }
      }
      if (received-at!==part.bytes) throw Error('模型分片不完整。');
    } finally {
      await handle.close();
    }
  }
  report(received);
}

async function installModel({profile, storage, download, signal, progress}) {
  const spec = manifest(profile);
  const {model,bytes:total} = modelInfo(profile);
  if (!await missing(profile,signal)) return;
  const blob = 'blobs/sha256:'+spec.sha256;
  const head = await request('HEAD',blob,signal);
  if (![200,404].includes(head.status)) throw failed();
  if (!path.isAbsolute(storage)) throw Error('模型缓存目录无效。');
  const dir = path.join(storage,'weights-'+spec.sha256);
  const report = (stage, received) => progress?.({stage,received,total});
  await fs.mkdir(dir,{recursive:true,mode:0o700});
  const stat = await fs.lstat(dir);
  if (!stat.isDirectory() || (process.getuid && (stat.uid!==process.getuid() || (stat.mode & 0o077)))) {
    throw Error('模型缓存目录不安全。');
  }
  if (head.status===404) {
    let offset = 0;
    for (const part of spec.parts) {
      signal?.throwIfAborted();
      await download({
        url:base+part.name, bytes:part.bytes, sha256:part.sha256, file:path.join(dir,part.name), signal,
        onBytes:n=>report('weights',offset+n)
      });
      offset += part.bytes;
    }
    const hash = createHash('sha256');
    report('assemble',0);
    for await (const chunk of readParts(dir,spec,signal,n=>report('assemble',n))) hash.update(chunk);
    if (hash.digest('hex')!==spec.sha256) throw Error('合并后的模型 SHA-256 校验失败，未导入。');
    // Reconcile lost acknowledgements against the digest in the local
    // store. Repeat only the loopback copy, never the GitHub download.
    for(let attempt=0;attempt<2;attempt++) {
      report('import',0);
      let upload;
      try {
        upload=await request('POST',blob,signal,{
          stream:readParts(dir,spec,signal,n=>report('import',n)),
          bytes:total,timeout:30*60*1000
        });
      } catch { signal?.throwIfAborted(); }
      if(upload && [200,201].includes(upload.status))break;
      if(upload && upload.status<500)throw failed();
      await delay(400,undefined,{signal});
      const confirm=await request('HEAD',blob,signal);
      if(confirm.status===200)break;
      if(confirm.status!==404 || attempt)throw Error('Ollama 未能保存模型权重。请检查磁盘空间后重试。');
    }
  }
  report('import',total);
  // Recheck the alias before every create. A concurrent or conflicting
  // assignment must not be overwritten, even if the last response was lost.
  for(let attempt=0;attempt<2;attempt++) {
    if(!await missing(profile,signal,true))break;
    let result;
    try {
      result=await request('POST','create',signal,{
        json:{model,files:{'model.gguf':'sha256:'+spec.sha256},...create,stream:false},
        timeout:5*60*1000
      });
    } catch { signal?.throwIfAborted(); }
    if(!await missing(profile,signal,true))break;
    if(attempt || (result && result.status>=400 && result.status<500))
      throw Error('Ollama 未能注册模型。请检查服务版本及磁盘空间后重试。');
    await delay(500,undefined,{signal});
  }
  // A cancelled install retains verified parts for resume. Only remove
  // the known files after Ollama itself reports the expected local weights.
  for (const part of spec.parts) await fs.unlink(path.join(dir,part.name)).catch(()=>{});
  await fs.rmdir(dir).catch(()=>{});
}

module.exports = {inspectModel, installModel, modelInfo, resident};
