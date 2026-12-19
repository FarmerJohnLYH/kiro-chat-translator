'use strict';
const parentPort={postMessage:m=>process.send(m),on:(name,fn)=>process.on(name,fn)};
process.on('disconnect',()=>process.exit(0));
const path=require('node:path');
const {env,pipeline}=require('@huggingface/transformers');
const {franc}=require('franc-min');
env.allowRemoteModels=false;
env.useFSCache=false;
env.localModelPath=__dirname+path.sep;
// The quantized encoder and decoder have an identical 112 MiB embedding range.
env.useCustomCache=true;
env.customCache={put:async()=>{},match:async key=>{
 if(key.endsWith('encoder_model_quantized.onnx')&&process.env.KT_ENCODER){
   return {status:200,arrayBuffer:async()=>{
     const data=await require('node:fs/promises').readFile(process.env.KT_ENCODER);
     if(require('crypto').createHash('sha256').update(data).digest('hex')!==require('../scripts/m2m.json')['onnx/encoder_model_quantized.onnx'])throw Error('编码器校验失败');
     return data.byteOffset===0&&data.length===data.buffer.byteLength?data.buffer:data.buffer.slice(data.byteOffset,data.byteOffset+data.length);
   }};
 }
 if(!key.endsWith('decoder_model_merged_quantized.onnx'))return;
 return {status:200,arrayBuffer:async()=>{
   const fs=require('fs');
   const base=path.join(__dirname,'m2m','onnx');
   const buffer=Buffer.allocUnsafeSlow(344128178);
   const start=16777216+5752001,size=117440512;
   function read(name,pos,count,at){
     const fd=fs.openSync(name==='encoder_model_quantized.onnx'&&process.env.KT_ENCODER||path.join(base,name),'r');
     try {if(fs.readSync(fd,buffer,at,count,pos)!==count)throw Error('模型文件不完整');}
     finally{fs.closeSync(fd);}
   }
   read('decoder.parts',0,start,0);
   read('encoder_model_quantized.onnx',16777216,size,start);
   read('decoder.parts',start,buffer.length-start-size,start+size);
   if(require('crypto').createHash('sha256').update(buffer).digest('hex')!==require('../scripts/m2m.json')['onnx/decoder_model_merged_quantized.onnx'])throw Error('模型校验失败');
   return buffer.buffer;
 }};
}};
const iso={eng:'en',spa:'es',fra:'fr',por:'pt',ita:'it',deu:'de',nld:'nl',pol:'pl',dan:'da',swe:'sv',fin:'fi',tur:'tr',ind:'id',vie:'vi',ron:'ro',hun:'hu',ces:'cs',cat:'ca',afr:'af',swa:'sw',slk:'sk',slv:'sl',hrv:'hr',nor:'no',tgl:'tl',uzn:'uz',som:'so',lit:'lt',lav:'lv',est:'et'};
const scripts=[['ja',/[ぁ-ヿ]/],['ko',/[가-힣]/],['zh',/\p{Script=Han}/u],['hi',/\p{Script=Devanagari}/u],['uk',/[іїєґ]/i],['ru',/\p{Script=Cyrillic}/u],['fa',/[پچژگ]/],['ar',/\p{Script=Arabic}/u],['th',/\p{Script=Thai}/u],['el',/\p{Script=Greek}/u],['he',/\p{Script=Hebrew}/u],['bn',/\p{Script=Bengali}/u],['ta',/\p{Script=Tamil}/u],['te',/\p{Script=Telugu}/u],['ml',/\p{Script=Malayalam}/u],['ka',/\p{Script=Georgian}/u],['hy',/\p{Script=Armenian}/u],['gu',/\p{Script=Gujarati}/u],['pa',/\p{Script=Gurmukhi}/u],['km',/\p{Script=Khmer}/u],['my',/\p{Script=Myanmar}/u]];
function source(s){
  for(const [id,re] of scripts)if(re.test(s))return id;
  if(!/\p{Script=Latin}/u.test(s))return;
  if(/\b(hello|the|this|you|with|from|your|which|that|how|please)\b/i.test(s))return 'en';
  if(/[¿¡ñ]|\b(hola|gracias|buenos)\b/i.test(s))return 'es';
  if(/[ãõ]|português|obrigad[oa]|olá/iu.test(s))return 'pt';
  if(/\b(bonjour|merci|salut)\b/i.test(s))return 'fr';
  if(/\b(hallo|danke|guten)\b/i.test(s))return 'de';
  if(/\b(ciao|grazie)\b/i.test(s))return 'it';
  return iso[franc(s,{only:Object.keys(iso),minLength:14})]||'en';
}
const terms=new Map(Object.entries({'microphone':'麦克风','sampling rate':'采样率','sample rate':'采样率','time complexity':'时间复杂度','signal-to-noise ratio':'信噪比','frequency response':'频率响应','hello':'你好','hello!':'你好！','hello! how can i help you?':'你好！有什么可以帮你的吗？','hello, world!':'你好，世界！','hola':'你好','hola, ¿cómo estás?':'你好，你好吗？'}));
function normalize(s,original,lang,target){
 if(target==='zh' && lang==='en'){
   if(/\bmicrophone\b/i.test(original))s=s.replace(/微型(?=录|记)|话筒|微音器|麦克风机/g,'麦克风');
   if(/sampl(?:ing|e) rate/i.test(original))s=s.replace(/样品速度|样本率|抽样速度|取样率|采样速度/g,'采样率');
 }
 return target==='zh'?s.replace(/,(?=[\u3400-\u9fff])/g,'，').replace(/\?$/,'？'):s;
}
let model;
const cache=new Map();
async function run(texts,target){
 const output=[],work=new Map();
 texts.forEach((input,i)=>{
   const split=target==='zh'&&!/[ぁ-ヿ]/.test(input)?/(\p{Script=Han}+|[，。！？：；\n]+|[|•])/u:/([\n|•]+)/;
   const parts=output[i]=[];
   for(const chunk of input.split(split)){
    for(const part of chunk.match(/.{1,300}(?:\s+|$)|.{1,300}|\n/gus)||[]){
     const k=parts.push(part)-1,s=part.trim(),lang=source(s);
     if(!lang||lang===target||/^[A-Z0-9_.+-]{1,10}$/.test(s))continue;
     const key=target+'\0'+lang+'\0'+s;
     const put=t=>{parts[k]=part.replace(s,()=>t);};
     const known=cache.get(key)||(target==='zh'&&terms.get(s.toLowerCase()));
     if(known){put(known);continue;}
     if(!work.has(key))work.set(key,{key,s,lang,assign:[]});
     work.get(key).assign.push(put);
    }
   }
 });
 if(work.size){
   model ||=await pipeline('translation','m2m',{dtype:'q8',device:'cpu',local_files_only:true,session_options:{enableCpuMemArena:false,enableMemPattern:false,graphOptimizationLevel:'basic',intraOpNumThreads:2,interOpNumThreads:1}});
 }
 let ok=0;
 for(const {key,s,lang,assign} of work.values()){
   try {
     const [r]=await model(s,{src_lang:lang,tgt_lang:target,num_beams:1,max_new_tokens:Math.min(280,Math.max(24,Math.ceil(s.length*1.6))),no_repeat_ngram_size:4});
     const t=normalize(r.translation_text.trim(),s,lang,target);
     if(t && !/(.{4,})\1{3}/u.test(t)){
       assign.forEach(f=>f(t));ok++;
       if(cache.size>=512)cache.delete(cache.keys().next().value);
       cache.set(key,t);
     }
   }catch{ /* Keep this fragment, continue with the next language. */ }
   parentPort.postMessage({done:Math.floor(ok*texts.length/work.size)});
 }
 if(work.size&&!ok)throw Error('模型未能翻译正文，已保留原文。');
 return output.map(parts=>parts.join(''));
}
parentPort.on('message',async ({texts,target})=>{
 try{parentPort.postMessage({result:await run(texts,target)});}
 catch(e){parentPort.postMessage({error:String(e.message).slice(0,220)});}
});
