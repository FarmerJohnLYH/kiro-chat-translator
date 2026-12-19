'use strict';
const path = require('node:path');
const memory=require('./memory');
const { fork } = require('node:child_process');

let worker, workerRoot, idleTimer, active;
let sequence = 0;
const waiting = [];

function cancelled() {
  return Object.assign(new Error('翻译已取消。'), { name: 'AbortError' });
}

function stop() {
  clearTimeout(idleTimer);
  const old = worker;
  worker = undefined;
  old?.kill();
}

function settle(job, error, result) {
  clearTimeout(job.watchdog);
  job.signal?.removeEventListener('abort', job.abort);
  if (active === job) active = undefined;
  if (!job.cancelled) {
    if (error) job.reject(error);
    else job.resolve(result);
  }
  next();
}

function create(root,encoder) {
  // ORT 1.21's native module cannot register twice in Worker isolates.
  // A clean Node process also isolates native model memory from the editor.
  const thread = fork(path.join(root, 'offline', 'worker.cjs'), [], {
    execArgv:[], cwd:root, stdio:['ignore','ignore','pipe','ipc'],
    env:{...process.env,KT_ENCODER:encoder||"",ELECTRON_RUN_AS_NODE:'1',NODE_OPTIONS:''}
  });
  workerRoot = root;
  // Detect native allocation failures without persisting diagnostic text.
  thread.stderr?.unref?.();
  thread.stderr?.on('data',chunk=>{
    if(memory.exhausted(chunk.toString()))thread.oom=true;
  });
  thread.on('message', event => {
    if(worker!==thread)return;
    if(event.resident){thread[event.resident]=true;return;}
    if(!active)return;
    // A cancelled request retains its slot until the child drains its last
    // message. Never forward a late preview to the next translation.
    if (active.cancelled) {
      if (event.cancelled || event.error || event.result) settle(active);
      return;
    }
    if(event.memory){recover(active, memory.shortage(event.heavy),event.heavy);return;}
    if(event.fallback){active.onFallback?.(event.reason);return;}
    if(event.error)return settle(active,new Error('离线翻译失败 · '+event.error));
    if (event.result) return settle(active, undefined, event.result);
    try { if(event.delta)return active.onDelta?.(event.delta);active.onProgress?.(event.done, active.texts.length); }
    catch (error) { stop(); settle(active, error); }
  });
  function failed(error,signal) {
    if (worker !== thread) return;
    if(!active){stop();return;}
    if(thread.oom||memory.exhausted(error)){
      recover(active,memory.shortage());return;
    }
    const interrupted=['SIGKILL','SIGABRT','SIGTRAP'].includes(signal);
    const reason=interrupted?'离线翻译进程被系统终止，可能是内存不足。请释放扩展宿主的内存后重试。':'离线翻译失败，请检查插件资源是否完整，或重试较短的内容。';
    if(interrupted)return recover(active,new Error(reason));
    stop();
    settle(active,new Error(reason));
  }
  thread.on('error', failed);
  thread.on('exit', failed);
  return thread;
}

// A failed heavy process can own most of the resident memory. Discard it
// before a single English-only retry. Never switch to a larger model on OOM.
function recover(job,error,unsupported=false){
  stop();
  if(!unsupported && !job.cancelled && job.profile!=='fast' && !job.light && job.target==='zh'){
    job.light=true;
    active=undefined;
    waiting.unshift(job);
    next();
    return;
  }
  settle(job,error);
}

function next() {
  if (active) return;
  if (!waiting.length) {
    if (worker) {
      worker.channel?.unref();
      worker.unref();
      clearTimeout(idleTimer);
      const deadline=Date.now()+15*60_000;
      function idleCheck(){
        if(!worker||active)return;
        if(memory.available() < (worker.multi?1024:512)||Date.now()>=deadline)return stop();
        idleTimer=setTimeout(idleCheck,15000);
        idleTimer.unref();
      }
      idleTimer = setTimeout(idleCheck,15000);
      idleTimer.unref();
    }
    return;
  }
  clearTimeout(idleTimer);
  active = waiting.shift();
  try {
    if (worker && workerRoot !== active.root) stop();
    const free=memory.available();
    const heavy=active.profile!=='fast' && active.profile!=='beam3';
    if(active.target==='zh' && (active.light || (heavy&&!memory.fits(active.profile,free)&&
        !(active.profile==='m2m'&&worker?.multi&&free>=384) &&
        !(active.loadedUntil>Date.now() && free>=1024 && memory.fits('fast',free))))){
      active.light=true;
      active.onFallback?.('memory');
    }
    if(worker?.multi && (active.light || (free<1024 && !heavy && active.target==='zh')))stop();
    if(free<128 || (!worker && !memory.fits('fast',free)))throw memory.shortage();
    worker ||= create(active.root,active.encoder);
    worker.channel?.ref();
    worker.ref();
    worker.send({id:active.id,texts:active.texts,target:active.target,profile:active.light?'fast':active.profile,light:!!active.light,stream:!!active.onDelta});
  } catch (error) {
    stop();
    settle(active, memory.exhausted(error)?memory.shortage():error);
  }
}

async function translateOffline(texts, { root, encoder, target='zh',signal, onProgress, onDelta, onFallback, profile="m2m", background=false, onPromoteReady }) {
  if (signal?.aborted) throw cancelled();
  if (!texts.length) return [];
  let loadedUntil=0;
  if(target==='zh' && (profile==='qwen4' || profile==='qwen8') &&
      !memory.fits(profile) && memory.available()>=1024) {
    if(await require('./ollama-install').resident(profile,signal))loadedUntil=Date.now()+5000;
    if(signal?.aborted)throw cancelled();
  }
  // Never make a user wait behind unrelated speculative work. A subsequent
  // prefetch may replace the previous one but cannot evict a promoted click.
  if (background && ((active && !active.cancelled && !active.background) ||
      waiting.some(job => !job.background))) throw cancelled();
  for (const job of [...waiting]) if (job.background) job.abort();
  if (active?.background) active.abort();
  return new Promise((resolve, reject) => {
    const job = { id:++sequence, loadedUntil, root, encoder, texts, target, profile, signal, onProgress, onDelta, onFallback, resolve, reject, background };
    job.abort = () => {
      if (job.cancelled) return;
      if (active !== job) {
        const index=waiting.indexOf(job);
        if (index >= 0) {
          waiting.splice(index, 1);
          settle(job, cancelled());
        }
        return;
      }
      job.cancelled = true;
      signal?.removeEventListener('abort', job.abort);
      reject(cancelled());
      const restart = () => {
        if (active !== job) return;
        stop();
        settle(job);
      };
      // The warm flag makes this a safe no-op on older workers. If native
      // inference is stuck or the worker predates cancellation, restart it.
      job.watchdog = setTimeout(restart, 5000);
      try { worker.send({cancel:job.id,warm:true}); }
      catch { restart(); }
    };
    signal?.addEventListener('abort', job.abort, { once: true });
    waiting.push(job);
    try {
      onPromoteReady?.(() => {
        if (job.cancelled || (active !== job && !waiting.includes(job))) return false;
        job.background = false;
        return true;
      });
    } catch (error) {
      reject(error);
      job.abort();
      return;
    }
    next();
  });
}

// Warm-up is best effort. A request arriving during load awaits the same promise.
function warmOffline({root,encoder,profile}) {
  if (worker || active || waiting.length || !memory.fits(profile)) return;
  try {
    worker=create(root,encoder);
    worker.send({warm:true,profile});
    next();
  } catch { stop(); }
}

function disposeOffline() {
  stop();
  const jobs = waiting.splice(0);
  if (active) jobs.push(active);
  active = undefined;
  for (const job of jobs) {
    clearTimeout(job.watchdog);
    job.signal?.removeEventListener('abort', job.abort);
    job.reject(cancelled());
  }
}

module.exports = { translateOffline, disposeOffline, warmOffline };
