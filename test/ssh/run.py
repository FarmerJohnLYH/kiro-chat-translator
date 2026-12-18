#!/usr/bin/env python3
"""Loopback-only SSH offline installation smoke test, Linux. Runs as a non-root user."""
import re, sys, os, tempfile, pathlib, shutil, subprocess, socket, getpass, hashlib, time, shlex, json, zipfile
P=pathlib.Path
here=P(__file__).resolve().parent
def checked(args, **kw):return subprocess.run(args,check=True,**kw)
def q(value):return shlex.quote(str(value))

def run(vsix, test, app):
    if os.getuid()==0:raise RuntimeError('Use an unprivileged account')
    if not (vsix.is_file() and test.is_file() and (app/'kiro').is_file()):raise RuntimeError('Check VSIX, test, and Kiro paths')
    digest=hashlib.sha256(vsix.read_bytes()).hexdigest()
    with zipfile.ZipFile(vsix) as z: version=json.loads(z.read('extension/package.json'))['version']
    if not re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?',version):raise ValueError('Unsupported package version')
    os.umask(0o077)
    # Keep ephemeral authorized_keys outside repositories on shared mounts.
    with tempfile.TemporaryDirectory(dir=P.home(),prefix='.kt-real-ssh-') as work:
        root=P(work)
        remote=root/'remote'
        home=remote/'home 测试'
        tmp=remote/'tmp'
        for p in (home,tmp,root/'clienthome'):p.mkdir(parents=True)
        env=dict(HOME=str(root/'clienthome'), PATH=os.environ['PATH'], LC_ALL='C.UTF-8')
        for name in ('host','client'):
            checked(['ssh-keygen','-q','-t','ed25519','-C','temporary-local-test','-N','','-f',str(root/name)],env=env)
        with socket.socket() as sk:sk.bind(('127.0.0.1',0));port=sk.getsockname()[1]
        (root/'known_hosts').write_text('[127.0.0.1]:%d '%port+(root/'host.pub').read_text())
        (root/'authorized_keys').write_text('restrict,from="127.0.0.1" '+(root/'client.pub').read_text())
        sshd=shutil.which('sshd') or '/usr/sbin/sshd'
        home_q=q(home)
        (root/'sshd.conf').write_text(f'''Port {port}
ListenAddress 127.0.0.1
AddressFamily inet
PidFile {root}/server.pid
HostKey {root}/host
UsePAM no
UseDNS no
PubkeyAuthentication yes
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitEmptyPasswords no
AuthenticationMethods publickey
PermitRootLogin no
AuthorizedKeysFile {root}/authorized_keys
AllowUsers {getpass.getuser()}
StrictModes yes
DisableForwarding yes
PermitTTY no
PermitUserEnvironment no
PermitUserRC no
ForceCommand /bin/sh {q(root/'dispatch.sh')}
''')
        (root/'dispatch.sh').write_text(f'''set -eu
umask 077
cd {q(remote)}
case "$SSH_ORIGINAL_COMMAND" in
    upload) cat > package.vsix ;;
    test) cat > host.test.js ;;
    default-home) cat > remote.cjs ;;
    workspace-rpc) exec env -i HOME={home_q} LC_ALL=C.UTF-8 PATH={q(os.environ['PATH'])} {q(sys.executable)} {q(here/'block-inet.py')} {q(sys.executable)} {q(here/'ui-rpc.py')} ;;
    check) printf 'SSH peer %s\\n' "$SSH_CONNECTION"; sha256sum package.vsix ;;
    verify) exec env -i HOME={home_q} KT_SYNTHETIC_HOME={home_q} TMPDIR={q(tmp)} XDG_CONFIG_HOME={q(home/'.config')} XDG_CACHE_HOME={q(home/'.cache')} LC_ALL=C.UTF-8 PATH={q(os.environ['PATH'])} {q(sys.executable)} {q(here/'block-inet.py')} /bin/sh {q(root/'offline.sh')} ;;
    *) exit 9 ;;
esac
''')
        (root/'offline.sh').write_text(f'''set -eu
cd {q(remote)}
kiro_cli() {{ {q(app/'bin'/'kiro')} --user-data-dir "$HOME/profile" --extensions-dir "$HOME/.kiro-server/extensions" "$@"; }}
kiro_cli --version
kiro_cli --install-extension "$PWD/package.vsix" --force
kiro_cli --list-extensions --show-versions
export KT_EXTENSION_ROOT="$HOME/.kiro-server/extensions/yuanhaoliu.kiro-chat-translator-{version}"
test -f "$KT_EXTENSION_ROOT/dist/extension.js"
export ELECTRON_RUN_AS_NODE=1
{q(app/'kiro')} --test --test-concurrency=1 host.test.js remote.cjs
''')
        transport=['ssh','-F','/dev/null','-T','-i',str(root/'client'),'-o','GlobalKnownHostsFile=/dev/null','-o','UserKnownHostsFile='+str(root/'known_hosts'),'-o','IdentityAgent=none','-o','IdentitiesOnly=yes','-o','StrictHostKeyChecking=yes','-o','BatchMode=yes','-o','ConnectTimeout=4','-p',str(port),'127.0.0.1']
        server=subprocess.Popen([sshd,'-D','-e','-f',str(root/'sshd.conf')],env=env)
        try:
            for i in range(60):
                if (root/'server.pid').exists():break
                if server.poll()!=None:raise RuntimeError('sshd did not start')
                time.sleep(.05)
            for cmd,source in [('upload',vsix),('test',test),('default-home',here/'remote.cjs')]:
                with source.open('rb') as file:checked([*transport,cmd],stdin=file,env=env,timeout=120)
            p=checked([*transport,'check'],capture_output=True,env=env,text=True,timeout=10)
            print('Sent',vsix.name,vsix.stat().st_size,'bytes',flush=True)
            print(p.stdout,flush=True)
            if not (digest in p.stdout and 'SSH peer 127.0.0.1 ' in p.stdout):raise RuntimeError('transport verification failed')
            checked([*transport,'verify'],env=env,timeout=180)
            if version!='0.1.0' or os.environ.get('KT_FORCE_UI'):
                local=root/'clienthome'/'unpacked'
                with zipfile.ZipFile(vsix) as archive:archive.extractall(local)
                with subprocess.Popen([*transport,'workspace-rpc'],env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE) as rpc:
                    inp,out=rpc.stdout.fileno(),rpc.stdin.fileno()
                    settings=dict(env,ELECTRON_RUN_AS_NODE='1',KT_EXTENSION_ROOT=str(local/'extension'),
                                  KT_RPC_IN=str(inp),KT_RPC_OUT=str(out))
                    try:
                        checked([sys.executable,str(here/'block-inet.py'),str(app/'kiro'),str(here/'ui.cjs')],
                                env=settings,pass_fds=(inp,out),timeout=90)
                    finally:
                        rpc.stdin.close()
                        rpc.wait(timeout=10)
                    if rpc.returncode:raise RuntimeError('SSH proxy failed')
        finally:
            server.terminate()
            server.wait(timeout=5)
if __name__=='__main__':
    if len(sys.argv)!=4:raise SystemExit('Usage: python3 run.py package.vsix path/to/host.test.js /path/to/Kiro')
    run(*(P(s).resolve() for s in sys.argv[1:]))
