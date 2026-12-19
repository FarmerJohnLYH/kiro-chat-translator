"""Verify the downloaded ZIP against this checkout before exercising its full import."""
from pathlib import Path
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
import zipfile
from importer.build import build

variant = sys.argv[1]
assert variant in ('4b', '8b')
base = Path(__file__).resolve().parent
pin = json.loads((base / 'pins.json').read_text())[variant]
win = os.name == 'nt'
runtime = (
    ('ollama-windows-amd64.zip','facd06d85ff7375a14e8f32a0b32295357a8325500090b7768ab3d3b05dbda7d')
    if win else
    ('ollama-linux-amd64.tar.zst','0c19ca9dd31b1c942442ddbe2eb901a9961ee55d127e3d0828f34cb4beef2245')
)
def run(*args,**kwargs):
    subprocess.run(args, check=True, **kwargs)
with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
    root = Path(folder)
    directory = root/'Offline model'
    shutil.move('download',directory)
    helper = directory/f'qwen3-{variant}-installer.zip'
    expected = root/'reference.zip'
    manifest = directory/f'qwen3-{variant}-manifest.json'
    spec = json.loads(manifest.read_text())
    assert spec['model'] == pin['alias'] and spec['sha256'] == pin['model']['sha256']
    assert spec['release'] == 'offline-qwen3-v1'
    build(manifest,base/'Modelfile',base/'LICENSE.txt',expected)
    with zipfile.ZipFile(helper) as actual, zipfile.ZipFile(expected) as truth:
        assert actual.namelist() == truth.namelist()
        for name in truth.namelist():
            assert actual.read(name) == truth.read(name)
        actual.extractall(directory)
    print('Verified installer contents', helper.name, flush=True)
    archive = root/runtime[0]
    run('curl.exe' if win else 'curl','--retry','5','-fsSL','-o',str(archive),
        'https://github.com/ollama/ollama/releases/download/v0.40.24/'+archive.name)
    with archive.open('rb') as stream:
        assert hashlib.file_digest(stream,'sha256').hexdigest() == runtime[1]
    if win:
        with zipfile.ZipFile(archive) as z:
            for name in z.namelist():
                if not any(key in name.lower() for key in ('cuda', 'rocm', 'vulkan')):
                    z.extract(name,root)
        exe = next(root.rglob('ollama.exe'))
    else:
        run('tar','--zstd','-xf',str(archive),'--exclude=*cuda*','--exclude=*rocm*','--exclude=*vulkan*','-C',str(root))
        exe = root/'bin/ollama'
    archive.unlink()
    os.environ.update(OLLAMA_MODELS=str(root/'models'), OLLAMA_NO_CLOUD='1', OLLAMA_NUM_PARALLEL='1',
                      OLLAMA_HOST='127.0.0.1:11434', KT_NO_PAUSE='1',
                      PATH=str(exe.parent)+os.pathsep+os.environ['PATH'])
    log=(root/'service.log').open('wb')
    proc=subprocess.Popen([str(exe),'serve'],stdout=log,stderr=subprocess.STDOUT)
    try:
        for _ in range(60):
            try:
                with urllib.request.urlopen('http://127.0.0.1:11434/api/version',timeout=1) as r:
                    print('Ollama',r.read())
                break
            except OSError:
                time.sleep(1)
        else:
            raise RuntimeError('Ollama did not start')
        assert not json.load(urllib.request.urlopen('http://127.0.0.1:11434/api/tags'))['models']
        cmd=['cmd.exe','/d','/c','Import.cmd'] if win else ['bash','Import.command']
        for attempt in (1,2):
            print('Import', attempt, flush=True)
            with (root/'import.log').open('wb') as dst:
                rc=subprocess.run(cmd,cwd=directory,stdout=dst,stderr=subprocess.STDOUT).returncode
            print((root/'import.log').read_bytes()[-1200:].decode('utf8','replace'))
            assert rc == 0
        actual = subprocess.check_output([str(exe),'show','--modelfile',pin['alias']])
        assert pin['model']['sha256'].encode() in actual
        run('node',str(base/'verify-ollama.cjs'),'qwen'+variant[0],str(root/'retest.json'))
        result=json.loads((root/'retest.json').read_text())
        assert result['passed']
        for case in result['cases']:
            print(case['id'],case['translation'])
    finally:
        proc.terminate()
        proc.wait(timeout=20)
        log.close()
        if win:
            time.sleep(3)
