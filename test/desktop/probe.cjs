const vscode=require('vscode'), fs=require('fs'),assert=require('assert');
const log=s=>fs.appendFileSync('/tmp/report',s+'\n');
exports.run=async()=>{
 try {
 log('VS Code '+vscode.version);
 const ext=vscode.extensions.getExtension('YuanhaoLiu.kiro-chat-translator');
 await ext.activate();
 const cmd=(s,...args)=>vscode.commands.executeCommand('kiroTranslate.'+s,...args);
 const text='The microphone records audio at a sampling rate of 16 kHz. $x^2$ `foo()`';
 const result=await cmd('inline',text);
 assert.match(result.html,/麦克风.*katex.*foo/s);log('activation + offline translation + math passed');
 const cfg=vscode.workspace.getConfiguration('kiroTranslate');
 const bridge=require('./bridge.cjs');
 const button=fs.readFileSync(ext.extensionPath+'/inline/button.js','utf8');
 for(const side of ['right','left']){
  await cfg.update('buttonPosition',side,vscode.ConfigurationTarget.Global);
  const panel=vscode.window.createWebviewPanel('inlineTest','Inline '+side,vscode.ViewColumn.One,{enableScripts:true,localResourceRoots:[vscode.Uri.file('/tmp/addons/kiro/packages/kiro-ui-agent-chat/dist')]});
  const view=panel.webview;
  bridge(view,vscode);
  view.onDidReceiveMessage(ev=>{if(ev.testError)log('error '+ev.testError)});
  view.html=require('./kiro.cjs')(vscode,view,text,side);
  log('panel '+side);
  while(!fs.existsSync('/tmp/ok-'+side))await new Promise(r=>setTimeout(r,150));
  panel.dispose();
 }
 for(const id of ['kiro.kiro-for-vscode','anthropic.claude-code','openai.chatgpt']){
   const other=vscode.extensions.getExtension(id);
   assert.ok(other,id);
   try{await Promise.race([other.activate(),new Promise((_,reject)=>setTimeout(()=>reject(Error('timeout')),30000))]);log('activated '+id+' '+other.packageJSON.version);}
   catch(e){log(id+' failed '+e.message);throw e;}
 }
 log('finished');
 await new Promise(r=>setTimeout(r,2000));
 } catch(e){log('failure '+e.stack);throw e;}
};
