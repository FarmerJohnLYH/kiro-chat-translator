'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const esbuild = require('esbuild');

process.chdir(path.join(__dirname, '..'));
if (!process.env.KT_UI_ONLY) {
  require('./single.cjs');
  require('./m2m.cjs');
}
const out = 'dist/media';
fs.mkdirSync(out + '/fonts', {recursive:true});
for (const name of ['reader.js', 'reader.css']) fs.copyFileSync('media/' + name, out + '/' + name);
const katex = 'node_modules/katex/dist';
for (const font of fs.readdirSync(katex + '/fonts')) {
  if (font.endsWith('.woff2')) fs.copyFileSync(katex + '/fonts/' + font, out + '/fonts/' + font);
}
fs.writeFileSync(out + '/katex.min.css', fs.readFileSync(katex + '/katex.min.css', 'utf8')
  .replace(/,url\(fonts\/[^)]+\.(?:ttf|woff)\) format\("[^"]+"\)/g,''));
const info = esbuild.buildSync({
  entryPoints:['src/extension.js'], outfile:'dist/extension.js',
  platform:'node', format:'cjs', target:'node18', bundle:true,
  minify:true, legalComments:'eof', external:['vscode'], metafile:true
});
const notices = [];
const dirs = new Set(Object.keys(info.metafile.inputs)
  .filter(s => s.startsWith('node_modules/'))
  .map(s => s.split('/').slice(0,2).join('/')));
for (const dir of dirs) {
  const {name,version} = JSON.parse(fs.readFileSync(dir + '/package.json'));
  const license = fs.readdirSync(dir).find(s => /^licen[sc]e/i.test(s));
  if (!license) throw Error('Check license for ' + name);
  notices.push(name + ' ' + version + '\n' + fs.readFileSync(dir + '/' + license,'utf8'));
}
fs.writeFileSync('dist/NOTICE.txt', notices.join('\n\n'));
console.log('Bundled', [...dirs].map(s => s.slice(13)).join(', '));

// The installation metadata includes the upstream Qwen3 prompt template.
// Ship its attribution and license even though the GGUF is optional.
for (const document of ['ATTRIBUTION.txt','LICENSE.txt']) {
  fs.appendFileSync('dist/NOTICE.txt','\n\n'+fs.readFileSync('scripts/qwen/'+document,'utf8'));
}
