'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {workspaceKey} = require('./sessions');

async function children(dir, pattern, files=false) {
  const entries = await fs.readdir(dir,{withFileTypes:true}).catch(()=>[]);
  return entries.filter(e => (files ? e.isFile() : e.isDirectory()) && pattern.test(e.name))
    .map(e=>path.join(dir,e.name)).sort().reverse();
}

async function* candidates(root,codex,folders) {
  if (!codex) {
    for (const folder of folders) {
      const dir = path.join(root,folder.replace(/[^a-z0-9]/gi,'-'));
      if ((await fs.lstat(dir).catch(()=>null))?.isDirectory())
        yield* await children(dir,/\.jsonl$/,true);
    }
    return;
  }
  for (const year of await children(root,/^\d{4}$/))
    for (const month of await children(year,/^\d\d$/))
      for (const day of await children(month,/^\d\d$/))
        yield* await children(day,/^rollout-.*\.jsonl$/,true);
}

async function read(file,start,size) {
  const b=Buffer.alloc(size);
  return b.toString('utf8',0,(await file.read(b,0,size,start)).bytesRead);
}

async function parse(name,codex,allowed,signal) {
  const file=await fs.open(name,'r');
  try {
    const {size,mtimeMs}=await file.stat();
    const first=await read(file,0,Math.min(size,524288));
    if(codex) {
      const meta=JSON.parse(first.split('\n',1)[0]);
      if(meta.type!=='session_meta' || meta.payload?.source?.subagent ||
         !allowed.has(workspaceKey([meta.payload?.cwd]))) return [];
    }
    const start=Math.max(0,size-2097152);
    const tail=size===Buffer.byteLength(first)?first:await read(file,start,size-start);
    const rows=tail.split('\n');
    if(start) rows.shift();
    const result=new Map();
    for (const line of rows) {
      signal.throwIfAborted();
      let r;
      try {r=JSON.parse(line);} catch {continue;}
      if (!r || r.isSidechain || r.isMeta) continue;
      const msg=codex?r.payload:r.message;
      if(codex ? r.type!=='response_item'||msg?.type!=='message' :
        r.type!=='assistant'||!allowed.has(workspaceKey([r.cwd]))) continue;
      if(msg?.role!=='assistant'||!Array.isArray(msg.content)) continue;
      const text=msg.content.filter(b=>b?.type===(codex?'output_text':'text') && typeof b.text==='string')
        .map(b=>b.text).join('\n\n');
      if(!text.trim()) continue;
      result.set(r.uuid || result.size,{text,timestamp:Date.parse(r.timestamp)||mtimeMs,
        sessionId:name,title:(codex?'Codex':'Claude Code')+' · '+path.basename(name,'.jsonl').slice(-12)});
    }
    return [...result.values()];
  } finally {await file.close();}
}

async function agentReplies(kind,folders,signal,root) {
  const codex=kind==='codex';
  const home=codex?process.env.CODEX_HOME:process.env.CLAUDE_CONFIG_DIR;
  root ??= path.join(home && path.isAbsolute(home)?home:path.join(os.homedir(),codex?'.codex':'.claude'),codex?'sessions':'projects');
  const allowed=new Set(folders.map(f=>workspaceKey([f])).filter(Boolean));
  if(!allowed.size) return [];
  const files=[];
  for await(const name of candidates(root,codex,folders)){
    signal.throwIfAborted();
    const stat=await fs.lstat(name).catch(()=>null);
    if(stat?.isFile()) files.push({name,time:stat.mtimeMs});
    if(files.length>=500) break;
  }
  const replies=[];
  for(const {name} of files.sort((a,b)=>b.time-a.time)){
    signal.throwIfAborted();
    try {replies.push(...await parse(name,codex,allowed,signal));}
    catch {signal.throwIfAborted();}
    if(replies.length>=100) break;
  }
  return replies.sort((a,b)=>b.timestamp-a.timestamp).slice(0,100);
}
module.exports={agentReplies};
