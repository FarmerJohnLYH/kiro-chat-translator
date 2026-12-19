'use strict';
const path = require('node:path');
const { fork } = require('node:child_process');

let worker, workerRoot, idleTimer, active;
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
  job.signal?.removeEventListener('abort', job.abort);
  if (active === job) active = undefined;
  if (error) job.reject(error);
  else job.resolve(result);
  next();
}

function create(root,encoder) {
  // ORT 1.21's native module cannot register twice in Worker isolates.
  // A clean Node process also isolates native model memory from the editor.
  const thread = fork(path.join(root, 'offline', 'worker.cjs'), [], {
    execArgv:[], cwd:root, stdio:['ignore','ignore','ignore','ipc'],
    env:{...process.env,KT_ENCODER:encoder||"",ELECTRON_RUN_AS_NODE:'1',NODE_OPTIONS:''}
  });
  workerRoot = root;
  thread.on('message', event => {
    if (worker !== thread || !active) return;
    if(event.error)return settle(active,new Error('离线翻译失败 · '+event.error));
    if (event.result) return settle(active, undefined, event.result);
    try { if(event.delta)return active.onDelta?.(event.delta);active.onProgress?.(event.done, active.texts.length); }
    catch (error) { stop(); settle(active, error); }
  });
  function failed() {
    if (worker !== thread) return;
    stop();
    if (active) settle(active, new Error('离线翻译失败，请检查插件资源是否完整，或重试较短的内容。'));
  }
  thread.on('error', failed);
  thread.on('exit', failed);
  return thread;
}

function next() {
  if (active) return;
  if (!waiting.length) {
    if (worker) {
      worker.channel?.unref();
      worker.unref();
      clearTimeout(idleTimer);
      idleTimer = setTimeout(stop, 15 * 60_000);
      idleTimer.unref();
    }
    return;
  }
  clearTimeout(idleTimer);
  active = waiting.shift();
  try {
    if (worker && workerRoot !== active.root) stop();
    worker ||= create(active.root,active.encoder);
    worker.channel?.ref();
    worker.ref();
    worker.send({texts:active.texts,target:active.target,stream:!!active.onDelta});
  } catch (error) {
    stop();
    settle(active, error);
  }
}

async function translateOffline(texts, { root, encoder, target='zh',signal, onProgress, onDelta }) {
  if (signal?.aborted) throw cancelled();
  if (!texts.length) return [];
  return new Promise((resolve, reject) => {
    const job = { root, encoder, texts, target, signal, onProgress, onDelta, resolve, reject };
    job.abort = () => {
      if (active === job) stop(); // Interrupt even a synchronous WASM call.
      else {
        const index = waiting.indexOf(job);
        if (index < 0) return;
        waiting.splice(index, 1);
      }
      settle(job, cancelled());
    };
    signal?.addEventListener('abort', job.abort, { once: true });
    waiting.push(job);
    next();
  });
}

// Warm-up is best effort. A request arriving during load awaits the same promise.
function warmOffline({root,encoder}) {
  if (worker || active || waiting.length) return;
  try {
    worker=create(root,encoder);
    worker.send({warm:true});
    next();
  } catch { stop(); }
}

function disposeOffline() {
  stop();
  const jobs = waiting.splice(0);
  if (active) jobs.push(active);
  active = undefined;
  for (const job of jobs) {
    job.signal?.removeEventListener('abort', job.abort);
    job.reject(cancelled());
  }
}

module.exports = { translateOffline, disposeOffline, warmOffline };
