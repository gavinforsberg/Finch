"""Verify the distribution and produce a release manifest."""
from pathlib import Path
from zipfile import ZipFile
from hashlib import file_digest
import json

out = Path("dist")
names = ["Finch-Windows-x64-Setup.exe", "Finch-Mac-Universal.zip", "Finch-Mobile.zip"]
staged = Path(".cache/app")
windows = Path(".cache/Finch/resources/app")
assert (out / names[0]).read_bytes()[:2] == b'MZ'
with ZipFile(out / names[1]) as mac, ZipFile(out / names[2]) as web:
    assert mac.testzip() is None and web.testzip() is None
    for p in staged.rglob("*"):
        if not p.is_file():
            continue
        rel = p.relative_to(staged).as_posix()
        assert p.read_bytes() == (windows / rel).read_bytes() == mac.read("Finch.app/Contents/Resources/app/" + rel)
        if rel.startswith("public/"):
            assert p.read_bytes() == web.read(rel[7:])
        assert Path(rel).read_bytes() == p.read_bytes()
manifest = []
for name in names:
    with (out / name).open("rb") as f:
        manifest.append(file_digest(f, 'sha256').hexdigest() + "  " + name)
(out / "SHA256SUMS.txt").write_text("\n".join(manifest) + "\n", encoding="ascii", newline="\n")
print("\n".join(manifest))
