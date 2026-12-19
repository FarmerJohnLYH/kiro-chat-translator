"""Offline smoke tests for the actual generated Windows / Linux / macOS importer."""
import json
from hashlib import sha256
import os
from pathlib import Path
import subprocess
import tempfile
import zipfile
from build import build

WIN = os.name=='nt'
FAKE_CSHARP = r'''
using System;
using System.IO;
class Ollama {
 static int Main(string[] args) {
  var tag=Environment.GetEnvironmentVariable("TEST_TAG");
  var file=Environment.GetEnvironmentVariable("TEST_DB");
  if(Environment.GetEnvironmentVariable("OLLAMA_HOST")!="http://127.0.0.1:11434")return 2;
  if(args[0]=="list"){
   Console.WriteLine("NAME ID SIZE MODIFIED");
   if(File.Exists(file))Console.WriteLine(tag+"   000 1MB now");
  } else if(args[0]=="show"){
   Console.WriteLine("FROM C:\\model\\sha256-"+File.ReadAllText(file));
  } else if(args[0]=="create"){
   if(File.Exists(file)||args[1]!=tag||!File.Exists("Modelfile")||
      File.ReadAllText("model.gguf")!="firstsecondthird")return 3;
   File.WriteAllText(file,Environment.GetEnvironmentVariable("TEST_SHA"));
  } else return 4;
  return 0;
 }
}
'''
FAKE_SHELL = r"""#!/bin/bash
set -eu
[[ "$OLLAMA_HOST" == http://127.0.0.1:11434 ]] || exit 2
case "$1" in
 list) echo "NAME ID SIZE MODIFIED"; if [[ -f "$TEST_DB" ]]; then echo "$TEST_TAG   000 1MB now"; fi;;
 show) echo "FROM /model/sha256-$(cat "$TEST_DB")";;
 create) [[ ! -f "$TEST_DB" && "$2" == "$TEST_TAG" && -f Modelfile && "$(cat model.gguf)" == firstsecondthird ]] || exit 3; printf '%s' "$TEST_SHA" > "$TEST_DB";;
 *) exit 4;;
esac
"""
FAKE_CURL = r"""#!/bin/bash
set -eu
while [[ "$1" != '--output' ]]; do shift; done
[[ "$3" == "https://github.com/FarmerJohnLYH/kiro-chat-translator/releases/download/offline-qwen3-v1/qwen3-4b-q4_k_m.gguf.part002" ]] || exit 1
printf '%s' second > "$2"
"""

def run():
    with tempfile.TemporaryDirectory() as name:
        root=Path(name)/'offline test'
        root.mkdir()
        programs=root/'mock bin'
        programs.mkdir()
        if WIN:
            (programs/'fake.cs').write_text(FAKE_CSHARP)
            subprocess.run(['powershell.exe','-NoProfile','-NonInteractive','-Command',
                "$ErrorActionPreference='Stop'; Add-Type -TypeDefinition (Get-Content -Raw -LiteralPath fake.cs) -OutputAssembly ollama.exe -OutputType ConsoleApplication"],cwd=programs,check=True)
        else:
            for tool,script in (('ollama',FAKE_SHELL),('curl',FAKE_CURL)):
                (programs/tool).write_text(script)
                (programs/tool).chmod(0o700)
        chunks = [b'first', b'second', b'third']
        db=root/'tag'
        for scale in ('4b','8b'):
            folder=root/scale
            folder.mkdir()
            h=sha256(b''.join(chunks)).hexdigest()
            parts=[dict(name=f'qwen3-{scale}-q4_k_m.gguf.part{i:03}',sha256=sha256(c).hexdigest(),bytes=len(c)) for i,c in enumerate(chunks,1)]
            manifest=dict(release='offline-qwen3-v1',model='qwen3:'+scale,sha256=h,parts=parts)
            for p,c in zip(parts,chunks):
                (folder/p['name']).write_bytes(c)
            spec=root/'fixture.json'
            mod=root/'mf'
            license=root/'license'
            package=root/'test.zip'
            mod.write_bytes(b'FROM ./model.gguf\n')
            license.write_bytes(b'test')
            spec.write_text(json.dumps(manifest))
            build(spec,mod,license,package)
            with zipfile.ZipFile(package) as z:z.extractall(folder)
            def invoke(ok,offline='1'):
                env=dict(os.environ,PATH=str(programs)+os.pathsep+os.environ['PATH'],
                    KT_NO_PAUSE='1',KT_OFFLINE=offline,TEST_DB=str(db),TEST_SHA=h,TEST_TAG=manifest['model'])
                cmd=['cmd.exe','/d','/c','Import.cmd'] if WIN else ['bash','Import.command']
                rs=subprocess.run(cmd,cwd=folder,env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=90)
                print(rs.stdout.decode('utf-8','replace').encode('ascii','replace').decode()[:300])
                assert (rs.returncode==0)==ok,(rs.returncode,rs.stdout)
                assert not list(folder.glob('.kiro-model-*'))
            invoke(True)
            assert db.read_text()==h
            invoke(True)
            db.write_text('different')
            invoke(False)
            assert db.read_text()=='different'
            db.unlink()
            m=folder/'Modelfile'
            m.write_bytes(b'FROM malicious:remote\n')
            invoke(False)
            m.write_bytes(mod.read_bytes())
            part=folder/parts[1]['name']
            part.write_bytes(b'0')
            invoke(False)
            assert not db.exists()
            part.unlink()
            invoke(False)
            assert not db.exists()
            if not WIN and scale=='4b':
                invoke(True,'0')
                assert db.read_text()==h and not part.exists()
                db.unlink()
            part.write_bytes(chunks[1])
            spec.write_text(json.dumps(dict(manifest,sha256='0'*64)))
            build(spec,mod,license,package)
            with zipfile.ZipFile(package) as z:z.extractall(folder)
            invoke(False)
            assert not db.exists()
            parts[0]['name']='../../outside'
            spec.write_text(json.dumps(manifest))
            try:build(spec,mod,license,package)
            except ValueError:pass
            else:raise AssertionError('unsafe manifest accepted')
            print('PASS', scale, 'import, repeat, conflict, template, bad/missing parts, bad full SHA, path restrictions')

if __name__=='__main__':run()
