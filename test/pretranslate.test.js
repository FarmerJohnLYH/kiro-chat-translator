'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createPretranslator}=require('../src/pretranslate');
const {createRelay}=require('../src/relay');
const {prepare}=require('../src/markdown');
const text='The first paragraph is long. '.repeat(10)+'\n\nSecond paragraph.\n\n`return 1` $x^2$';
const cfg={target:'zh',pretranslate:true,profile:'fast'};
const ctl=()=>new AbortController();
function harness(t,allow=()=>true){
  const calls=[];
  const p=createPretranslator({prepare,model:()=>({}),allow,label:c=>c.target,
    translate:(texts,opts)=>new Promise((resolve,reject)=>{
      const task={texts,resolve,reject,opts};
      opts.signal.addEventListener('abort',()=>reject(Object.assign(Error('cancel'),{name:'AbortError'})));
      opts.onPromoteReady(()=>task.promoted=true);
      calls.push(task);
    })
  });
  t.after(p.clear);
  return {p,calls};
}
test('promoting a partially ready reply sends a single escaped snapshot, then only new text',async t=>{
 const {p,calls}=harness(t);
 const bg=ctl(),pre=p.prefetch(text,cfg,bg.signal);
 const task=calls[0];
 task.opts.onDelta({initial:['',''],index:0,value:'第一'});
 task.opts.onDelta({index:0,value:'第一段 <script>'});
 task.opts.onDelta({index:1,value:'第二'});
 const events=[];
 const clicked=p.read(text,cfg,e=>events.push(e),ctl().signal);
 bg.abort();
 assert.equal(task.promoted,true);
 assert.equal(task.opts.signal.aborted,false);
 assert.equal(events.length,1);
 assert.match(events[0].html,/第一段 &lt;script&gt;.*第二.*return 1.*katex/s);
 task.opts.onDelta({index:1,value:'第二段'});
 assert.deepEqual(events[1],{index:1,value:'第二段'});
 task.resolve(['第一段','第二段']);
 const final=await clicked;
 assert.match(final.html,/第一段.*第二段/s);
 assert.deepEqual(await pre,{prefetched:true});
 assert.deepEqual(await p.read(text,cfg,()=>assert.fail(),ctl().signal),final);
 assert.equal(calls.length,1);
});
test('profile, language and changed source cannot borrow a completed result',async t=>{
 const {p,calls}=harness(t);
 const pre=p.prefetch(text,cfg,ctl().signal);
 calls[0].resolve(['旧内容','旧内容']);
 await pre;
 for(const [input,c] of [[text,{...cfg,target:'ja'}],[text,{...cfg,profile:'beam3'}],[text+'!',cfg]]){
   const read=p.read(input,c,undefined,ctl().signal);
   calls.at(-1).resolve(['新内容','新内容']);
   assert.doesNotMatch((await read).html,/旧内容/);
 }
 assert.equal(calls.length,4);
});
test('skip pretranslation when unavailable, disabled, too short or too large',async t=>{
 for(const [allow,c,input] of [[false,cfg,text],[true,{...cfg,pretranslate:false},text],[true,cfg,'short'],[true,cfg,'a'.repeat(32769)]]){
   const {p,calls}=harness(t,()=>allow);
   assert.deepEqual(await p.prefetch(input,c,ctl().signal),{prefetched:false});
   assert.equal(calls.length,0);
 }
});
test('foreground abort releases adopted job, and prefetch failure allows immediate retry',async t=>{
 const {p,calls}=harness(t);
 const pre=p.prefetch(text,cfg,ctl().signal);
 const fg=ctl(),result=p.read(text,cfg,undefined,fg.signal);
 fg.abort();
 await assert.rejects(result,{name:'AbortError'});
 assert.ok(calls[0].opts.signal.aborted);
 assert.equal((await pre).prefetched,false);
 const retry=p.read(text,cfg,undefined,ctl().signal);
 calls[1].resolve(['可用','']);
 assert.match((await retry).html,/可用/);
});
test('separate SSH hosts receive bounded coalesced updates and release polling on cancel',async t=>{
 let emit,finish,signal;
 const r=createRelay((text,cb,sig)=>new Promise(res=>{emit=cb;finish=res;signal=sig;}));
 t.after(r.dispose);
 const id=r.open(text,false);
 emit({html:'frame',index:0,value:'一'});emit({index:0,value:'一二'});
 assert.deepEqual((await r.poll(id)).deltas,[{html:'frame'},{index:0,value:'一二'}]);
 const next=r.poll(id);
 finish({html:'final'});
 assert.deepEqual(await next,{data:{html:'final'}});
 await assert.rejects(r.poll(id));
 const bg=r.open(text,true),waiting=r.poll(bg);
 await r.poll(bg,true);
 assert.ok(signal.aborted);
 assert.ok((await waiting).error);
});
