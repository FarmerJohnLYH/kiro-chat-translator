'use strict';
const fs=require('node:fs'),vm=require('node:vm'),Module=require('node:module'),path=require('node:path');
const root=process.env.KT_EXTENSION_ROOT||process.cwd();
const commands={registerCommand(id,fn){this[id]=fn;},executeCommand(id,...args){return this[id](...args);}};
const editor={commands,extensions:{all:[],getExtension(id){
  if(id==='openai.chatgpt'&&process.env.KT_WARM)return {isActive:true};
  if(id==='YuanhaoLiu.kiro-chat-translator'&&!process.env.KT_RELAY)return {activate:async()=>api};
  if(id==='YuanhaoLiu.m2m100-418m-encoder'&&process.env.KT_ENCODER_ROOT)return {extensionPath:process.env.KT_ENCODER_ROOT};
}},workspace:{isTrusted:true,getConfiguration:()=>({inspect:k=>k==='translationProfile'?{globalValue:process.env.PROFILE}:{},get:(k,d)=>d}),onDidChangeConfiguration(){}},env:{appName:'Code'},window:{state:{focused:true},registerWebviewViewProvider(){}},Uri:{joinPath:path.join}};
const load=Module._load;
Module._load=function(id,...args){return id==='vscode'?editor:load.call(this,id,...args);};
const ext=require(path.join(root,'dist/extension.js'));
const api=ext.activate({extensionPath:root,extensionUri:root,subscriptions:[],globalState:{get(){},update(){}}});
let receive;
const attach=vm.runInThisContext('('+fs.readFileSync(path.join(root,'inline/bridge.js'),'utf8')+')');
attach({onDidReceiveMessage(fn){receive=fn;},postMessage(e){console.log(JSON.stringify(e));}},editor);
require('node:readline').createInterface({input:process.stdin}).on('line',s=>receive(JSON.parse(s))).on('close',()=>ext.deactivate());
