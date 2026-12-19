const fs=require('fs'),path=require('path');
const deps=process.env.KT_DEPS||path.resolve('node_modules'),out=process.env.KT_OUT||path.resolve('offline');
fs.mkdirSync(out,{recursive:true});
const ort=deps+'/onnxruntime-node';
const esbuild=require('esbuild');
esbuild.buildSync({entryPoints:['src/single-worker.cjs'],platform:'node',bundle:true,minify:true,format:'cjs',outfile:out+'/worker.cjs',target:'node18',nodePaths:[deps],alias:{'sharp':path.resolve('scripts/no-images.cjs'),'onnxruntime-node':ort+'/dist/index.js'},external:['../bin/napi-v3/*'],legalComments:'eof'});
if(!process.env.KT_KEEP_BIN)for(const platform of ['win32','linux','darwin'])for(const arch of ['x64','arm64']){
 const dir=platform+'/'+arch;
 const dst=out+'/bin/napi-v3/'+dir;
 fs.mkdirSync(dst,{recursive:true});
 const base=ort+'/bin/napi-v3/'+dir;
 for(const file of fs.readdirSync(base))if(!file.endsWith('.so.1.21.0'))fs.copyFileSync(base+'/'+file,dst+'/'+file);
}
const file=out+'/worker.cjs';
fs.writeFileSync(file,fs.readFileSync(file,'utf8').replaceAll('../bin/napi-v3/','./bin/napi-v3/'));
// Fixed upstream enzh assets, also available to fully offline builds.
fs.cpSync(path.resolve('models/enzh'),path.join(out,'enzh'),{recursive:true});
