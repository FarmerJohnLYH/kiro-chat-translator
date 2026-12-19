const fs=require('fs'),path=require('path'),crypto=require('crypto');
const root=process.env.KT_OUT||path.resolve('offline');
const dest=path.join(root,'m2m');
const src=process.env.KT_MODEL||path.resolve('.model');
const deps=process.env.KT_DEPS||path.resolve('node_modules');
fs.mkdirSync(path.join(dest,'onnx'),{recursive:true});
const assets=require('./m2m.json');
for(const [name,sha] of Object.entries(assets)){
 const input=path.join(src,name), data=fs.readFileSync(input);
 if(crypto.createHash('sha256').update(data).digest('hex')!==sha)throw Error('Invalid model asset '+name);
 if(name.startsWith('onnx/decoder')){
   const layout=require('./decoder-layout.json');
   const optimized=path.join(dest,'onnx','decoder.tmp');
   require('node:child_process').execFileSync(process.env.PYTHON||'python3',['scripts/optimize-decoder.py',input,optimized]);
   const fast=fs.readFileSync(optimized);
   fs.unlinkSync(optimized);
   if(crypto.createHash('sha256').update(fast).digest('hex')!==layout.sha256)throw Error('Unexpected decoder layout');
   const offset=layout.decoderOffset,end=offset+layout.sharedBytes;
   const out=path.join(dest,'onnx/decoder.parts');
   fs.writeFileSync(out,fast.subarray(0,offset));
   fs.appendFileSync(out,fast.subarray(end));
 }else fs.copyFileSync(input,path.join(dest,name));
}
fs.writeFileSync(path.join(root,'NOTICE.txt'),[
 'M2M100 418M © Facebook, Inc. and its affiliates. Quantized ONNX from https://huggingface.co/Xenova/m2m100_418M . Output projection changed to dynamic INT8. Shared embedding bytes are stored once and restored before inference.',
 fs.readFileSync('scripts/licenses/MIT.txt'),
 'Transformers.js © Hugging Face and contributors',fs.readFileSync(deps+'/@huggingface/transformers/LICENSE'),
 'ONNX Runtime',fs.readFileSync('scripts/licenses/ortlicense'),fs.readFileSync('scripts/licenses/ortnotices'),
 'franc-min, n-gram, trigram-utils, collapse-white-space (Titus Wormer)',fs.readFileSync(deps+'/trigram-utils/license')
].join('\n'));
fs.appendFileSync(path.join(root,"NOTICE.txt"),["","OpenCC-JS (Traditional to Simplified Chinese)",...["LICENSE","THIRD_PARTY_LICENSES.md","LICENSES/Apache-2.0.txt"].map(f=>fs.readFileSync(path.resolve("node_modules/opencc-js",f)))].join("\n"));
if(require('../package.json').extensionDependencies?.includes('YuanhaoLiu.m2m100-418m-encoder')){
 const folder=path.resolve('encoder');
 fs.mkdirSync(path.join(folder,'media'),{recursive:true});
 fs.copyFileSync('media/icon.png',path.join(folder,'media/icon.png'));
 const file='onnx/encoder_model_quantized.onnx';
 fs.copyFileSync(path.join(dest,file),path.join(folder,path.basename(file)));
 fs.unlinkSync(path.join(dest,file));
}
