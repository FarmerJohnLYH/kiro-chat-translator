'use strict';
const os=require('node:os');
const fs=require('node:fs');
const MiB=1024**2;

// Leave room for the host, native allocations and decoder scratch space.
// Linux data-segment limits cover virtual allocations, unlike free RAM.
function available(){
  const n=process.availableMemory?.();
  const physical=os.freemem();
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
module.exports={available,fits,exhausted,shortage};
