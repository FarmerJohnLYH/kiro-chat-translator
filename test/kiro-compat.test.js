'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {createHash}=require('node:crypto');
const {registerAdapters}=require('../src/integration');
const rollbackCommand='kiroTranslate.rollbackKiro';
const rollbackContext='kiroTranslate.kiroRollbackAvailable';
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
  // Retain every show() across restarts to catch even a briefly visible item.
  const shown=new Set(),context=new Map();
  const editor={
    env:{remoteName:'ssh-remote'},
    extensions:{all:[x],onDidChange:fn=>{editor.rescan=fn;}},
    workspace:{isTrusted:true,getConfiguration:()=>({inspect:()=>({globalValue:editor.enabled})})},
    StatusBarAlignment:{Right:2},
    commands:{executeCommand:(cmd,key,value)=>{
      if(cmd==='setContext')context.set(key,value);
      else editor.executed=cmd;
    }},
    window:{
      createStatusBarItem:()=>({show(){shown.add(this.command);status.set(this.command,this);},hide(){status.delete(this.command);}}),
      showQuickPick:items=>items[0],
      showWarningMessage:(message,options,action)=>{warnings.push({message,options,action});return editor.cancel?undefined:action;},
      showErrorMessage:(message,...actions)=>{errors.push(message);assert.deepEqual(actions,[]);},
      showInformationMessage:(message,...actions)=>{notices.push({message,actions});return editor.answer?.(message,actions);}
    }
  };
  const ctx={extensionPath:path.resolve(__dirname,'..'),globalStorageUri:{fsPath:storage},subscriptions:[],
    globalState:{get:k=>state.get(k),update:(k,v)=>v===undefined?state.delete(k):state.set(k,v)}};
  const start=async(version='1.7.3')=>{
    status.clear();
    for(const key of Object.keys(commands))delete commands[key];
    ctx.extension={packageJSON:{version}};
    return registerAdapters(editor,(key,fn)=>{commands[key]=fn;},ctx);
  };
  const canRollback=()=>context.get(rollbackContext)===true;
  const runtime=(failed=true,suffix='')=>{
    const hash=createHash('sha256').update(x.extensionPath+'@'+x.packageJSON.version).digest('hex');
    return commands.kiroAdapterState('kiroTranslate.checked.'+hash+suffix,failed);
  };
  const pendingRollback=()=>{
    const warn=editor.window.showWarningMessage;
    let confirm;
    editor.window.showWarningMessage=(_m,_o,action)=>new Promise(resolve=>{confirm=()=>resolve(action);});
    const done=commands.rollbackKiro();
    editor.window.showWarningMessage=warn;
    return ()=>{confirm();return done;};
  };
  // Simulate a translator update missing inline/bridge.js. The installed Kiro
  // scripts and backup remain valid, so only the new adaptation should fail.
  const failRecheck=async()=>{
    const root=ctx.extensionPath;
    ctx.extensionPath=tmp;
    try{await start('1.7.4');}finally{ctx.extensionPath=root;}
    assert.match(errors[0],/bridge\.js/);
    assert.match(status.get(rollbackCommand).text,/回退 Kiro 翻译/);
    assert.ok(canRollback());
  };
  const files=()=>[main,ui].map(file=>fs.readFileSync(file,'utf8'));
  const backup=name=>{
    const folder=path.join(storage,'restore');
    return path.join(folder,fs.readdirSync(folder)[0],name);
  };
  return {start,failRecheck,canRollback,runtime,pendingRollback,x,main,ui,files,backup,consent,state,commands,errors,notices,warnings,status,shown,editor};
}

test('the command palette only offers rollback for a recoverable Kiro error',()=>{
  const {menus}=require('../package.json').contributes;
  const entries=menus.commandPalette.filter(item=>item.command===rollbackCommand);
  assert.deepEqual(entries.map(item=>item.when),[rollbackContext]);
});

for(const id of ['kiro.kiro-for-vscode','kiro.kiroAgent'])test(id+' adapts without a status item, supports rollback after reload and retries on next version',async t=>{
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
  assert.deepEqual(f.notices[0].actions,['重新加载']);
  assert.doesNotMatch(f.notices[0].message,/状态栏|回退/);
  assert.ok(!f.canRollback());
  assert.deepEqual(f.warnings,[]);
  await f.start();
  assert.deepEqual(f.files(),patched);
  assert.equal(f.notices.length,1);
  assert.equal(f.shown.size,0);
  assert.ok(!f.canRollback());
  await f.commands.rollbackKiro();
  assert.deepEqual(f.files(),patched);
  assert.deepEqual(f.warnings,[]);
  assert.equal(f.notices.length,1);
  await f.runtime();
  f.editor.cancel=true;
  await f.commands.rollbackKiro();
  assert.deepEqual(f.files(),patched);
  f.editor.cancel=false;
  await f.commands.rollbackKiro();
  assert.deepEqual(f.files(),original);
  assert.equal(f.status.size,0);
  f.shown.clear();
  await f.editor.rescan();
  await f.start('1.8.0');
  assert.deepEqual(f.files(),original);
  f.x.packageJSON.version='2.0.1';
  fs.appendFileSync(f.main,'\n// upgraded');
  const next=f.files();
  await f.editor.rescan();
  assert.ok(f.files().every(s=>s.includes(marker)));
  assert.equal(f.shown.size,0);
  await f.runtime();
  await f.commands.rollbackKiro();
  assert.deepEqual(f.files(),next);
  assert.deepEqual(f.errors,[]);
  assert.equal(f.status.size,0);
});

test('rollback after a recheck failure can be overridden by manual enable',async t=>{
  const f=fixture(t);
  await f.start();
  assert.equal(f.shown.size,0);
  await f.failRecheck();
  await f.commands.rollbackKiro();
  assert.deepEqual(f.files(),[host,footer]);
  assert.equal(f.warnings[0].action,'回退本版');
  assert.equal(f.status.size,0);
  assert.ok(!f.canRollback());
  f.shown.clear();
  await f.start('1.7.4');
  assert.equal(f.status.size,0);
  await f.commands.enableInline();
  assert.ok(f.files().every(s=>s.includes(marker)));
  assert.deepEqual(f.notices.at(-1).actions,['重新加载']);
  assert.doesNotMatch(f.notices.at(-1).message,/回退/);
  await f.commands.undoInline();
  f.x.packageJSON.version='2.0.2';
  await f.start('1.7.4');
  assert.deepEqual(f.files(),[host,footer]);
  assert.equal(f.errors.length,1);
  assert.equal(f.shown.size,0);
});

test('a successful retry clears the rollback item and the next load stays quiet',async t=>{
  const f=fixture(t);
  await f.start();
  const patched=f.files();
  await f.failRecheck();
  await f.commands.retryInline();
  assert.equal(f.status.size,0);
  assert.ok(!f.canRollback());
  f.shown.clear();
  await f.start('1.7.4');
  assert.equal(f.shown.size,0);
  assert.deepEqual(f.files(),patched);
  assert.equal(f.errors.length,1);
});

test('old rollback confirmation cannot affect a newer build at the same path',async t=>{
  const f=fixture(t);
  await f.start();
  await f.failRecheck();
  const confirm=f.pendingRollback();
  f.x.packageJSON.version='2.0.2';
  fs.writeFileSync(f.main,host+'\n// newer');
  fs.writeFileSync(f.ui,footer);
  await f.editor.rescan();
  const patched=f.files();
  assert.ok(patched.every(s=>s.includes(marker)));
  assert.equal(f.status.size,0);
  assert.ok(!f.canRollback());
  await confirm();
  assert.match(f.errors[1],/适配已变化/);
  assert.deepEqual(f.files(),patched);
  assert.equal(f.status.size,0);
});

test('only a current Kiro runtime error shows rollback, and recovery hides it',async t=>{
  const f=fixture(t);
  await f.start();
  const patched=f.files();
  await f.runtime(true,'-stale');
  assert.equal(f.shown.size,0);
  assert.ok(!f.canRollback());
  await f.runtime();
  assert.match(f.status.get(rollbackCommand).text,/回退 Kiro 翻译/);
  assert.ok(f.canRollback());
  const confirm=f.pendingRollback();
  await f.runtime(false);
  assert.equal(f.status.size,0);
  assert.ok(!f.canRollback());

  // A second failure on the same install has its own recovery action.
  await f.runtime();
  assert.deepEqual(f.errors,[]);
  await confirm();
  assert.ok(f.status.has(rollbackCommand));
  assert.ok(f.canRollback());
  assert.deepEqual(f.files(),patched);
  await f.commands.rollbackKiro();
  assert.deepEqual(f.files(),[host,footer]);
  assert.equal(f.status.size,0);
  assert.ok(!f.canRollback());
});

test('translator upgrade reuses the pristine backup of an already patched unknown Kiro',async t=>{
  const f=fixture(t);
  await f.start();
  await f.start('1.7.4');
  assert.equal(f.notices.length,1);
  assert.equal(f.shown.size,0);
  await f.runtime();
  f.shown.clear();
  await f.start('1.7.4');
  assert.equal(f.shown.size,0);
  assert.ok(!f.canRollback());
  await f.runtime();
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
  await f.runtime();
  assert.ok(f.canRollback());
  const file=what==='script'?f.ui:f.backup(what==='backup'?'1.orig':'manifest.json');
  fs.appendFileSync(file,'!');
  const before=f.files();
  await f.commands.rollbackKiro();
  assert.match(f.errors[0],/已变化/);
  assert.deepEqual(f.files(),before);
  assert.ok(!f.canRollback());
  f.shown.clear();
  await f.start('1.7.4');
  assert.equal(f.errors.length,2);
  assert.ok(!f.shown.has(rollbackCommand));
  assert.ok(!f.canRollback());
  assert.deepEqual(f.files(),before);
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
  assert.deepEqual([...f.shown],['kiroTranslate.retryInline']);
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
  assert.doesNotMatch(f.warnings[0].options.detail,/回退/);
  assert.equal(f.state.get(f.consent),false);
  assert.deepEqual(f.files(),[host,footer]);
  assert.deepEqual(f.notices,[]);
  assert.deepEqual(f.errors,[]);
});
