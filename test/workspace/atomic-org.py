"""Inject concurrent writers and I/O failures at the filesystem exchange."""
import base64
import hashlib
import io
import json
import os
import runpy
import sys
from pathlib import Path

writer = runpy.run_path("src/workspace/replace-org.py")
Change = writer["Change"]
folder = Path(sys.argv[1])
case = sys.argv[2]
dest, source = folder / "receiving.org", folder / "source.org"
data = []
for file, previous, after in [(dest, b"* Other\n", b"* Other\n* Family\n"),
                              (source, b"* Family\n", b"")]:
    file.write_bytes(previous)
    data.append(dict(path=str(file), expected=hashlib.sha256(previous).hexdigest(),
                     after=base64.b64encode(after).decode()))
sys.stdin = io.TextIOWrapper(io.BytesIO(json.dumps(data).encode()))
apply = Change.apply
cleanup = Change.cleanup
swap = Change.swap
other = b"* Concurrent writer\n"


def race(self):
    if self.path == str(source) and not self.swapped:
        if case == "second-failed":
            raise OSError("simulated failure")
        if case == "replace":
            tmp = folder / "external"
            tmp.write_bytes(other)
            os.replace(tmp, source)
        if case == "inline":
            source.write_bytes(other)
    swap(self)


def late(self):
    apply(self)
    if self.path == str(source) and case == "rollback-blocked":
        source.write_bytes(other)
        raise OSError("second target has changed")


def final(self):
    if self.path == str(source) and case == "late-inode":
        (folder / os.fsdecode(self.temp)).write_bytes(other)
    cleanup(self)


Change.apply = late
Change.cleanup = final
Change.swap = race
status = writer["run"]()
recovery = [p.read_bytes() for p in folder.glob(".reorg-*")]
if case in ("late-inode", "rollback-blocked"):
    assert status == "review", status
    assert dest.read_bytes() == b"* Other\n* Family\n"
    if case == "late-inode":
        assert other in recovery
    else:
        assert source.read_bytes() == other
        assert b"* Family\n" in recovery and b"* Other\n" in recovery
else:
    assert dest.read_bytes() == b"* Other\n"
    assert not recovery, recovery
    if case == "second-failed":
        assert status == "failed" and source.read_bytes() == b"* Family\n"
    else:
        assert status == "conflict" and source.read_bytes() == other
