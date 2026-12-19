'use strict';
const parentPort={postMessage:m=>process.send(m),on:(name,fn)=>process.on(name,fn)};
process.on('disconnect',()=>process.exit(0));
const memory=require('./memory');
const path=require('node:path');

const {technical,clause,split:segments,simplify}=require('./technical.cjs');
const {franc}=require('franc-min');
// Don't link the native multilingual engine on English-only sessions.
function loadMultilingual(){
const {env,pipeline}=require('@huggingface/transformers');
env.allowRemoteModels=false;
env.useFSCache=false;
env.localModelPath=__dirname+path.sep;
// The quantized encoder and decoder have an identical 125 MiB embedding range.
env.useCustomCache=true;
env.customCache={put:async()=>{},match:async key=>{
 if(key.endsWith('encoder_model_quantized.onnx')){
   return {status:200,arrayBuffer:async()=>{
     const data=await require('node:fs/promises').readFile(process.env.KT_ENCODER||path.join(__dirname,"m2m","onnx","encoder_model_quantized.onnx"));
     if(require('crypto').createHash('sha256').update(data).digest('hex')!==require('../scripts/m2m.json')['onnx/encoder_model_quantized.onnx'])throw Error('编码器校验失败');
     return data.byteOffset===0&&data.length===data.buffer.byteLength?data.buffer:data.buffer.slice(data.byteOffset,data.byteOffset+data.length);
   }};
 }
 if(!key.endsWith('decoder_model_merged_quantized.onnx'))return;
 return {status:200,arrayBuffer:async()=>{
   const fs=require('fs');
   const base=path.join(__dirname,'m2m','onnx');
   const layout=require('../scripts/decoder-layout.json');
   const buffer=Buffer.allocUnsafeSlow(layout.bytes);
   const start=layout.decoderOffset,size=layout.sharedBytes;
   function read(name,pos,count,at){
     const fd=fs.openSync(name==='encoder_model_quantized.onnx'&&process.env.KT_ENCODER||path.join(base,name),'r');
     try {if(fs.readSync(fd,buffer,at,count,pos)!==count)throw Error('模型文件不完整');}
     finally{fs.closeSync(fd);}
   }
   read('decoder.parts',0,start,0);
   read('encoder_model_quantized.onnx',layout.encoderOffset,size,start);
   read('decoder.parts',start,buffer.length-start-size,start+size);
   if(require('crypto').createHash('sha256').update(buffer).digest('hex')!==layout.sha256)throw Error('模型校验失败');
   return buffer.buffer;
 }};
}};
return pipeline;
}
const iso={eng:'en',spa:'es',fra:'fr',por:'pt',ita:'it',deu:'de',nld:'nl',pol:'pl',dan:'da',swe:'sv',fin:'fi',tur:'tr',ind:'id',vie:'vi',ron:'ro',hun:'hu',ces:'cs',cat:'ca',afr:'af',swa:'sw',slk:'sk',slv:'sl',hrv:'hr',nor:'no',tgl:'tl',uzn:'uz',som:'so',lit:'lt',lav:'lv',est:'et'};
const scripts=[['ja',/[ぁ-ヿ]/],['ko',/[가-힣]/],['zh',/\p{Script=Han}/u],['hi',/\p{Script=Devanagari}/u],['uk',/[іїєґ]/i],['ru',/\p{Script=Cyrillic}/u],['fa',/[پچژگ]/],['ar',/\p{Script=Arabic}/u],['th',/\p{Script=Thai}/u],['el',/\p{Script=Greek}/u],['he',/\p{Script=Hebrew}/u],['bn',/\p{Script=Bengali}/u],['ta',/\p{Script=Tamil}/u],['te',/\p{Script=Telugu}/u],['ml',/\p{Script=Malayalam}/u],['ka',/\p{Script=Georgian}/u],['hy',/\p{Script=Armenian}/u],['gu',/\p{Script=Gujarati}/u],['pa',/\p{Script=Gurmukhi}/u],['km',/\p{Script=Khmer}/u],['my',/\p{Script=Myanmar}/u]];
function source(s,englishContext){
  for(const [id,re] of scripts)if(re.test(s))return id;
  if(!/\p{Script=Latin}/u.test(s))return;
  if(/\b(hello|the|this|you|with|from|your|which|that|how|please|enabling|disabling|should|without|must|before|after|until|retry|never|each|would|contains|samples|requires|returns|fails|failed|cannot|does|doesn|and|when|then|there|was|are|will|have|while|where|they|those|because|would|into|using|between|about|could|avoid|choose|their|still|them|only|both)\b/i.test(s))return 'en';
  if(/[¿¡ñ]|\b(hola|gracias|buenos)\b/i.test(s))return 'es';
  if(/[ãõ]|português|obrigad[oa]|olá/iu.test(s))return 'pt';
  if(/\b(bonjour|merci|salut)\b/i.test(s))return 'fr';
  if(/\b(hallo|danke|guten)\b/i.test(s))return 'de';
  if(/\b(ciao|grazie)\b/i.test(s))return 'it';
  // Short English headings or isolated Markdown leaves are unreliable
  // language samples. Use context only for ambiguous ASCII fragments.
  if(englishContext && s.length<=90 && !/[^\x00-\x7f]/.test(s) &&
     !/\b(le|les|des|est|une|que|el|los|la|por|para|und|ist|der|die|das|den|ein|una|il|del|con|non|het|van)\b/i.test(s))return 'en';
  return iso[franc(s,{only:Object.keys(iso),minLength:14})]||'en';
}
const terms=new Map(Object.entries({'microphone':'麦克风','sampling rate':'采样率','sample rate':'采样率','time complexity':'时间复杂度','signal-to-noise ratio':'信噪比','frequency response':'频率响应','hello':'你好','hello!':'你好！','hello! how can i help you?':'你好！有什么可以帮你的吗？','hello, world!':'你好，世界！','hola':'你好','hola, ¿cómo estás?':'你好，你好吗？'}));
function normalize(s,original,lang,target){
 if(target==='zh')s=lang==='en'?technical(s,original):simplify(s);
 if(target==='zh' && lang==='en'){
   if(/\bmicrophone\b/i.test(original))s=s.replace(/微型(?=录|记)|话筒|微音器|麦克风机/g,'麦克风');
   if(/input buffer/i.test(original))s=s.replace(/输入泡沫|输入缓冲器/g,'输入缓冲区');
   if(/sampl(?:ing|e) rate/i.test(original))s=s.replace(/样品率|样品速度|样本率|抽样速度|取样率|采样速度/g,'采样率');
 }
 return target==='zh'?s.replace(/,(?=[\u3400-\u9fff])/g,'，').replace(/\?$/,'？'):s;
}
const fragments=new Map([['run','运行'],['do not run','不要运行'],['never run','切勿运行'],['use','使用'],['return','返回'],['install','安装'],['delete','删除']]);
let model,loading;
async function ready(){
 if(model)return;
 if(!loading&&!memory.fits('m2m'))throw memory.shortage(true);
 try{
   loading ||= loadMultilingual()('translation','m2m',{dtype:'q8',device:'cpu',local_files_only:true,session_options:{enableCpuMemArena:false,enableMemPattern:false,graphOptimizationLevel:'all',intraOpNumThreads:Math.min(4,require("node:os").availableParallelism()),interOpNumThreads:1}});
   model=await loading;
   parentPort.postMessage({resident:'multi'});
 }finally{loading=undefined;}
}
// Only load the multilingual session when the selected direction needs it.
// One Bergamot decoder at a time; switching modes drops the old WASM instance.
let english;
function englishModel(profile){
 if(english?.profile!==profile){
  if(!memory.fits('fast'))throw memory.shortage();
  const load=require('./bergamot.cjs').loadBergamot;
  const promise=load(path.join(__dirname,'enzh'),profile==='beam3'?3:1);
  english={profile,promise};
 }
 return english.promise;
}
const cache=new Map();
async function run(texts,target,stream,stop,profile){
 const output=[],work=new Map();
 let local=profile==='qwen4'||profile==='qwen8';
 let cachedPrefix=false;
 const englishContext=target==='zh' && texts.some(t=>/\b(the|this|you|your|with|that|please|should|when|would|which)\b/i.test(t));
 texts.forEach((input,i)=>{
   const split=target==='zh'&&!/[ぁ-ヿ]/.test(input)?/(\p{Script=Han}+|[，。！？：；\n]+|[|•])/u:/([\n|•]+)/;
   const parts=output[i]=[];
   for(const chunk of input.split(split)){
    for(const part of segments(chunk,target)){
     const k=parts.push(part)-1,s=part.trim(),lang=source(s,englishContext);
     if(!lang||lang===target||/^[A-Z0-9_.+-]{1,10}$/.test(s))continue;
     const fast=profile!=='m2m'&&target==='zh'&&lang==='en';
     const key=(fast?profile:'m2m')+'\0'+target+'\0'+lang+'\0'+s;
     const put=t=>{parts[k]=part.replace(s,()=>t);};
     const known=cache.get(key)||(target==='zh'&&lang==='en'&&(clause(s)||(texts.length>1&&fragments.get(s.toLowerCase()))))||(target==='zh'&&terms.get(s.toLowerCase()));
     if(known){put(known);if(!work.size)cachedPrefix=true;continue;}
     if(!work.has(key))work.set(key,{key,s,lang,fast,assign:[]});
     if(stream)parts[k]=null;
     work.get(key).assign.push({put,i,part,k});
    }
   }
 });
 // Never join across an unfinished sentence. Otherwise a cached suffix
 // appears early and jumps around as the missing text is streamed.
 function prefix(parts){
   const gap=parts.indexOf(null);
   return (gap<0?parts:parts.slice(0,gap)).join('');
 }
 let initial=stream&&work.size?output.map(prefix):undefined;
 if(initial&&cachedPrefix){
   parentPort.postMessage({delta:{initial}});
   initial=undefined;
 }

 let ok=0;
 let last=0;
 function emit(index,value){
   parentPort.postMessage({delta:{index,value,initial}});
   initial=undefined;
 }
 for(const {key,s,lang,fast,assign} of work.values()){
   if(stop.interrupted)return;
   const ids=[];
   const preview=value=>{
     const {i,k,put}=assign[0];
     put(value);
     emit(i,output[i].slice(0,k+1).join(''));
   };
   const streamer=stream?{
     put(batch){
       for(const id of batch[0])ids.push(Number(id));
       if(stop.interrupted||ids.length<3 || Date.now()-last<70)return;
       const value=model.tokenizer.decode(ids,{skip_special_tokens:true}).trim();
       if(!value||value.endsWith('�'))return;
       preview(normalize(value,s,lang,target));
       last=Date.now();
     },
     end(){}
   }:null;
   let translated,cacheable=true;
   try {
     let raw;
     if(fast && local){
       try{
         const {translateLocal}=require('./local-llm.cjs');
         raw=await translateLocal({s,profile,signal:stop.controller.signal,
           preview:value=>{
             if(!stream||stop.interrupted||!value||Date.now()-last<70)return;
             preview(normalize(value,s,lang,target));
             last=Date.now();
           }});
       }catch{
         if(stop.interrupted)return;
         local=false;
         parentPort.postMessage({fallback:true});
       }
     }
     if(fast && !raw){
       if(profile==='qwen4'||profile==='qwen8')cacheable=false;
       try{
         const translate=await Promise.race([englishModel(profile==='beam3'?'beam3':'fast'),stop.cancelled]);
         if(stop.interrupted)return;
         raw=translate(s);
         if(!raw||/(.{4,})\1{3}/u.test(raw))raw=undefined;
       }catch(err){
         if(memory.exhausted(err)||!memory.fits('fast'))throw memory.shortage();
         if(stop.light)throw err;
       }
     }
     if(!raw){
       if(stop.light||(!model&&!loading&&!memory.fits('m2m'))){
         if(lang==='en'&&target==='zh')throw memory.shortage();
         const error=memory.shortage(true);error.heavy=true;throw error;
       }
       if(!model)await Promise.race([ready(),stop.cancelled]);
       if(stop.interrupted)return;
       stop.criteria ||= new (require('@huggingface/transformers').InterruptableStoppingCriteria)();
       const [r]=await model(s,{streamer,stopping_criteria:[stop.criteria],src_lang:lang,tgt_lang:target,num_beams:1,max_new_tokens:Math.min(280,Math.max(24,Math.ceil(s.length*1.6))),no_repeat_ngram_size:4});
     if(stop.interrupted)return;
       raw=r.translation_text.trim();
     }
     const t=normalize(raw,s,lang,target);
     if(t && !/(.{4,})\1{3}/u.test(t)){
       translated=t;ok++;
       if(cacheable){
         if(cache.size>=512)cache.delete(cache.keys().next().value);
         cache.set(key,t);
       }
     }
   }catch(error){
     if(memory.exhausted(error)){
       if(lang!=='en'||target!=='zh')error.heavy=true;
       throw error;
     }
     if(stop.light)throw error;
     // Preserve an unsupported fragment and continue with the next language.
   }
   if(stop.interrupted)return;
   for(const {put} of assign)put(translated||s);
   if(stream){
     const updated=new Set();
     for(const {i,k} of assign){
       if(updated.has(i))continue;
       updated.add(i);
       const gap=output[i].indexOf(null);
       if(gap<0||k<gap)emit(i,prefix(output[i]));
     }
   }
   parentPort.postMessage({done:Math.floor(ok*texts.length/work.size)});
   if(fast && !stop.interrupted)await new Promise(resolve=>setImmediate(resolve));
 }
 if(work.size&&!ok)throw Error('模型未能翻译正文，已保留原文。');
 return output.map(parts=>parts.join(''));
}
let running;
parentPort.on('message',async ({id,texts,target,warm,stream,cancel,light,profile='m2m'})=>{
 if(cancel!==undefined){
   if(running?.id===cancel)running.cancel();
   return;
 }
 if(warm){try{
   if(profile==='m2m')await ready();
   else if(profile==='fast'||profile==='beam3')(await englishModel(profile))('Hello.');
 }catch{ /* retry on first request */ }return;}
 const stop={light,interrupted:false,controller:new AbortController()};
 stop.cancelled=new Promise(resolve=>{
   running={id,cancel:()=>{stop.interrupted=true;stop.controller.abort();stop.criteria?.interrupt();resolve();}};
 });
 try{
   const result=await run(texts,target,stream,stop,profile);
   parentPort.postMessage(stop.interrupted?{cancelled:true}:{result});
 }catch(e){parentPort.postMessage({error:String(e.message).slice(0,220),memory:memory.exhausted(e),heavy:!!e.heavy});}
 finally{running=undefined;}
});
