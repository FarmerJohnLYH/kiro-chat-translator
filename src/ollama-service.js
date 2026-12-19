'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {setTimeout:delay} = require('node:timers/promises');
const {createHash} = require('node:crypto');

// Never run a command from project settings, a shell or the workspace PATH.
// The daemon inherits only host locations and OS defaults, not runtime
// injection settings, API keys, custom remote endpoints or browser origins.
function serviceEnv(binary, source = process.env) {
  const env = {};
  for (const key of ['HOME','USER','USERPROFILE','USERNAME','APPDATA','LOCALAPPDATA','SystemRoot',
    'ProgramData','ProgramFiles','TEMP','TMP','TMPDIR','LANG','LC_ALL','HOMEDRIVE','HOMEPATH']) {
    if (source[key]) env[key] = source[key];
  }
  if (source.OLLAMA_MODELS && path.isAbsolute(source.OLLAMA_MODELS)) env.OLLAMA_MODELS=source.OLLAMA_MODELS;
  env.PATH = [path.dirname(binary), ...(process.platform==='win32'
    ? [path.join(env.SystemRoot || 'C:\\Windows','System32')] : ['/usr/bin','/bin','/usr/sbin','/sbin'])].join(path.delimiter);
  return {...env, OLLAMA_HOST:'127.0.0.1:11434', OLLAMA_NO_CLOUD:'1', OLLAMA_NUM_PARALLEL:'1', OLLAMA_MAX_LOADED_MODELS:'1'};
}

const permission = binary => createHash('sha256').update(binary).digest('hex');
const marker = storage => path.join(storage, 'autostart');
async function allowed(storage,binary) {
  if (!binary) return false;
  try {
    const info=await fs.lstat(marker(storage));
    return info.isFile() && info.size===64 && await fs.readFile(marker(storage),'utf8')===permission(binary);
  } catch { return false; }
}

function createService(inspect) {
  let child;
  function dispose() {
    const process=child;
    child=undefined;
    if (process && process.exitCode===null && !process.killed) process.kill();
  }
  async function start({binary,storage,profile,signal}) {
    signal.throwIfAborted();
    if (!path.isAbsolute(binary)) throw Error('Ollama 路径无效。');
    const server=spawn(binary,['serve'],{
      cwd:path.dirname(binary), env:serviceEnv(binary), windowsHide:true, stdio:'ignore', shell:false
    });
    child=server;
    let stopped=false;
    const onStop=()=>{
      stopped=true;
      if(child===server)child=undefined;
    };
    server.on('error',onStop);
    server.once('exit',onStop);
    try {
      const deadline=Date.now()+30000;
      while(Date.now()<deadline) {
        await delay(250,undefined,{signal});
        const state=await inspect(profile,signal);
        if(state.service==='running') {
          signal.throwIfAborted();
          if(!stopped && !await allowed(storage,binary)){
            const file=marker(storage);
            await fs.unlink(file).catch(e=>{if(e.code!=='ENOENT')throw e;});
            await fs.writeFile(file,permission(binary),{flag:'wx',mode:0o600});
          }
          return state;
        }
        if(stopped)break;
      }
      throw Error('无法启动 Ollama。请检查系统兼容性和本地端口 11434 后重试。');
    } catch(error) {
      if(child===server)dispose();
      throw error;
    }
  }
  return {start,allowed,dispose};
}
module.exports={createService,serviceEnv};
