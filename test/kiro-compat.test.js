'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {registerAdapters}=require('../src/integration');
const host='class Chat{getHtmlForWebview(v,o={}){let html="";return html}}';
const footer='function Footer({getMarkdown:$s,requestIds:i}){const u=a(()=>$s?.()??"","getTurnMarkdown");'+
  'return m.jsxs("div",{className:"kiro-turn-usage-summary-actions",children:[m.jsx(Copy,{getMarkdown:u})]})}';
const marker='/* KT-inline-1.3 */';

function fixture(t,id='kiro.kiro-for-vscode'){
  const tmp=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'kt-compat-')));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const dir=path.join(tmp,'聊天组件'),storage=path.join(tmp,'store');
  const main=path.join(dir,'dist/extension.js'),ui=path.join(dir,'packages/kiro-ui-agent-chat/dist/assets/chat.js');
  for(const [file,text] of [[main,host],[ui,footer]]){
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,text);
  }
  const x={id,extensionPath:dir,extensionUri:{scheme:'file'},packageJSON:{version:'2.0.0'}};
  const consent='kiroTranslate.allowAuto.'+id.toLowerCase();
  const state=new Map([[consent,true]]),commands={},errors=[],notices=[],warnings=[],status=new Map();
  const editor={
    env:{remoteName:'ssh-remote'},
    extensions:{all:[x],onDidChange:fn=>{editor.rescan=fn;}},
    workspace:{isTrusted:true,getConfiguration:()=>({inspect:()=>({globalValue:editor.enabled})})},
    StatusBarAlignment:{Right:2},
    commands:{executeCommand:cmd=>{editor.executed=cmd;}},
    window:{
      createStatusBarItem:()=>({show(){status.set(this.command,this);},hide(){status.delete(this.command);}}),
      showQuickPick:items=>items[0],
      showWarningMessage:(message,options,action)=>{warnings.push({message,options,action});return editor.cancel?undefined:action;},
      showErrorMessage:m=>errors.push(m),
      showInformationMessage:(message,...actions)=>{notices.push({message,actions});return editor.answer?.(message,actions);}
    }
  };
  const ctx={extensionPath:path.resolve(__dirname,'..'),globalStorageUri:{fsPath:storage},subscriptions:[],
    globalState:{get:k=>state.get(k),update:(k,v)=>v===undefined?state.delete(k):state.set(k,v)}};
  const start=async(version='1.7.3')=>{
    status.clear();
    ctx.extension={packageJSON:{version}};
    return registerAdapters(editor,(key,fn)=>{commands[key]=fn;},ctx);
  };
  const files=()=>[main,ui].map(file=>fs.readFileSync(file,'utf8'));
  const backup=name=>{
    const folder=path.join(storage,'restore');
    return path.join(folder,fs.readdirSync(folder)[0],name);
  };
  return {start,x,main,ui,files,backup,consent,state,commands,errors,notices,warnings,status,editor};
}

for(const id of ['kiro.kiro-for-vscode','kiro.kiroAgent'])test(id+' auto adapts, rolls back after reload and retries on next version',async t=>{
  const f=fixture(t,id);
  f.editor.answer=()=>'重新加载';
  const original=f.files();
  await f.start();
  const patched=f.files();
  for(const content of patched){
    assert.equal(content.split(marker).length,2);
    assert.doesNotThrow(()=>new Function(content)); // Parse the synthetic patched scripts without running them.
  }
  assert.match(patched[1],/\(el,\$s,"kiro"\)/);
  assert.equal(f.editor.executed,'workbench.action.reloadWindow');
  assert.deepEqual(f.notices[0].actions,['重新加载','回退本版']);
  assert.deepEqual(f.warnings,[]);
  await f.start();
  assert.deepEqual(f.files(),patched);
  assert.equal(f.notices.length,1);
  assert.match(f.status.get('kiroTranslate.rollbackKiro').text,/回退 Kiro 翻译/);
  f.editor.cancel=true;
  await f.commands.rollbackKiro();
  assert.deepEqual(f.files(),patched);
  f.editor.cancel=false;
  await f.commands.rollbackKiro();
  assert.deepEqual(f.files(),original);
  assert.equal(f.status.size,0);
  await f.editor.rescan();
  await f.start('1.8.0');
  assert.deepEqual(f.files(),original);
  f.x.packageJSON.version='2.0.1';
  fs.appendFileSync(f.main,'\n// upgraded');
  const next=f.files();
  await f.editor.rescan();
  assert.ok(f.files().every(s=>s.includes(marker)));
  await f.commands.rollbackKiro();
  assert.deepEqual(f.files(),next);
  assert.deepEqual(f.errors,[]);
});

test('notification action reverts immediately and manual enable overrides only that rollback',{timeout:5000},async t=>{
  const f=fixture(t);
  const done=new Promise(resolve=>{f.editor.answer=(message,actions)=>{
    if(actions.includes('回退本版'))return '回退本版';
    if(message.includes('已恢复'))resolve();
  };});
  await f.start();
  await done;
  assert.deepEqual(f.files(),[host,footer]);
  assert.equal(f.warnings.length,0);
  f.editor.answer=undefined;
  await f.start();
  assert.equal(f.status.size,0);
  await f.commands.enableInline();
  assert.ok(f.files().every(s=>s.includes(marker)));
  await f.commands.undoInline();
  f.x.packageJSON.version='2.0.2';
  await f.start();
  assert.deepEqual(f.files(),[host,footer]);
  assert.deepEqual(f.errors,[]);
});

test('old notification cannot roll back a newer build at the same path',async t=>{
  const f=fixture(t);
  let respond;
  f.editor.answer=()=>new Promise(resolve=>{respond=resolve;});
  await f.start();
  f.editor.answer=undefined;
  f.x.packageJSON.version='2.0.2';
  fs.writeFileSync(f.main,host+'\n// newer');
  fs.writeFileSync(f.ui,footer);
  await f.editor.rescan();
  const patched=f.files();
  assert.ok(patched.every(s=>s.includes(marker)));
  respond('回退本版');
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(f.errors[0],/适配已变化/);
  assert.deepEqual(f.files(),patched);
  assert.ok(f.status.has('kiroTranslate.rollbackKiro'));
});

test('translator upgrade reuses the pristine backup of an already patched unknown Kiro',async t=>{
  const f=fixture(t);
  await f.start();
  await f.start('1.7.4');
  assert.equal(f.notices.length,1);
  assert.ok(f.status.has('kiroTranslate.rollbackKiro'));
  await f.commands.rollbackKiro();
  assert.deepEqual(f.files(),[host,footer]);
  assert.deepEqual(f.errors,[]);
});

test('a minified message getter named el is not shadowed by the React ref',async t=>{
  const f=fixture(t);
  fs.writeFileSync(f.ui,footer.replaceAll('$s','el'));
  await f.start();
  assert.deepEqual(f.errors,[]);
  assert.match(f.files()[1],/ref:node=>[\s\S]*\(node,el,"kiro"\)/);
});

for(const what of ['script','backup','manifest'])test('refuse rollback after '+what+' changes',async t=>{
  const f=fixture(t);
  await f.start();
  const file=what==='script'?f.ui:f.backup(what==='backup'?'1.orig':'manifest.json');
  fs.appendFileSync(file,' ');
  const before=f.files();
  await f.commands.rollbackKiro();
  assert.match(f.errors[0],/已变化/);
  assert.deepEqual(f.files(),before);
  assert.ok(f.status.has('kiroTranslate.rollbackKiro'));
});

for(const [name,mutate] of [
  ['no host hook',f=>fs.writeFileSync(f.main,'// replaced')],
  ['duplicate host hooks',f=>fs.appendFileSync(f.main,host)],
  ['no footer',f=>fs.writeFileSync(f.ui,'// replaced')],
  ['ambiguous message getter',f=>fs.appendFileSync(f.ui,footer.split('return')[0])],
  ['duplicate matching scripts',f=>fs.copyFileSync(f.ui,f.ui+'.copy.js')]
])test(name+' leaves both scripts untouched',async t=>{
  const f=fixture(t);
  mutate(f);
  const before=f.files();
  await f.start();
  assert.deepEqual(f.files(),before);
  assert.equal(f.errors.length,1);
  assert.ok(f.status.has('kiroTranslate.retryInline'));
  assert.ok(!f.status.has('kiroTranslate.rollbackKiro'));
});

test('compatibility never bypasses denied consent, machine setting or workspace trust',async t=>{
  const f=fixture(t);
  f.state.delete(f.consent);
  f.editor.workspace.isTrusted=false;
  await f.start();
  f.editor.workspace.isTrusted=true;
  f.editor.enabled=false;
  await f.start();
  assert.equal(f.warnings.length,0);
  f.editor.enabled=true;
  f.editor.cancel=true;
  await f.start();
  await f.start();
  assert.equal(f.warnings.length,1);
  assert.match(f.warnings[0].options.detail,/Kiro 新版/);
  assert.equal(f.state.get(f.consent),false);
  assert.deepEqual(f.files(),[host,footer]);
  assert.deepEqual(f.notices,[]);
  assert.deepEqual(f.errors,[]);
});
