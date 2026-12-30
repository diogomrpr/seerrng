"""Supervise one short-lived sign-in, using only the Linux and Python standard APIs."""

import ctypes as ct
import os
from pathlib import Path
import re
import resource
import shutil
import signal
import stat
import struct
import subprocess
import sys
import time

# Linux UAPI, x86_64 and aarch64. Require Landlock ABI 6 for signal restrictions.
CREATE_RULESET, ADD_RULE, RESTRICT_SELF = 444, 445, 446
PATH_BENEATH, NET_PORT = 1, 2
TCP_BIND, TCP_CONNECT = 1, 2
SCOPE_SIGNAL = 2
EXECUTE, WRITE_FILE, READ_FILE, READ_DIR = 1, 2, 4, 8
ALL_FS = (1 << 16) - 1
# Regular files, directories, sockets, links, removal, rename and truncate.
PROFILE_FS = READ_FILE | READ_DIR | WRITE_FILE | sum(
    1 << bit for bit in (4, 5, 7, 8, 9, 12, 13, 14)
)
PROXY_PORT = 18888
PR_SET_PDEATHSIG, PR_SET_CHILD_SUBREAPER = 1, 36
LIBC = ct.CDLL(None, use_errno=True)
STOP = False


class Ruleset(ct.Structure):
    _fields_ = [('fs', ct.c_uint64), ('net', ct.c_uint64), ('scope', ct.c_uint64)]


class PathRule(ct.Structure):
    _pack_ = 1
    _fields_ = [('access', ct.c_uint64), ('parent', ct.c_int32)]


class PortRule(ct.Structure):
    _fields_ = [('access', ct.c_uint64), ('port', ct.c_uint64)]


def require(condition):
    if not condition:
        raise RuntimeError('Sign-in isolation unavailable')


def syscall(number, *args):
    result = LIBC.syscall(number, *args)
    require(result >= 0)
    return result


def confine(role, private, authority):
    # This runs after fork, before exec. The single-threaded supervisor stays
    # outside each child's domain so it can always end the whole sign-in.
    policy = Ruleset(ALL_FS, TCP_BIND | TCP_CONNECT, SCOPE_SIGNAL)
    fd = syscall(CREATE_RULESET, ct.byref(policy), ct.sizeof(policy), 0)

    def allow(path, access):
        target = os.open(path, os.O_PATH | os.O_CLOEXEC)
        try:
            if not stat.S_ISDIR(os.fstat(target).st_mode):
                access &= READ_FILE | WRITE_FILE | EXECUTE
            syscall(ADD_RULE, fd, PATH_BENEATH, ct.byref(PathRule(access, target)), 0)
        finally:
            os.close(target)

    read = READ_FILE | READ_DIR
    allow('/usr/lib', read | EXECUTE)
    allow('/usr/share', read)
    allow('/dev/null', READ_FILE | WRITE_FILE)
    for path in ('/etc/ld.so.cache', '/etc/hosts', '/etc/passwd', '/etc/group',
                 '/dev/urandom', '/dev/random', '/sys/devices/system/cpu'):
        if os.path.exists(path):
            allow(path, read)
    if role == 'relay':
        allow('/usr/bin/socat', READ_FILE | EXECUTE)
    else:
        allow(private, PROFILE_FS)
        allow(authority, READ_FILE)
        allow('/etc/fonts', read)
        if role == 'display':
            # XKB must be able to compile its keymap without falling back to
            # a predictable file in shared /tmp.
            require(os.access('/var/lib/xkb', os.W_OK))
            allow('/var/lib/xkb', PROFILE_FS)
            allow('/usr/bin/Xtigervnc', READ_FILE | EXECUTE)
            allow('/usr/bin/xkbcomp', READ_FILE | EXECUTE)
            allow('/usr/bin/dash', READ_FILE | EXECUTE)
        else:
            allow('/etc/ssl/certs', read)
            if os.path.isdir('/etc/chromium/policies'):
                allow('/etc/chromium/policies', read)
            # Chromium creates child user namespaces. Their uid/gid maps and
            # per-process fd directories have dynamic PIDs. Keep Docker's proc
            # masks and Landlock's cross-domain ptrace restrictions in force.
            allow('/proc', read | WRITE_FILE)
    if role != 'display':
        access = TCP_BIND if role == 'relay' else TCP_CONNECT
        syscall(ADD_RULE, fd, NET_PORT, ct.byref(PortRule(access, PROXY_PORT)), 0)
    syscall(RESTRICT_SELF, fd, 0)
    os.close(fd)


def stop(*_):
    global STOP
    STOP = True


def terminate(children):
    # Each child has its own process group, including any relay workers.
    for sig in (signal.SIGTERM, signal.SIGKILL):
        for child in reversed(children):
            try:
                os.killpg(child.pid, sig)
            except ProcessLookupError:
                pass
        deadline = time.monotonic() + 1
        while time.monotonic() < deadline:
            try:
                if os.waitpid(-1, os.WNOHANG)[0] == 0:
                    time.sleep(0.025)
            except ChildProcessError:
                return


def main():
    require(sys.platform == 'linux' and os.uname().machine in ('aarch64', 'x86_64'))
    require(os.getuid() != 0 and os.environ.get('STREAMING_MODE') == 'interactive')
    status = Path('/proc/self/status').read_text().splitlines()
    require(all(int(line.split()[1], 16) == 0 for line in status if line.startswith('Cap')))
    require(any(line.split()[1] == '1' for line in status if line.startswith('NoNewPrivs:')))
    require(syscall(CREATE_RULESET, 0, 0, 1) >= 6)
    require(os.readlink('/proc/self/ns/net') != os.environ['STREAMING_PARENT_NET'])
    args = sys.argv[1:]
    require('--remote-debugging-pipe' in args)
    require(not any(arg.startswith((
        '--headless', '--no-sandbox', '--disable-sandbox', '--disable-namespace-sandbox',
        '--disable-seccomp-filter-sandbox', '--disable-setuid-sandbox',
        '--ignore-certificate-errors', '--remote-debugging-port', '--proxy-',
    )) for arg in args))
    for pipe in (3, 4):
        os.fstat(pipe)

    bridge = Path(os.environ['HOME'])
    require(re.fullmatch(r'/tmp/seerr-viewer-[a-zA-Z0-9_-]+', str(bridge)))
    info = bridge.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid())
    require(stat.S_IMODE(info.st_mode) == 0o700)
    require(stat.S_ISSOCK((bridge / 'egress.sock').lstat().st_mode))
    os.umask(0o077)
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(sig, stop)
    owner = os.getppid()
    require(LIBC.prctl(PR_SET_PDEATHSIG, signal.SIGTERM, 0, 0, 0) == 0)
    require(owner == os.getppid())
    require(LIBC.prctl(PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0) == 0)
    supervisor = os.getpid()
    children = []
    private = bridge / 'session'
    private.mkdir()
    published = False
    viewer = private / 'viewer'
    display = private / 'display'
    authority = private / 'Xauthority'
    exported = bridge / 'display.sock'

    def launch(role, directory, argv):
        require(not STOP)

        def prepare():
            if (LIBC.prctl(PR_SET_PDEATHSIG, signal.SIGKILL, 0, 0, 0) != 0
                    or os.getppid() != supervisor):
                os._exit(1)
            confine(role, directory, authority)

        child = subprocess.Popen(
            argv, cwd=directory, env={
                'PATH': '/usr/bin:/bin', 'HOME': str(directory), 'LANG': 'C.UTF-8',
                'DISPLAY': ':99', 'XAUTHORITY': str(authority),
                'TMPDIR': str(directory), 'XDG_RUNTIME_DIR': str(directory),
            },
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            pass_fds=(3, 4) if role == 'browser' else (),
            start_new_session=True, preexec_fn=prepare,
        )
        children.append(child)
        return child

    try:
        display.mkdir()
        viewer.mkdir()
        # Xauthority FamilyLocal. Never put the cookie in arguments or logs.
        fields = (os.uname().nodename.encode(), b'99', b'MIT-MAGIC-COOKIE-1', os.urandom(16))
        authority.write_bytes(struct.pack('!H', 256) + b''.join(
            struct.pack('!H', len(field)) + field for field in fields
        ))
        launch('relay', private, [
            '/usr/bin/socat', '-T60',
            f'TCP4-LISTEN:{PROXY_PORT},bind=127.0.0.1,reuseaddr,fork,max-children=80',
            f'UNIX-CONNECT:{bridge}/egress.sock',
        ])
        sock = display / 'rfb'
        # X11 uses only the abstract socket in the private network namespace.
        launch('display', display, [
            '/usr/bin/Xtigervnc', ':99', '-nolisten', 'tcp', '-nolisten', 'unix',
            '-displayfd', '2', '-auth', str(authority), '-rfbport', '-1', '-rfbunixpath',
            str(sock), '-rfbunixmode', '0600', '-SecurityTypes', 'None', '-geometry',
            '1024x768', '-depth', '24', '-AcceptCutText=0', '-SendCutText=0',
            '-AcceptSetDesktopSize=0', '-NeverShared=1', '-DisconnectClients=0',
            '-MaxConnectionTime', '600', '-MaxDisconnectionTime', '90', '-desktop', 'SeerrNG',
        ])
        deadline = time.monotonic() + 5
        while not sock.is_socket():
            require(not STOP and time.monotonic() < deadline)
            require(all(child.poll() is None for child in children))
            time.sleep(0.025)
        require(stat.S_IMODE(sock.stat().st_mode) == 0o600)
        require(not os.path.lexists(exported))
        os.rename(sock, exported)
        published = True
        # Playwright creates its own profile in /tmp. Use a fresh private one
        # inside the allowed tree and keep the original CDP pipes.
        flags = [arg for arg in args if not arg.startswith('--user-data-dir=')]
        browser = launch('browser', viewer, [
            '/usr/lib/chromium/chromium', *flags, f'--user-data-dir={viewer}/profile',
            f'--proxy-server=http://127.0.0.1:{PROXY_PORT}', '--proxy-bypass-list=<-loopback>',
            '--disable-quic', '--disable-extensions', '--disable-background-networking',
            '--disable-sync', '--window-position=0,0', '--window-size=1024,768',
        ])
        os.close(3)
        os.close(4)
        deadline = time.monotonic() + 660
        while not STOP and time.monotonic() < deadline:
            if os.getppid() != owner or not (bridge / 'egress.sock').is_socket():
                break
            if any(child.poll() is not None for child in children):
                break
            time.sleep(0.1)
        return 0 if STOP or browser.poll() == 0 else 1
    finally:
        terminate(children)
        try:
            if published:
                exported.unlink(missing_ok=True)
        finally:
            shutil.rmtree(private, ignore_errors=True)


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception:
        # Never pass browser diagnostics, endpoints or provider data to Node.
        sys.exit(1)
