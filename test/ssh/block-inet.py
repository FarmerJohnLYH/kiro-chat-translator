import ctypes as c, errno, os, socket, sys
sec=c.CDLL("libseccomp.so.2",use_errno=True)
P=c.c_void_p
sec.seccomp_init.argtypes=[c.c_uint32]
sec.seccomp_init.restype=P
sec.seccomp_rule_add.argtypes=[P,c.c_uint32,c.c_int,c.c_uint]
sec.seccomp_load.argtypes=[P]
sec.seccomp_syscall_resolve_name.argtypes=[c.c_char_p]
sec.seccomp_release.argtypes=[P]
ctx=sec.seccomp_init(0x7fff0000)
assert ctx
for op in (b'socket',b'connect'):
    syscall=sec.seccomp_syscall_resolve_name(op)
    assert syscall>=0
    assert sec.seccomp_rule_add(ctx, 0x00050000 | errno.EPERM, syscall,0)==0
assert sec.seccomp_load(ctx)==0
sec.seccomp_release(ctx)
try:
    socket.socket(socket.AF_INET)
except PermissionError:
    print('New sockets are disabled by seccomp in this process and its children.',flush=True,file=sys.stderr)
else:
    raise RuntimeError('unexpected network availability')
os.execvp(sys.argv[1],sys.argv[1:])
