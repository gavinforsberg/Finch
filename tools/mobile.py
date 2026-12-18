"""Package the offline web app from the same allowlist as the desktop builds."""
from pathlib import Path
from subprocess import run
from zipfile import ZIP_DEFLATED, ZipFile

run(['node', 'tools/stage.cjs'], check=True)
root = Path('.cache/app/public')
target = Path('dist/Finch-Mobile.zip')
with ZipFile(target, 'w', ZIP_DEFLATED) as archive:
    for file in sorted(root.iterdir()):
        archive.write(file, file.name)
with ZipFile(target) as archive:
    assert archive.testzip() is None and 'index.html' in archive.namelist()
    assert all(archive.read(f.name) == f.read_bytes() for f in root.iterdir())
print('Mobile web bundle', target.stat().st_size)
