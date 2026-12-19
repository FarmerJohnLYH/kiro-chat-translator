'use strict';
const os=require('node:os');
const fs=require('node:fs');
const MiB=1024**2;

// Leave room for the host, native allocations and decoder scratch space.
// Linux data-segment limits cover virtual allocations, unlike free RAM.
// On Darwin libuv counts inactive and purgeable pages in availableMemory.
// Clamping it to completely unused pages breaks translation right after
// large downloads. Keep Linux container and Windows limits conservative.
function estimateFree(platform,physical,available,total) {
  if(!Number.isFinite(available) || available<0)return physical;
  return Math.min(platform==='darwin'?total:physical,available);
}
function available(){
  return estimateFree(process.platform,os.freemem(),process.availableMemory?.(),os.totalmem())/MiB;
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
module.exports={estimateFree,available,fits,exhausted,shortage};
