'use strict';
const { randomUUID }=require('node:crypto');

// SSH can put the chat and translator in different extension hosts. VS Code
// commands cannot carry callbacks or AbortSignals; use a bounded long poll.
function createRelay(start) {
  const sessions=new Map();
  function close(id){
    const s=sessions.get(id);
    if(!s)return;
    sessions.delete(id);
    clearTimeout(s.timer);
    s.controller.abort();
    s.wake?.();
  }
  function arm(id,s){
    clearTimeout(s.timer);
    s.timer=setTimeout(()=>close(id),30000);
    s.timer.unref?.();
  }
  function open(text,background){
    if(sessions.size>=8)throw Error('翻译请求过多，请稍后重试。');
    const id=randomUUID();
    const s={controller:new AbortController(),changes:new Map()};
    sessions.set(id,s);
    arm(id,s);
    const finish=result=>{s.result=result;s.changes.clear();s.wake?.();};
    start(text,delta=>{
      if(delta.html)s.html=delta.html;
      if(Number.isInteger(delta.index))s.changes.set(delta.index,delta.value);
      s.wake?.();
    },s.controller.signal,background).then(data=>finish({data}),e=>finish({error:e.message}));
    return id;
  }
  async function poll(id,cancel){
    const s=sessions.get(id);
    if(cancel){close(id);return;}
    if(!s||s.wake)throw Error('翻译请求已结束。');
    if(!s.result&&!s.html&&!s.changes.size)await new Promise(resolve=>{
      const timer=setTimeout(()=>s.wake?.(),5000);
      s.wake=()=>{clearTimeout(timer);s.wake=undefined;resolve();};
    });
    if(!sessions.has(id))return {error:'翻译已取消。'};
    if(s.result){close(id);return s.result;}
    arm(id,s);
    const deltas=Array.from(s.changes,([index,value])=>({index,value}));
    if(s.html){deltas.unshift({html:s.html});s.html=undefined;}
    s.changes.clear();
    return {deltas};
  }
  return {open,poll,dispose(){for(const id of sessions.keys())close(id);}};
}
module.exports={createRelay};
