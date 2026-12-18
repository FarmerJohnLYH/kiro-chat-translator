'use strict';
const path = require('node:path');
const { Worker } = require('node:worker_threads');

let worker, workerRoot, idleTimer, active;
const waiting = [];

function cancelled() {
  return Object.assign(new Error('翻译已取消。'), { name: 'AbortError' });
}

function stop() {
  clearTimeout(idleTimer);
  const old = worker;
  worker = undefined;
  old?.terminate().catch(() => {});
}

function settle(job, error, result) {
  job.signal?.removeEventListener('abort', job.abort);
  if (active === job) active = undefined;
  if (error) job.reject(error);
  else job.resolve(result);
  next();
}

function create(root) {
  const thread = new Worker(path.join(root, 'offline', 'worker.cjs'), { execArgv: [] });
  workerRoot = root;
  thread.on('message', event => {
    if (worker !== thread || !active) return;
    if (event.result) return settle(active, undefined, event.result);
    try { active.onProgress?.(event.done, active.texts.length); }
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
      worker.unref();
      clearTimeout(idleTimer);
      idleTimer = setTimeout(stop, 60000);
      idleTimer.unref();
    }
    return;
  }
  clearTimeout(idleTimer);
  active = waiting.shift();
  try {
    if (worker && workerRoot !== active.root) stop();
    worker ||= create(active.root);
    worker.ref();
    worker.postMessage(active.texts);
  } catch (error) {
    stop();
    settle(active, error);
  }
}

async function translateOffline(texts, { root, signal, onProgress }) {
  if (signal?.aborted) throw cancelled();
  if (!texts.length) return [];
  return new Promise((resolve, reject) => {
    const job = { root, texts, signal, onProgress, resolve, reject };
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

module.exports = { translateOffline, disposeOffline };
