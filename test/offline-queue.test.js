'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {translateOffline, disposeOffline} = require('../src/offline');

// Run the real queue, fork/IPC and translation loop. Only replace the large
// model and language detector so preemption can be exercised without assets.
function fixture(t) {
  // The simulated model allocates no weights. Test scheduling independently
  // of the memory load of other processes on the test runner.
  t.mock.method(require('../src/memory'),'available',()=>8192);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-queue-'));
  t.after(() => { disposeOffline(); fs.rmSync(root, {recursive:true,force:true}); });
  const dir = path.join(root, 'offline');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir,'worker.cjs'), `
    require(${JSON.stringify(require.resolve('../src/memory'))}).fits=()=>true;
    const Module=require('node:module'), load=Module._load;
    const fs=require('node:fs');
    Module._load=function(name,...args){
      if(name==='franc-min')return {franc:()=> 'eng'};
      if(name!=='@huggingface/transformers')return load.call(this,name,...args);
      return {
        env:{},
        InterruptableStoppingCriteria:class {interrupt(){this.interrupted=true;}},
        pipeline:async ()=>{
          fs.appendFileSync('events','load\\n');
          return async (s,{stopping_criteria:[stop]})=>{
            fs.appendFileSync('events', s+'\\n');
            if(s.includes('crash'))process.exit(2);
            if(s.includes('wait')){
              for(let i=0;i<500&&!stop.interrupted;i++)await new Promise(r=>setTimeout(r,4));
              if(stop.interrupted)return [{translation_text:'truncated'}];
            }
            return [{translation_text:'译'+s}];
          };
        }
      };
    };
    require(${JSON.stringify(require.resolve('../src/single-worker.cjs'))});
  `);
  return {
    run:(texts, opts={})=>translateOffline(texts,{root,...opts}),
    events:()=>fs.readFileSync(path.join(root,'events'),'utf8').trim().split('\n')
  };
}
const abort = {name:'AbortError'};

test('foreground preempts speculative decoding, retains completed sentences and discards partial cache', async t=>{
  const {run,events}=fixture(t);
  let resolve;
  const started=new Promise(r=>{resolve=r;});
  const prefetch=run(['The first. The wait.'], {background:true,onDelta:resolve});
  const rejected=assert.rejects(prefetch,abort);
  await started;
  const follow=run(['The first. The next.'],{onDelta:d=>d.initial && assert.deepEqual(d.initial,['译The first. '])});
  await rejected;
  assert.deepEqual(await follow,['译The first. 译The next.']);
  assert.deepEqual(events(),['load','The first.','The wait.','The next.']);
  const controller=new AbortController();
  const retry=run(['The wait.'],{signal:controller.signal});
  controller.abort();
  await assert.rejects(retry,abort);
  assert.deepEqual(await run(['The first.']),['译The first.']);
  assert.equal(events().filter(x=>x==='The wait.').length,2);
  assert.equal(events().filter(x=>x==='load').length,1);
});

test('adoption protects a promoted job, skips speculative work and serves foreground requests in order', async t=>{
  const {run,events}=fixture(t);
  let promote;
  const clicked=run(['The first.'],{background:true,onPromoteReady:fn=>{promote=fn;}});
  assert.equal(promote(),true);
  await assert.rejects(run(['The skip.'],{background:true}),abort);
  const next=run(['The next.']);
  assert.deepEqual(await clicked,['译The first.']);
  assert.deepEqual(await next,['译The next.']);
  assert.equal(promote(),false);
  assert.deepEqual(events(),['load','The first.','The next.']);
});

test('replacing a queued prefetch is bounded, never leaks stale output to foreground', async t=>{
  const {run,events}=fixture(t);
  const previous=run(['The wait.'],{background:true,onDelta:()=>assert.fail('late delta')});
  const p=assert.rejects(previous,abort);
  const queued=run(['The queued.'],{background:true});
  const q=assert.rejects(queued,abort);
  const latest=run(['The latest.'],{background:true});
  const r=assert.rejects(latest,abort);
  assert.deepEqual(await run(['The next.']),['译The next.']);
  await Promise.all([p,q,r]);
  assert.equal(events().includes('The queued.'),false);
  assert.equal(events().includes('The latest.'),false);
});

test('prefix replay never reveals a cached suffix across a hole, including repeated sentences', async t=>{
  const {run}=fixture(t);
  await run(['The first. The last.']);
  const deltas=[];
  await run(['The first. The middle. The last. The another.','The middle. The last.'],{onDelta:d=>deltas.push(d)});
  assert.deepEqual(deltas,[
    {initial:['译The first. ','']},
    {index:0,value:'译The first. 译The middle. 译The last. '},
    {index:1,value:'译The middle. 译The last.'},
    {index:0,value:'译The first. 译The middle. 译The last. 译The another.'}
  ]);
});

test('worker exit rejects the active job and a new process serves the queue',async t=>{
  const {run}=fixture(t);
  const failed=run(['The crash.']);
  const next=run(['The next.']);
  await assert.rejects(failed,/离线翻译失败/);
  assert.deepEqual(await next,['译The next.']);
});
