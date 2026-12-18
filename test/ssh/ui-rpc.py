"""A fixed, read-only subset of workspace.fs for synthetic fixtures only."""
import base64, hashlib, json, pathlib, sys
P=pathlib.Path
project='/test/虚拟机项目 audio'
label='/home/测试 账号/.kiro/sessions'
bucket=hashlib.sha256(project.encode()).hexdigest()[:16]
session='sess_ssh_ui'
root=P.cwd()/'ui-fixture'
folder=root/bucket/session
folder.mkdir(parents=True)
meta=folder/'session.json'
rows=folder/'messages.jsonl'
meta.write_text(json.dumps(dict(id=session, title='测试', workspacePaths=[project])))
source='The microphone records audio at a sampling rate of 16 kHz.\n\n$$P=\\sum_i|x_i|^2$$\n\n~~~c\nint n = 42;\n~~~'
rows.write_text(json.dumps(dict(id='m1', timestamp='2026-12-18T09:00:00Z', payload=dict(type='assistant',operationType='Say',content=source))))
targets={label:root}
for f in (root/bucket,folder,meta,rows):targets[label+'/'+str(f.relative_to(root))]=f
for line in sys.stdin:
    msg=json.loads(line)
    try:
        path=targets[msg['path']]
        op=msg['op']
        if op=='stat':
            st=path.stat()
            data=dict(type=2 if path.is_dir() else 1, size=st.st_size, mtime=int(st.st_mtime*1000))
        elif op=='readDirectory':
            data=[[p.name,2 if p.is_dir() else 1] for p in path.iterdir()]
        elif op=='readFile' and path in (meta,rows):
            data=base64.b64encode(path.read_bytes()).decode('ascii')
        else:raise ValueError('unknown operation')
        response=dict(id=msg['id'],value=data)
    except Exception:
        response=dict(id=msg['id'],error='FileNotFound')
    print(json.dumps(response),flush=True)
