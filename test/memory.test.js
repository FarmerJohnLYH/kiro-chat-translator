'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const memory=require('../src/memory');
const {translateOffline,disposeOffline}=require('../src/offline');

test('independent data limits, free RAM, and local LLM budgets',()=>{
  assert.equal(memory.fits('fast',511,Infinity),false);
  assert.equal(memory.fits('fast',4096,820),false);
  assert.equal(memory.fits('fast',800,1200),true);
  assert.equal(memory.fits('m2m',4096,1200),false);
  assert.equal(memory.fits('m2m',1024,Infinity),false);
  assert.equal(memory.fits('m2m',2048,2400),true);
  assert.equal(memory.fits('qwen4',3584,Infinity),true);
  assert.equal(memory.fits('qwen8',3584,Infinity),false);
});

test('allocation errors distinguish memory from disk, network and missing assets',()=>{
  for(const e of ['std::bad_alloc','Aborted(OOM)','Allocation failed','FATAL ERROR: JavaScript heap out of memory','WebAssembly.Memory(): could not allocate memory','Array buffer allocation failed',{code:'ENOMEM'}])
    assert.equal(memory.exhausted(e),true);
  for(const e of ['ENOSPC: not enough space on disk','ENOENT','ECONNRESET','invalid model'])assert.equal(memory.exhausted(e),false);
});

function harness(t,free){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'kt-memory-'));
  const dir=path.join(root,'offline');
  t.mock.method(memory,'available',()=>free);
  t.after(()=>{disposeOffline();fs.rmSync(root,{recursive:true,force:true});});
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir,'worker.cjs'),`
    process.on('message',m=>{
      require('fs').appendFileSync('attempts',m.profile+'\\n');
      if(m.texts[0]==='native' && !m.light){
        process.stderr.write('std::bad_alloc',()=>process.exit(1));return;
      }
      if(m.texts[0]==='fatal'||m.profile==='m2m'){
        process.send({memory:true,error:'out of memory'});return;
      }
      if(m.texts[0]==='unsupported'){
        process.send({memory:true,heavy:true,error:'out of memory'});return;
      }
      process.send({result:[m.light?'light':'normal']});
    });
  `);
  const reasons=[];
  return {
    reasons,
    attempts:()=>fs.existsSync(path.join(root,'attempts'))?fs.readFileSync(path.join(root,'attempts'),'utf8').trim().split('\n'):[],
    run:(s,profile='m2m',target='zh')=>translateOffline([s],{root,profile,target,onFallback:r=>reasons.push(r)})
  };
}
test('low RAM routes English directly to the fast profile',async t=>{
  const h=harness(t,900);
  assert.deepEqual(await h.run('en'),['light']);
  assert.deepEqual(h.reasons,['memory']);
  assert.deepEqual(h.attempts(),['fast']);
});
test('severe pressure starts no child, even on the light profile',async t=>{
  const h=harness(t,310);
  await assert.rejects(h.run('en','fast'),{code:'ENOMEM',message:/可用内存不足/});
  assert.deepEqual(h.attempts(),[]);
});
test('native failure or reported OOM retries once and preserves queue order',async t=>{
  const h=harness(t,8192);
  const first=h.run('en'),second=h.run('native'),third=h.run('ok','fast');
  assert.deepEqual(await Promise.all([first,second,third]),[['light'],['light'],['normal']]);
  assert.deepEqual(h.attempts(),['m2m','fast','m2m','fast','fast']);
  assert.deepEqual(h.reasons,['memory','memory']);
});
test('no repeated retry and no translation into an unintended language',async t=>{
  const h=harness(t,8192);
  await assert.rejects(h.run('fatal'),{code:'ENOMEM'});
  await assert.rejects(h.run('ja','m2m','ja'),{code:'ENOMEM'});
  await assert.rejects(h.run('unsupported','fast'),/仅支持英文译中文/);
  assert.deepEqual(h.attempts(),['m2m','fast','m2m','fast']);
});

test('macOS estimates reclaimable file cache using native page size without adding anonymous memory',()=>{
  const sample=page=>'Mach Virtual Memory Statistics: (page size of '+page+' bytes)\nPages free:  1024.\nPages inactive:  80000.\nFile-backed pages:  32768.\nPages wired down:  50000.\n';
  for(const page of [4096,16384]){
    assert.equal(memory.darwinEstimate(sample(page),16*1024**3),(1024+32768)*page);
    assert.equal(memory.darwinEstimate(sample(page).replace('80000','800'),16*1024**3),(1024+800)*page);
    assert.equal(memory.darwinEstimate(sample(page),1),0);
  }
  assert.equal(memory.darwinEstimate(sample(2),1e12),0);
  assert.equal(memory.darwinEstimate('invalid',1e12),0);
});
