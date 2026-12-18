'use strict';
// Manual build step only. The installed extension always uses local resources.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const files = require('../offline/assets.json');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

(async () => {
  for (const [file, { url, sha256, sourceSha256 }] of Object.entries(files)) {
    const target = path.join(__dirname, '..', 'offline', file);
    if (fs.existsSync(target) && sha(fs.readFileSync(target)) === sha256) {
      console.log('Verified', file);
      continue;
    }
    const res = await fetch(url, { signal: AbortSignal.timeout(180000) });
    if (!res.ok) throw Error(file + ' HTTP ' + res.status);
    let bytes = Buffer.from(await res.arrayBuffer());
    if (sha(bytes) !== (sourceSha256 || sha256)) throw Error('Source checksum failed for ' + file);
    if (file === 'bergamot.cjs') {
      bytes = Buffer.concat([bytes, Buffer.from(
        '\n// Local CommonJS adapter. The generated loader above is unmodified.\nmodule.exports = loadBergamot;\n'
      )]);
    }
    if (sha(bytes) !== sha256) throw Error('Checksum failed for ' + file);
    fs.writeFileSync(target, bytes);
    console.log('Installed', file);
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
