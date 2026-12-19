'use strict';
// From the source checkout, with a running, trusted offline Ollama daemon and
// the requested GGUF already installed (no pulls are performed by this script):
// node verify-ollama.cjs qwen4 results.json [/absolute/unpacked/extension]
// Use qwen8 for the second profile. No npm packages required on Node 22+.
// An omitted final argument tests only the source adapter, not a released VSIX.
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const path = require('node:path');
const {fork} = require('node:child_process');
const {createHash} = require('node:crypto');
const {performance} = require('node:perf_hooks');
const [profile,out,root] = process.argv.slice(2);
const model = new Map([['qwen4','qwen3:4b'],['qwen8','qwen3:8b']]).get(profile);
if (!model || !out || process.argv.length>5) {
  console.error('Usage: node verify-ollama.cjs qwen4|qwen8 results.json [unpacked-extension-root]');
  process.exit(2);
}
const sha = name => createHash('sha256').update(fs.readFileSync(name)).digest('hex');
const now = () => performance.now();
const round = value => Math.round(value*10)/10;
const han = /\p{Script=Han}/u;
const report = {
  schema:1, started:new Date().toISOString(), profile, model, passed:false,
  runtime:{os:os.platform(),arch:os.arch(),cpu:os.cpus()[0]?.model,cpus:os.availableParallelism(),
    memoryMiB:Math.round(os.totalmem()/1048576),node:process.version},
  scope:root?'source adapter + released translation worker':'source adapter only',
  notes:[
    'Real local Ollama calls. No simulated text or timer. Time includes per-sentence local model checks.',
    'First Han measures the first callback containing Chinese. Full measures completed translation, not IDE paint.',
    'Lexical regression checks are not an overall quality score. Review all outputs for meaning.',
    'The worker follows its own sentence splitting and postprocessing. Model and prompt caches may be warm.'
  ],
  cases:[],failures:[]
};
function save() {
  fs.writeFileSync(out,JSON.stringify(report,null,2)+'\n');
}
const inputs = [
  {
    id:'skipped-test',
    sentences:['The test suite finished with two failures and one skipped test.'],
    rules:[
      ['failure','失败|未通过|故障'],
      ['skip','跳过|略过|忽略|未执行|未运行'],
      ['count of two','[2二两]']
    ]
  },
  {
    id:'network-outage',
    sentences:['The log contains no evidence of a network outage.'],
    rules:[
      ['network outage','网络.{0,8}(中断|故障|掉线|断开|不通|瘫痪|断连|宕机)|断网'],
      ['negative evidence','没有|未|并无|无|找不到|看不出|不含|不包含|不存在|无法'],
      ['not a vulnerability','漏洞',false]
    ]
  },
  {
    id:'audio-modes',
    sentences:['The device supports mono audio at 16 kHz and stereo audio at 48 kHz.'],
    rules:[
      ['16 kHz','16\\s*(?:kHz|千赫|k)|16000\\s*(?:Hz|赫兹)'],
      ['48 kHz','48\\s*(?:kHz|千赫|k)|48000\\s*(?:Hz|赫兹)'],
      ['mono','单声道|单通道|单音轨'],
      ['stereo','立体声|双声道|双通道']
    ]
  },
  {
    id:'long-code-review',
    sentences:[
      'The test failed because the process exited before writing its output.',
      'I changed the test to wait for the final message instead of using a fixed delay.',
      'The change does not affect the production code.',
      'To verify the fix, I ran the test twenty times on Linux and Windows.',
      'All twenty runs passed on Linux.',
      'Two runs failed on Windows when the temporary directory contained spaces.',
      'I recommend keeping the original timeout until we understand the remaining failures.',
      'Do not merge this change into the release branch yet.',
      'The next step is to collect the complete command line and compare the arguments passed to the child process.'
    ],
    rules:[
      ['production code unchanged','(?:未|没|无|不|并非|不会).{0,18}(?:生产|正式|线上|发布|产品).{0,10}(?:代码|源码)|(?:生产|正式|线上|发布|产品).{0,10}(?:代码|源码).{0,18}(?:未|没|无|不)'],
      ['Linux','Linux'],['Windows','Windows'],['twenty','20|二十'],
      ['temporary directory with spaces','空格|空白字符'],
      ['negative merge recommendation','(?:别|勿|不要|不得|不应|不能|不宜|暂缓|禁止|暂不|先不|暂时不|不建议|不急于|请勿).{0,24}(?:合并|并入|整合)'],
      ['last sentence','子进程'],['command line','命令行|命令列']
    ]
  }
];

// Diagnostics are limited to localhost and never follow redirects or use proxies.
async function getLocal(route) {
  const raw=await new Promise((resolve,reject)=>{
    const req=http.get({protocol:'http:',hostname:'127.0.0.1',port:11434,path:route,
      agent:false,signal:AbortSignal.timeout(5000)},res=>{
      if(res.statusCode!==200){res.destroy();reject(Error('Ollama metadata unavailable'));return;}
      let data='';
      res.setEncoding('utf8');
      res.on('error',reject);
      res.on('data',chunk=>{
        data+=chunk;
        if(data.length>1048576)res.destroy(Error('Metadata too large'));
      });
      res.on('end',()=>resolve(data));
    });
    req.on('error',reject);
  });
  try {return JSON.parse(raw);} catch {throw Error('Invalid metadata');}
}

function runWorker(child,text,id,preview) {
  return new Promise((resolve,reject)=>{
    const finish=(err,value)=>{
      clearTimeout(timer);
      child.off('message',message);
      child.off('exit',exit);
      child.off('error',exit);
      if(err)reject(err);else resolve(value);
    };
    const timer=setTimeout(()=>finish(Error('Release worker timed out')),480000);
    const exit=()=>finish(Error('Release worker exited prematurely'));
    const message=m=>{
      if(m.error||m.fallback||m.cancelled||m.resident==='multi'){
        finish(Error(m.fallback?'Qwen unavailable, release worker attempted fallback':'Release worker error or unintended model'));
      }else if(m.delta?.index===0&&typeof m.delta.value==='string'){
        preview(m.delta.value);
      }else if(m.result){
        if(m.result.length!==1||typeof m.result[0]!=='string')finish(Error('Wrong worker result'));
        else finish(null,m.result[0]);
      }
    };
    child.on('message',message);
    child.once('exit',exit);
    child.once('error',exit);
    child.send({id,profile,target:'zh',texts:[text],stream:true});
  });
}
async function benchmark(mode,run) {
  for(const item of inputs){
    const source=item.sentences.join(' ');
    const entry={mode,id:item.id,source,stream:[],checks:[],passed:false};
    report.cases.push(entry);
    const start=now();
    let previous='';
    const capture=value=>{
      if(!value||value===previous)return;
      previous=value;
      const t=round(now()-start);
      if(han.test(value))entry.firstHanMs??=t;
      entry.stream.push({ms:t,chars:Array.from(value).length});
    };
    try {
      const translation=await run(source,item,capture,entry);
      entry.fullMs=round(now()-start);
      entry.translation=translation;
      entry.firstChunkMs=entry.stream[0]?.ms;
      entry.uniqueChunks=entry.stream.length;
      const check=(name,ok)=>entry.checks.push({name,passed:!!ok});
      check('Chinese received',han.test(translation)&&typeof entry.firstHanMs==='number');
      check('No exposed thinking or invalid decoding',!/<\/?think\b|\uFFFD/i.test(translation));
      check('Final stream equals result',previous.trim()===translation.trim());
      if(item.sentences.length>1){
        check('Multiple distinct streamed prefixes',entry.uniqueChunks>=item.sentences.length &&
          entry.firstHanMs<entry.fullMs);
      }
      for(const [label,pattern,expected=true] of item.rules)
        check(label,new RegExp(pattern,'iu').test(translation)===expected);
      entry.passed=entry.checks.every(c=>c.passed);
      if(!entry.passed)report.failures.push(mode+'/'+item.id+': '+entry.checks.filter(c=>!c.passed).map(c=>c.name).join(', '));
      console.log(mode,item.id,'first Han',entry.firstHanMs,'ms, full',entry.fullMs,'ms, chunks',entry.uniqueChunks,entry.passed?'PASS':'FAIL');
    } catch(e) {
      entry.fullMs=round(now()-start);
      entry.error=e.message;
      throw e;
    } finally {save();}
  }
}
async function main(){
  const adapter=path.resolve('src/local-llm.cjs');
  report.sourceSha256=sha(adapter);
  const {translateLocal}=require(adapter);
  report.ollamaVersion=(await getLocal('/api/version')).version;
  const installed=(await getLocal('/api/tags')).models.find(x=>x.name===model);
  if(!installed||installed.remote_model||installed.remote_host||
      (installed.model&&installed.model!==model)||installed.details?.format!=='gguf'||!installed.digest)
    throw Error('Local GGUF not installed, remote alias, or missing digest');
  report.installed={tag:installed.name,digest:installed.digest,size:installed.size,
    family:installed.details.family,parameters:installed.details.parameter_size,quantization:installed.details.quantization_level};
  if(root){
    const pkg=JSON.parse(fs.readFileSync(path.resolve(root,'package.json'),'utf8'));
    if(pkg.name!=='kiro-chat-translator')throw Error('Unexpected extension identity');
    report.release={version:pkg.version,workerSha256:sha(path.resolve(root,'offline/worker.cjs'))};
  }
  save();
  await benchmark('adapter',async(_source,item,capture,entry)=>{
    let output='';
    entry.segments=[];
    for(const s of item.sentences){
      const before=now();
      let first,prior='',count=0;
      const translated=await translateLocal({profile,s,signal:AbortSignal.timeout(50000),preview:value=>{
        if(value!==prior)count++;
        if(han.test(value))first??=round(now()-before);
        prior=value;
        capture(output+value);
      }});
      entry.segments.push({source:s,translation:translated,firstHanMs:first,fullMs:round(now()-before),chunks:count});
      if(prior!==translated||!han.test(translated))throw Error('Adapter returned a missing or incomplete segment');
      output+=translated+' ';
    }
    if(item.sentences.length>1&&!entry.segments.some(x=>x.chunks>=2))throw Error('No incremental Ollama tokens received');
    return output.trim();
  });
  if(root){
    const child=fork(path.resolve(root,'offline/worker.cjs'),[],{
      execArgv:[],stdio:['ignore','ignore','ignore','ipc'],cwd:path.resolve(root),
      env:{PATH:process.env.PATH,HOME:process.env.HOME,NODE_OPTIONS:'',ELECTRON_RUN_AS_NODE:'1'}
    });
    let id=0;
    try {
      await benchmark('released-worker',(source,item,capture)=>runWorker(child,source,++id,capture));
    } finally {child.kill();}
  }
  const tag=(await getLocal('/api/tags')).models.find(x=>x.name===model);
  if(tag?.digest!==installed.digest||tag.remote_model||tag.remote_host)throw Error('Model inventory changed during test');
  report.passed=report.failures.length===0;
}
main().catch(error=>{
  report.failures.push(String(error.message).slice(0,300));
}).finally(()=>{
  report.finished=new Date().toISOString();
  save();
  if(!report.passed){
    console.error('Ollama verification failed:',report.failures.join(' | '));
    process.exitCode=1;
  }else console.log('PASS',profile,report.scope);
});
