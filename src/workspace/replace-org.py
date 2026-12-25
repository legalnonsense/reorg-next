"""Linux-only, fixed-purpose atomic exchange for the local Org provider.

stdin comes only from the coordinator, with launcher-pinned paths, expected
byte digests and staged, Emacs-validated contents. No document code runs here.
"""
import base64
import ctypes
import fcntl
import hashlib
import json
import os
import stat
import sys
import uuid

exchange = ctypes.CDLL(None, use_errno=True).renameat2
exchange.argtypes = (ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint)
exchange.restype = ctypes.c_int
RENAME_EXCHANGE = 2


class Conflict(Exception):
    pass


def require(condition):
    if not condition:
        raise Conflict()


def digest(fd):
    os.lseek(fd, 0, os.SEEK_SET)
    result = hashlib.sha256()
    remaining = 16 << 20
    while data := os.read(fd, 65536):
        remaining -= len(data)
        require(remaining >= 0)
        result.update(data)
    return result.hexdigest()


class Change:
    def __init__(self, directory, info):
        self.directory = directory
        self.path = info["path"]
        self.name = os.fsencode(os.path.basename(self.path))
        self.temp = os.fsencode(".reorg-" + uuid.uuid4().hex)
        self.original = os.open(self.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
        self.expected = info["expected"]
        self.created = self.swapped = self.keep = False
        self.content = base64.b64decode(info["after"], validate=True)
        self.next_hash = hashlib.sha256(self.content).hexdigest()

    def check(self, name, fd, value):
        require(os.path.realpath(self.path) == self.path)
        require(os.path.samestat(os.stat(self.path, follow_symlinks=False),
                                 os.stat(self.name, dir_fd=self.directory, follow_symlinks=False)))
        try:
            os.stat(b".#" + self.name, dir_fd=self.directory, follow_symlinks=False)
        except FileNotFoundError:
            pass
        else:
            raise Conflict()
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and before.st_uid == os.getuid())
        require(before.st_mode & stat.S_IWUSR and not before.st_mode & 0o7000)
        require(digest(fd) == value)
        current = os.stat(name, dir_fd=self.directory, follow_symlinks=False)
        require(os.path.samestat(current, before) and current.st_ctime_ns == before.st_ctime_ns)

    def prepare(self):
        fcntl.flock(self.original, fcntl.LOCK_EX | fcntl.LOCK_NB)
        self.check(self.name, self.original, self.expected)
        st = os.fstat(self.original)
        self.new = os.open(self.temp, os.O_CREAT | os.O_EXCL | os.O_RDWR | os.O_NOFOLLOW,
                           0o600, dir_fd=self.directory)
        self.created = True
        fcntl.flock(self.new, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with os.fdopen(self.new, "wb", closefd=False) as out:
            out.write(self.content)
        if os.fstat(self.new).st_gid != st.st_gid:
            os.fchown(self.new, -1, st.st_gid)
        os.fchmod(self.new, stat.S_IMODE(st.st_mode))
        attrs = {k: os.getxattr(self.original, k) for k in os.listxattr(self.original)}
        for key in set(os.listxattr(self.new)) - set(attrs):
            os.removexattr(self.new, key)
        for key, value in attrs.items():
            if key not in os.listxattr(self.new) or os.getxattr(self.new, key) != value:
                os.setxattr(self.new, key, value)
        require(os.fstat(self.new).st_mode == st.st_mode)
        os.fsync(self.new)
        os.fsync(self.directory)
        self.ctime = st.st_ctime_ns

    def swap(self):
        if exchange(self.directory, self.temp, self.directory, self.name, RENAME_EXCHANGE):
            raise OSError(ctypes.get_errno(), "exchange")
        self.swapped = not self.swapped

    def apply(self):
        self.check(self.temp, self.new, self.next_hash)
        self.check(self.name, self.original, self.expected)
        require(self.ctime == os.fstat(self.original).st_ctime_ns)
        self.swap()
        # Catch a non-cooperating replacement racing the last check. The
        # displaced file still has a name and can be put back intact.
        self.check(self.temp, self.original, self.expected)
        self.check(self.name, self.new, self.next_hash)
        os.fsync(self.directory)

    def rollback(self):
        if self.swapped:
            self.keep = True
            self.check(self.name, self.new, self.next_hash)
            self.swap()
            os.fsync(self.directory)
            self.keep = False

    def cleanup(self):
        if not self.created or self.keep:
            return
        fd = self.original if self.swapped else self.new
        # A writer holding the old inode may still have changed its bytes.
        # Never unlink a changed displaced file or an unexpected name.
        if self.swapped:
            self.check(self.temp, fd, self.expected)
        require(os.path.samestat(os.fstat(fd), os.stat(self.temp, dir_fd=self.directory, follow_symlinks=False)))
        os.unlink(self.temp, dir_fd=self.directory)
        os.fsync(self.directory)


def run():
    changes = []
    directories = {}
    status = "failed"
    try:
        for info in json.loads(sys.stdin.buffer.readline()):
            parent = os.path.dirname(info["path"])
            if parent not in directories:
                fd = os.open(parent, os.O_DIRECTORY | os.O_NOFOLLOW)
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                directories[parent] = fd
            changes.append(Change(directories[parent], info))
        for change in changes:
            change.prepare()
        for change in changes:
            change.apply()
        for change in changes:
            change.check(change.name, change.new, change.next_hash)
            change.check(change.temp, change.original, change.expected)
        status = "saved"
    except Exception as error:
        status = "conflict" if isinstance(error, (Conflict, BlockingIOError)) else "failed"
        for change in reversed(changes):
            try:
                change.rollback()
            except Exception:
                status = "review"
                # Retain the receiving copy and all recovery paths if removal
                # cannot be undone. Do not roll the receiving file back.
                for item in changes:
                    item.keep = True
                break
    finally:
        for change in changes:
            try:
                change.cleanup()
            except Exception:
                status = "review"
    return status


if __name__ == "__main__":
    print(run())
