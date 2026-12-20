'use strict';
// Regression: 1.6.0 used the 1.5.5 "already checked" flag. Reproduce with
// the shipped adapters on a disposable verified Kiro build, then upgrade.
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const vm=require('node:vm');
const cp=require('node:child_process');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {registerAdapters}=require('../../src/integration');
const project=path.resolve(__dirname,'../..');
const fixture=process.env.KT_FIXTURES;
assert.ok(fixture,'Set KT_FIXTURES to a disposable set of extracted official releases');
const scratch=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'kt-upgrade-')));
const app=path.join(scratch,'kiro'),store=path.join(scratch,'store');
const key=x=>createHash('sha256').update(x).digest('hex');
const backup=path.join(store,'restore',key(app));
const target={id:'kiro.kiro-for-vscode',extensionPath:app,extensionUri:{scheme:'file'},packageJSON:{version:'1.7.61'}};
const state=new Map(),commands={},errors=[],notices=[];
let prompts=0;
const editor={
  extensions:{all:[target]},workspace:{isTrusted:true,getConfiguration:()=>({inspect:()=>({})})},
  window:{
    showQuickPick:items=>items[0],
    showWarningMessage:(msg,options,action)=>{if(action==='允许自动适配')prompts++;return action;},
    showInformationMessage:msg=>{notices.push(msg);},
    showErrorMessage:msg=>errors.push(msg)
  }
};
function run(fn,root,version){
  const ctx={extension:{packageJSON:{version}},extensionPath:root,subscriptions:[],globalStorageUri:{fsPath:store},
    globalState:{get:k=>state.get(k),update:(k,v)=>{if(v===undefined)state.delete(k);else state.set(k,v);}}};
  return fn(editor,(k,f)=>{commands[k]=f;},ctx);
}
function prior(rev,version){
  const dir=path.join(scratch,version);
  fs.mkdirSync(path.join(dir,'inline'),{recursive:true});
  const read=file=>cp.execFileSync('git',['show',rev+':'+file],{cwd:project,encoding:'utf8'});
  for(const file of ['inline/bridge.js','inline/button.js'])fs.writeFileSync(path.join(dir,file),read(file));
  const old={exports:{}};
  vm.runInNewContext(read('src/integration.js'),{module:old,require:require('node:module').createRequire(path.join(project,'src/integration.js')),console});
  return run(old.exports.registerAdapters,dir,version);
}
const files=()=>JSON.parse(fs.readFileSync(path.join(backup,'manifest.json'),'utf8')).map(e=>path.join(app,e.name));
const hashes=()=>files().map(f=>key(fs.readFileSync(f)));
const hasPrefetch=()=>files().every(f=>fs.readFileSync(f,'utf8').includes('kiroTranslate.prefetch'));
async function main(){
  fs.cpSync(path.join(fixture,'kiro','extension'),app,{recursive:true});
  await prior('35da038','1.5.5');
  assert.equal(prompts,1);assert.equal(hasPrefetch(),false);
  const stale=hashes();
  await prior('0edce4a','1.6.0');
  assert.deepEqual(hashes(),stale);
  assert.equal(prompts,1);
  console.log('Reproduced 1.5.5 to 1.6.0 stale adapter, previous consent retained');
  await run(registerAdapters,project,'1.6.1');
  assert.ok(hasPrefetch());assert.equal(prompts,1);assert.equal(notices.length,2);
  const patched=hashes();
  assert.ok(patched.every((h,i)=>h!==stale[i]));
  const backups=[0,1].map(i=>key(fs.readFileSync(path.join(backup,i+'.orig'))));
  assert.deepEqual(backups,require('../../src/verified.json').kiro);
  await run(registerAdapters,project,'1.6.1');
  assert.deepEqual(hashes(),patched);assert.equal(notices.length,2);
  const host=files()[0],content=fs.readFileSync(host);
  fs.appendFileSync(host,'\n// local changes');
  await run(registerAdapters,project,'1.6.2');
  assert.equal(errors.length,1);assert.match(errors[0],/文件或备份已变化/);
  assert.equal(key(fs.readFileSync(host)),key(Buffer.concat([content,Buffer.from('\n// local changes')])));
  fs.writeFileSync(host,content);
  await run(registerAdapters,project,'1.6.2');
  assert.deepEqual(hashes(),patched);assert.equal(notices.length,2);
  assert.equal(state.get('kiroTranslate.checked.'+key(app+'@1.7.61')),'1.6.2');
  await commands.undoInline();
  assert.deepEqual(hashes(),backups);
  await run(registerAdapters,project,'1.6.3');
  assert.deepEqual(hashes(),backups);assert.equal(prompts,1);
  assert.equal(errors.length,1);
  console.log('Same host upgraded both scripts, restart idempotent, modified host protected, rollback exact, manual restore retained');

  // A restored profile may say "already checked", while the actual Kiro
  // installation still runs the old, compressible overflow:auto element.
  state.clear();errors.length=0;notices.length=0;
  await prior('9bc0b6c','1.3.2');
  const ui=files()[1];
  const contents=()=>fs.readFileSync(ui,'utf8');
  assert.match(contents(),/overflow:auto;overflow-wrap:anywhere;font-size:inherit/);
  state.set('kiroTranslate.allowAuto.kiro.kiro-for-vscode',true);
  state.set('kiroTranslate.checked.'+key(app+'@1.7.61'),'1.7.1');
  const legacyView=await run(registerAdapters,project,'1.7.1');
  assert.ok(!contents().includes('data-kt-layout'));
  await legacyView();
  assert.match(contents(),/data-kt-layout/);
  assert.match(contents(),/flex:0 0 auto!important/);
  assert.deepEqual(errors,[]);
  const count=notices.length;
  await legacyView();
  assert.equal(notices.length,count);
  await commands.undoInline();
  assert.deepEqual(hashes(),backups);
  console.log('Legacy 1.3.2 renderer with a stale profile upgraded to flow layout, then restored exactly');
}
main().finally(()=>fs.rmSync(scratch,{recursive:true,force:true}));
