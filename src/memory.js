'use strict';
const os=require('node:os');
const fs=require('node:fs');
const MiB=1024**2;

// Leave room for the host, native allocations and decoder scratch space.
// Linux data-segment limits cover virtual allocations, unlike free RAM.
// macOS free pages can fall close to zero after a multi-GB file import.
// Count only the inactive portion bounded by the file cache, never wired
// pages, compressed memory or swap. vm_stat uses the native page size.
function darwinEstimate(report,total){
  const page=Number(/page size of (\d+) bytes/i.exec(report)?.[1]);
  const free=Number(/^Pages free:\s+(\d+)/m.exec(report)?.[1]);
  const inactive=Number(/^Pages inactive:\s+(\d+)/m.exec(report)?.[1]);
  const files=Number(/^File-backed pages:\s+(\d+)/m.exec(report)?.[1]);
  const bytes=(free+Math.min(inactive,files))*page;
  return [4096,16384].includes(page) && Number.isSafeInteger(bytes) && bytes<=total ? bytes : 0;
}
let sampleAt=0, estimate=0;
function darwinMemory(physical){
  if(physical>6400*MiB)return physical;
  if(Date.now()-sampleAt>2000) {
    sampleAt=Date.now();
    estimate=0;
    try {
      const report=require('node:child_process').execFileSync('/usr/bin/vm_stat',[],{
        encoding:'utf8',timeout:250,maxBuffer:16384,env:{LC_ALL:'C'},stdio:['ignore','pipe','ignore']
      });
      estimate=darwinEstimate(report,os.totalmem());
    }catch{/* retain Node's conservative check if system statistics are unavailable */}
  }
  return Math.max(physical,estimate);
}
function available(){
  const n=process.availableMemory?.();
  const physical=os.freemem();
  if(process.platform==='darwin' && !process.constrainedMemory?.())return darwinMemory(physical)/MiB;
  return (Number.isFinite(n)&&n>=0?Math.min(n,physical):physical)/MiB;
}
function dataLimit(){
  if(process.platform==='linux')try{
    const m=fs.readFileSync('/proc/self/limits','utf8').match(/^Max data size\s+(\d+)\s/m);
    if(m)return Number(m[1])/MiB;
  }catch{/* procfs may not be mounted */}
  return Infinity;
}
function fits(profile,free=available(),cap=dataLimit()){
  if(profile==='fast'||profile==='beam3')return free>=512 && cap>=1088;
  if(profile==='qwen4'||profile==='qwen8')return free>=(profile==='qwen4'?3584:6144) && cap>=1088;
  return free>=2048 && cap>=2400;
}
function exhausted(error){
  return error?.code==='ENOMEM'||error?.code==='ERR_MEMORY_ALLOCATION_FAILED'||
    /\bENOMEM\b|\bBAD_ALLOC\b|\bOOM\b|out of memory|allocat(?:ion|e) (?:failed|failure)|failed to allocate|cannot allocate|unable to allocate|could not allocate memory|memory exhausted|not enough memory|array buffer allocation|invalid typed array length|insufficient memory|memory limit exceeded|内存不足/i.test(String(error?.message||error));
}
function shortage(heavy=false){
  return Object.assign(Error(heavy?
    '可用内存不足，无法启动多语模型。轻量模型仅支持英文译中文，请释放扩展宿主的内存后重试。':
    '可用内存不足，无法完成离线翻译。请释放扩展宿主的内存后重试。'),{code:'ENOMEM'});
}
module.exports={darwinEstimate,available,fits,exhausted,shortage};
