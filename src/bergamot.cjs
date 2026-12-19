'use strict';
const path = require('node:path');
const fs = require('node:fs');
const {createHash} = require('node:crypto');

// Pinned Firefox Translations en -> zh-Hans 2.2 and Bergamot v0.6.0.
// The caller supplies a trusted extension directory, never a workspace path.
const digests = {
  'bergamot.cjs': '79a53f328300825b783edd3b54ec6bf03d128c681ee9d61d5bde2889a5969269',
  'bergamot.wasm': 'a3a89d9ad0a4ed8f27bf3e403701b23f5709816f6376438503f2fa5b0182c2dc',
  'lex.50.50.enzh.s2t.bin': '4a5e5827788060f1d718a8132b69440929387514a045796e9b77f935db68c055',
  'model.enzh.intgemm.alphas.bin': '4e5accc141373565ddc8fa1565bceaa8d0c3482a82cab8131c719ebcc6c2157c',
  'srcvocab.enzh.spm': 'bd9b65504acc6d9726dd281f7defc2adb7c2c22d0688fe2f84697de25197c8c5',
  'trgvocab.enzh.spm': 'aded6993c36e440284d11cec3f6b8aef9c0e43188a772d80be342a713adf223d'
};

async function loadBergamot(folder,beam=1) {
  if (!path.isAbsolute(folder)) throw Error('英中模型目录必须是绝对路径。');
  function read(name) {
    const data = fs.readFileSync(path.join(folder,name));
    if (createHash('sha256').update(data).digest('hex') !== digests[name])
      throw Error('离线英中模型校验失败，请重新安装模型。');
    return data;
  }
  read('bergamot.cjs');
  const load = require(path.join(folder,'bergamot.cjs'));
  const b = { wasmBinary:read('bergamot.wasm'), print(){}, printErr(){} };
  await new Promise((resolve,reject) => {
    b.onRuntimeInitialized = resolve;
    b.onAbort = () => reject(Error('英中翻译模块加载失败。'));
    load(b);
  });
  delete b.wasmBinary;
  function memory(name,alignment=64) {
    const bytes=read(name);
    const region=new b.AlignedMemory(bytes.length,alignment);
    region.getByteArrayView().set(bytes);
    return region;
  }
  const vocabs = new b.AlignedMemoryList();
  vocabs.push_back(memory('srcvocab.enzh.spm'));
  vocabs.push_back(memory('trgvocab.enzh.spm'));
  const config=[
    'beam-size: '+(beam===3?3:1),'normalize: 1.0','word-penalty: 0','max-length-break: 128',
    'mini-batch-words: 1024','workspace: 128','max-length-factor: 2.0',
    'skip-cost: true','cpu-threads: 0','quiet: true','quiet-translation: true',
    'gemm-precision: int8shiftAlphaAll','alignment: soft',''
  ].join('\n');
  const model = new b.TranslationModel('en','zh-Hans',config,
    memory('model.enzh.intgemm.alphas.bin',256),memory('lex.50.50.enzh.s2t.bin'),vocabs,null);
  const service = new b.BlockingService({cacheSize:0});
  // Synchronous by design. Call in a child process and yield between sentences.
  return function translate(text) {
    if (!text.trim()) return text;
    const input = new b.VectorString();
    const options = new b.VectorResponseOptions();
    let result, response;
    try {
      input.push_back(text);
      options.push_back({qualityScores:false,alignment:true,html:false});
      result = service.translate(model,input,options);
      response = result.get(0);
      return response.getTranslatedText().trim();
    } finally {
      response?.delete();
      result?.delete();
      options.delete();
      input.delete();
    }
  };
}
module.exports = {loadBergamot};
