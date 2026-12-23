'use strict';
// Verify the injected host binds all reports to its own installation, including
// for an SSH command relay. Never accept a command or target from the webview.
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const bridge=fs.readFileSync(path.join(__dirname,'../../inline/bridge.js'),'utf8');
const attach=vm.runInThisContext('('+bridge+')');
async function run(){
  for(const key of [undefined,'kiroTranslate.checked.test']){
    const calls=[];
    let receive;
    attach({onDidReceiveMessage(fn){receive=fn;}},{commands:{
      executeCommand(...args){calls.push(args);}
    }},key);
    for(const failed of [true,1,undefined,'yes',false]){
      await receive({type:'kiroTranslate.readState',key:'other',command:'kiroTranslate.rollbackKiro',failed});
    }
    assert.deepEqual(calls,key?[true,false].map(state=>['kiroTranslate.kiroAdapterState',key,state]):[]);
  }
  console.log('Kiro read faults are scoped to the installed host. Non-Kiro bridges ignore them.');
}
run();
