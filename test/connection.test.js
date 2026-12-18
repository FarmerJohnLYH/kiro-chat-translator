'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {sessionOptions, chooseSessionRoot, connection} = require('../src/connection');
const {listReplies} = require('../src/sessions');
const root = '/home/研发/.kiro/sessions';
const bucket = root + '/c38f1b6dfacbc130';
const active = 'sess_test';

function fixture(overrides={}) {
  const project = { scheme:'vscode-remote', authority:'kiro-ssh+vm', path:'/srv/ssh', fsPath:'\\srv\\ssh',
    with(change) { return { ...this, ...change }; } };
  const dir = bucket + '/' + active;
  const meta = JSON.stringify({ id:active, workspacePaths:['/srv/ssh'], title:'Remote' });
  const log = JSON.stringify({id:'r1',timestamp:1000,payload:{type:'assistant',operationType:'Say',content:'Formula $x=1$'}});
  const data = new Map([[root,null],[bucket,null],[dir,null],[dir+'/session.json',meta],[dir+'/messages.jsonl',log]]);
  const reads = [];
  const vfs = {
    async stat(uri) {
      assert.equal(uri.authority,project.authority);
      assert.equal(uri.scheme,project.scheme);
      assert.equal(uri.path.includes('\\'),false);
      if (!data.has(uri.path)) throw Object.assign(Error('missing'),{code:'FileNotFound'});
      const entry = data.get(uri.path);
      return {type:entry === null ? 2 : 1, size:entry ? Buffer.byteLength(entry) : 0,mtime:800};
    },
    async readDirectory() { return [[active,2],['..',2],['sess_escape',66]]; },
    async readFile(uri) {
      reads.push(uri.path);
      return Buffer.from(data.get(uri.path));
    },
    ...overrides
  };
  const remembered = new Map();
  const vscode = {
    workspace:{workspaceFolders:[{uri:project}],fs:vfs},
    env:{remoteName:'kiro-ssh'},ExtensionKind:{UI:1,Workspace:2},
    window:{async showInputBox(options){
      assert.ok(options.validateInput('~/invalid'));
      assert.ok(options.validateInput('/home/../foo'));
      assert.equal(options.validateInput(root),undefined);
      return root;
    }}
  };
  const ctx = {extension:{extensionKind:1},
    workspaceState:{get:key=>remembered.get(key),update:(key,value)=>remembered.set(key,value)}};
  return {ctx,vscode,data,project,reads,remembered};
}

test('Windows UI host uses remote POSIX paths and the existing SSH authority, with one remembered choice',async () => {
  const {ctx,vscode,reads,remembered}=fixture();
  const settings={sessionsRoot:'D:\\local\\.kiro\\sessions'};
  const opts=await sessionOptions(vscode,ctx,settings);
  assert.deepEqual(opts.workspaces,['/srv/ssh']);
  assert.equal(opts.sessionsRoot,root);
  assert.equal(remembered.size,1);
  vscode.window.showInputBox=async()=>{throw Error('should remember this host');};
  const again=await sessionOptions(vscode,ctx,settings);
  const {replies}=await listReplies(again);
  assert.equal(replies.length,1);
  assert.equal(replies[0].text,'Formula $x=1$');
  assert.deepEqual(reads,[bucket+'/'+active+'/session.json',bucket+'/'+active+'/messages.jsonl']);
});

test('native SSH workspace host reads its own home even without a UI-side path',async()=>{
  const {ctx,vscode,project,reads}=fixture();
  ctx.extension.extensionKind=2;
  project.fsPath=project.path;
  const result=await sessionOptions(vscode,ctx,{});
  assert.equal(result.remote,undefined);
  assert.equal(result.sessionsRoot,undefined);
  assert.deepEqual(result.workspaces,['/srv/ssh']);
  assert.deepEqual(reads,[]);
});

test('mixed authorities, unknown project, symlinks and overly large files fail closed',async()=>{
  const {ctx,vscode,data,project,reads}=fixture();
  vscode.workspace.workspaceFolders.push({uri:{...project,authority:'other'}});
  assert.throws(()=>connection(vscode,ctx), /SSH/);
  vscode.workspace.workspaceFolders.pop();
  const opts=await sessionOptions(vscode,ctx,{});
  const meta=bucket+'/'+active+'/session.json';
  data.set(meta,JSON.stringify({id:active,workspacePaths:['/other']}));
  assert.equal((await listReplies(opts)).replies.length,0);
  assert.deepEqual(reads,[meta]);
  data.set(meta,JSON.stringify({id:active,workspacePaths:['/srv/ssh']}));
  const stat=vscode.workspace.fs.stat;
  vscode.workspace.fs.stat=async uri=>uri.path.endsWith('.jsonl')?{type:65,size:1,mtime:1}:stat(uri);
  assert.equal((await listReplies(opts)).replies.length,0);
  vscode.workspace.fs.stat=async uri=>uri.path.endsWith('.jsonl')?{type:1,size:32*1024*1024,mtime:1}:stat(uri);
  await assert.rejects(listReplies(opts),/文件过大/);
  assert.ok(reads.every(x=>x===meta));
});

test('cancelled remote prompt does not read any file or cross into the local home',async()=>{
  const {ctx,vscode,reads}=fixture();
  vscode.window.showInputBox=async()=>undefined;
  assert.equal(await sessionOptions(vscode,ctx,{}),undefined);
  assert.deepEqual(reads,[]);
  vscode.window.showInputBox=async()=>'/missing';
  await assert.rejects(chooseSessionRoot(vscode,ctx,connection(vscode,ctx)), /未找到/);
});

