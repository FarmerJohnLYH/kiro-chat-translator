'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {registerAdapters}=require('../src/integration');
test('status tracks failed extensions, cancellation, disabled settings and removal',async()=>{
  const commands={},disabled=new Set();
  let rescan,config,visible=false,picks=0,actions=0;
  const status={show(){visible=true},hide(){visible=false}};
  const all=['kiro.kiro-for-vscode','openai.chatgpt','anthropic.claude-code'].map(id=>({
    id,extensionPath:'/nonexistent-test/'+id,extensionUri:{scheme:'file'},packageJSON:{version:'1'}
  }));
  const vscode={StatusBarAlignment:{Right:2},extensions:{all,onDidChange:f=>rescan=f},
    workspace:{onDidChangeConfiguration:f=>config=f,getConfiguration:()=>({inspect:k=>({globalValue:!disabled.has(k)})})},
    window:{createStatusBarItem(side){assert.equal(side,2);return status},
      showQuickPick(items){picks++;assert.deepEqual(items.map(i=>i.label),['Kiro','Codex','Claude Code']);return items[1]},
      showErrorMessage(){},showWarningMessage(){actions++}}};
  await registerAdapters(vscode,(k,f)=>commands[k]=f,{subscriptions:[],globalStorageUri:{},globalState:{get:k=>k.includes('.allowAuto.')?true:undefined}});
  assert.ok(visible);
  assert.match(status.text,/点击适配.*3/);
  assert.match(status.tooltip,/ENOENT/);
  assert.equal(status.command,'kiroTranslate.retryInline');
  await commands.retryInline();
  assert.ok(visible);
  disabled.add('autoEnableKiro');
  await config({affectsConfiguration:()=>true});
  assert.match(status.text,/2/);
  all.pop();await rescan();
  assert.match(status.text,/Codex/);
  await commands.retryInline();
  assert.equal(actions,2);assert.equal(picks,1);
  all.pop();await rescan();assert.equal(visible,false);
});

test('retry adapts only failed targets and hides after last success',{skip:!process.env.KT_FIXTURES},async t=>{
  const fs=require('node:fs'),path=require('node:path');
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(require('node:os').tmpdir(),'kt-retry-')));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const all=[
    ['kiro','kiro.kiro-for-vscode','dist/extension.js'],
    ['anthropic','anthropic.claude-code','extension.js'],
    ['openai','openai.chatgpt','out/extension.js']
  ].map(([folder,id,main])=>{
    const extensionPath=path.join(dir,folder);
    fs.cpSync(path.join(process.env.KT_FIXTURES,folder,'extension'),extensionPath,{recursive:true});
    const file=path.join(extensionPath,main);
    fs.appendFileSync(file,'\n// simulated unverified build');
    return {id,extensionPath,file,extensionUri:{scheme:'file'},packageJSON:{version:'test'}};
  });
  let visible=false,picks=0,rollback=false;
  const state=new Map(),commands={},errors=[];
  const vscode={extensions:{all},StatusBarAlignment:{Right:2},workspace:{getConfiguration:()=>({inspect:()=>({})})},
    window:{createStatusBarItem:()=>({
      show(){if(this.command==='kiroTranslate.rollbackKiro')rollback=true;else visible=true;},
      hide(){if(this.command==='kiroTranslate.rollbackKiro')rollback=false;else visible=false;}}),
      showQuickPick(items){picks++;return items[0]},showWarningMessage:(m,o,a)=>a,
      showErrorMessage:m=>errors.push(m),showInformationMessage(){}}};
  await registerAdapters(vscode,(k,f)=>commands[k]=f,{subscriptions:[],extensionPath:path.resolve(__dirname,'..'),
    globalStorageUri:{fsPath:path.join(dir,'store')},globalState:{get:k=>state.get(k),update:(k,v)=>state.set(k,v)}});
  assert.ok(visible);
  assert.ok(rollback);
  assert.ok(fs.readFileSync(all[0].file,'utf8').includes('KT-inline'));
  assert.doesNotMatch(errors[0],/Kiro/);
  assert.match(errors[0],/Claude Code.*版本未验证.*Codex.*版本未验证/);
  for(let i=1;i<3;i++){
    await commands.retryInline();
    assert.equal(visible,i!==2);
    all.forEach(({file},j)=>assert.equal(fs.readFileSync(file,'utf8').includes('KT-inline'),j<=i));
  }
  assert.equal(picks,1);
  await commands.rollbackKiro();
  assert.equal(rollback,false);
  all.forEach(({file},j)=>assert.equal(fs.readFileSync(file,'utf8').includes('KT-inline'),j!==0));
  assert.equal(errors.length,1);
});
test('declining auto adaptation persists across restarts without file access',async()=>{
  const state=new Map();let asks=0;
  const vscode={workspace:{getConfiguration:()=>({inspect:()=>({})})},extensions:{all:[{id:'openai.chatgpt',extensionUri:{scheme:'file'},extensionPath:'/missing',packageJSON:{version:'1'}}]},
    window:{showWarningMessage(){asks++}}};
  const ctx={globalStorageUri:{},globalState:{get:k=>state.get(k),update:(k,v)=>state.set(k,v)}};
  for(let i=0;i<2;i++)await registerAdapters(vscode,()=>{},ctx);
  assert.equal(asks,1);
  assert.equal(state.get('kiroTranslate.allowAuto.openai.chatgpt'),false);
});
