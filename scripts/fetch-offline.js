'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
(async()=>{
 for(const [file,expected] of Object.entries(require('./m2m.json'))){
   const dest=path.join(process.env.KT_MODEL||'.model',file);
   const valid=b=>crypto.createHash('sha256').update(b).digest('hex')===expected;
   if(fs.existsSync(dest)&&valid(fs.readFileSync(dest)))continue;
   const res=await fetch('https://huggingface.co/Xenova/m2m100_418M/resolve/main/'+file);
   if(!res.ok)throw Error(file+' '+res.status);
   const bytes=Buffer.from(await res.arrayBuffer());
   if(!valid(bytes))throw Error('Checksum mismatch: '+file);
   fs.mkdirSync(path.dirname(dest),{recursive:true});
   fs.writeFileSync(dest,bytes);
 }
})();
