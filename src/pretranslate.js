'use strict';

// Keep only one speculative reply, in memory. A foreground reader takes
// ownership, so cancellation of the offscreen footer cannot kill its stream.
function createPretranslator({prepare,translate,model,label,allow}) {
  let latest,expiry;
  const forget = job => {
    if (latest !== job) return;
    clearTimeout(expiry);
    latest = undefined;
    if (!job.finished && !job.readers.size) job.controller.abort();
  };
  function clear() { if (latest) forget(latest); }
  function match(text,cfg) {
    return latest && latest.text===text && latest.target===cfg.target && latest.profile===cfg.profile;
  }
  function start(text,cfg,background) {
    const doc=prepare(text,cfg.target);
    const job={text,target:cfg.target,profile:cfg.profile,controller:new AbortController(),readers:new Set(),doc};
    if(background)latest=job;
    const opts={...model(),target:cfg.target,profile:cfg.profile,background,signal:job.controller.signal,
      onFallback:reason=>{job.fallback=reason||true;},
      onPromoteReady:fn=>{job.promote=fn;},
      onDelta:delta=>{
        if(job.controller.signal.aborted)return;
        const {initial,index,value}=delta;
        const first=!job.values||!!initial;
        if(first)job.values=initial||[];
        if(Number.isInteger(index))job.values[index]=value;
        // No HTML construction, webview IPC or per-token history before a click.
        if(!job.readers.size)return;
        const message=first?{html:doc.skeleton(job.values),index,value}:{index,value};
        for(const reader of job.readers)reader(message);
      }};
    job.result=translate(doc.texts,opts).then(values=>{
      job.finished=true;
      const result={html:doc.render(values),language:label(cfg),fallback:!!job.fallback,lowMemory:job.fallback==="memory"};
      job.doc=job.values=undefined;
      if(job===latest){
        if(result.html.length>2*1024*1024)forget(job);
        else {
          expiry=setTimeout(()=>forget(job),5*60_000);
          expiry.unref?.();
        }
      }
      return result;
    }).catch(e=>{forget(job);throw e;});
    return job;
  }
  async function prefetch(text,cfg,signal) {
    if(signal.aborted||typeof text!=='string'||text.length<240||text.length>32768||
      cfg.target!=='zh'||!cfg.pretranslate||!allow(cfg)||!/[a-z]{2,}/i.test(text))return {prefetched:false};
    if(match(text,cfg)){
      try {await latest.result;return {prefetched:true};}
      catch{return {prefetched:false};}
    }
    if(latest?.readers.size)return {prefetched:false};
    clear();
    const job=start(text,cfg,true);
    const stop=()=>{if(!job.readers.size)forget(job);};
    signal.addEventListener('abort',stop,{once:true});
    try {await job.result;return {prefetched:true};}
    catch{return {prefetched:false};}
    finally{signal.removeEventListener('abort',stop);}
  }
  async function read(text,cfg,emit,signal){
    if(signal.aborted)throw Object.assign(Error('翻译已取消。'),{name:'AbortError'});
    let job=match(text,cfg)?latest:undefined;
    if(job?.finished)return job.result;
    if(job?.promote && !job.promote()){forget(job);job=undefined;}
    if(!job)job=start(text,cfg,false);
    const send=delta=>emit?.(delta);
    job.readers.add(send);
    let rejectAbort;
    const aborted=new Promise((_,reject)=>{rejectAbort=reject;});
    const detach=()=>{
      job.readers.delete(send);
      if(!job.readers.size&&!job.finished){
        forget(job);
        job.controller.abort();
      }
    };
    const cancel=()=>{
      detach();
      rejectAbort(Object.assign(Error('翻译已取消。'),{name:'AbortError'}));
    };
    signal.addEventListener('abort',cancel,{once:true});
    try {
      // One atomic snapshot, even if several Markdown leaves are ready.
      if(job.values)send({html:job.doc.skeleton(job.values)});
      return await Promise.race([job.result,aborted]);
    } finally {
      signal.removeEventListener('abort',cancel);
      detach();
    }
  }
  return {prefetch,read,clear};
}
module.exports={createPretranslator};
