'use strict';
// Run against a read-only Kiro desktop or SSH package. Only the two
// relevant files are copied into an isolated profile before modification.
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {plan,registerAdapters}=require('../../src/integration');
const root=path.resolve(__dirname,'../..');
const fixture=fs.realpathSync(process.env.KT_KIRO_AGENT);
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const tmp=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'kt-desktop-')));
const dir=path.join(tmp,'kiro.kiro-agent');
const packageJSON=JSON.parse(fs.readFileSync(path.join(fixture,'package.json'),'utf8'));
const target={id:packageJSON.publisher+'.'+packageJSON.name,extensionPath:dir,extensionUri:{scheme:'file'},packageJSON};
const state=new Map(), commands={}, errors=[], notices=[];
const editor={workspace:{isTrusted:true,getConfiguration:()=>({inspect:()=>({})})},
  extensions:{all:[target]},window:{
    showQuickPick:items=>items[0],showWarningMessage:(m,o,a)=>a,
    showInformationMessage:m=>{notices.push(m);},showErrorMessage:m=>errors.push(m)
  }};
const ctx={extensionPath:root,subscriptions:[],globalStorageUri:{fsPath:path.join(tmp,'profile')},
  globalState:{get:k=>state.get(k),update:(k,v)=>state.set(k,v)}};
const activate=()=>registerAdapters(editor,(id,cmd)=>{commands[id]=cmd;},ctx);

async function run(){
  const key='kiroTranslate.checked.'+sha(dir+'@'+packageJSON.version);
  const files=await plan(fixture,target.id,root,undefined,key);
  assert.equal(files.length,2);
  const bridge=files[0].next.slice(files[0].next.indexOf('/* KT-inline-1.3 */'));
  assert.ok(bridge.includes(JSON.stringify(key)));
  for(const f of files){
    const copy=path.join(dir,path.relative(fixture,f.file));
    fs.mkdirSync(path.dirname(copy),{recursive:true});
    fs.copyFileSync(f.file,copy);
    f.copy=copy;
  }
  const digests=()=>files.map(f=>sha(fs.readFileSync(f.copy)));
  const original=digests();
  await activate();
  assert.deepEqual(errors,[]);
  assert.deepEqual(digests(),files.map(f=>sha(f.next)));
  assert.ok(files[1].next.includes('data-kt-layout'));
  await activate();
  assert.equal(notices.length,1);
  await commands.undoInline();
  assert.deepEqual(digests(),original);

  // An unrelated asset edit must not disable an otherwise compatible build.
  state.clear();
  fs.appendFileSync(files[1].copy,'\n// new build');
  const edited=digests();
  await activate();
  assert.deepEqual(errors,[]);
  assert.match(notices.at(-1),/兼容模式/);
  assert.doesNotMatch(notices.at(-1),/回退/);
  assert.ok(digests().every((h,i)=>h!==edited[i]));
  await activate();
  await commands.kiroAdapterState(key,true);
  await commands.rollbackKiro();
  assert.deepEqual(errors,[]);
  assert.deepEqual(digests(),edited);
  await activate();
  assert.deepEqual(digests(),edited);
  console.log('Verified backup, activation, restart, restore and compatibility rollback',target.id,packageJSON.version,original);
}
run().finally(()=>fs.rmSync(tmp,{recursive:true,force:true}));
