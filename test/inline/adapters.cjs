const fs=require('node:fs'),cp=require('child_process'),vm=require('vm'),assert=require('assert/strict'),path=require('path');
const fixture=process.env.KT_FIXTURES;
assert.ok(fixture,'Set KT_FIXTURES to a disposable set of extracted official releases');
const tmp=fs.mkdtempSync(path.join(require('os').tmpdir(),'adapters-')),dir=tmp+'/apps';
const {registerAdapters}=require(process.cwd()+'/src/integration');
const old={exports:{}};
vm.runInNewContext(cp.execFileSync('git',['show','88add49:src/integration.js'],{encoding:'utf8'}),{module:old,require,console});
const previous=tmp+'/previous';
fs.mkdirSync(previous+'/inline',{recursive:true});
for(const name of ['button.js','bridge.js'])fs.writeFileSync(previous+'/inline/'+name,cp.execFileSync('git',['show','88add49:inline/'+name]));
const targets=[['kiro','kiro.kiro-for-vscode','1.7.61'],['anthropic','anthropic.claude-code','2.1.353'],['openai','openai.chatgpt','26.51215.41732']].map(([name,id,version])=>({id,extensionUri:{scheme:'file'},extensionPath:dir+'/'+name+'/extension',packageJSON:{version}}));
const commands={},reg=(k,f)=>commands[k]=f;
let picked=0,notices=0,errs=[],manual=false;
const v={extensions:{all:targets},workspace:{isTrusted:true,getConfiguration:()=>({inspect:()=>({})})},window:{showQuickPick:items=>{assert(manual);return items[picked]},showInformationMessage:()=>{notices++},showWarningMessage:(m,o,a)=>{assert(manual||a==="允许自动适配");return a},showErrorMessage:m=>errs.push(m)}};
let st=new Map();
const ctx={extensionPath:process.cwd(),globalStorageUri:{fsPath:tmp+'/store'},globalState:{get:k=>st.get(k),update:(k,v)=>st.set(k,v)}};
const start=()=>registerAdapters(v,reg,ctx);
const files=['dist/extension.js','extension.js','out/extension.js'];
function installed(){return targets.map((t,i)=>fs.readFileSync(t.extensionPath+'/'+files[i],'utf8').includes('KT-inline'))}
const compare=()=>cp.execFileSync('diff',['-qr',fixture,dir]);
(async()=>{
 fs.cpSync(fixture,dir,{recursive:true});
 await start();assert.deepEqual(installed(),[true,true,true]);assert.deepEqual(errs,[]);assert.equal(notices,1);
 await start();assert.equal(notices,1);
 manual=true; picked=1;await commands.undoInline();assert.deepEqual(installed(),[true,false,true]);
 for(picked of [0,2])await commands.undoInline();compare();
 manual=false;await start();compare();console.log('auto all, restart, independent restore, original bytes OK');
 st.clear();ctx.extensionPath=previous;
 await old.exports.registerAdapters(v,reg,ctx);
 manual=true;for(picked of [1,2])await commands.enableInline();
 manual=false;ctx.extensionPath=process.cwd();await start();
 assert.deepEqual(errs,[]);
 for(const t of targets){
  const key=require('crypto').createHash('sha256').update(t.extensionPath).digest('hex');
  const files=JSON.parse(fs.readFileSync(tmp+'/store/restore/'+key+'/manifest.json'));
  assert(files.some(e=>fs.readFileSync(t.extensionPath+'/'+e.name,'utf8').includes('function removeResult()')));
 }
 manual=true;for(picked of [0,1,2])await commands.undoInline();compare();
 console.log('1.4 -> 1.5 in-place migration and rollback all OK');
 st.clear();manual=false;fs.appendFileSync(targets[1].extensionPath+'/extension.js','\n// simulated different build');
 await start();assert.deepEqual(installed(),[true,false,true]);assert.equal(errs.length,1);
 console.log('unknown build isolation OK');
})().finally(()=>fs.rmSync(tmp,{force:true,recursive:true}));
