"""Build a universal Mac app without extracting symlinks onto a Windows volume.

First run node tools/stage.cjs. This script uses only Python's standard library.
Keep each upstream Mach-O slice (including its linker signature, if present)
unchanged. This does not provide a Developer ID signature or notarization.
"""
from copy import copy
from hashlib import file_digest, sha256
from pathlib import Path
from struct import pack, unpack_from
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo
import json
import plistlib
import stat

CACHE = Path(".cache")
APP = CACHE / "app"
TARGET = Path("dist/Finch-Mac-Universal.zip")
CONTENTS = "Finch.app/Contents/"
RESOURCES = CONTENTS + "Resources/"
SNAPSHOT = ("Electron.app/Contents/Frameworks/Electron Framework.framework/"
            "Versions/A/Resources/v8_context_snapshot.{}.bin")
ARCHES = (("x64", 0x01000007, "x86_64"), ("arm64", 0x0100000C, "arm64"))
ALIGN = 14  # both slices start at 16 KiB boundaries
FAT_MAGIC = 0xCAFEBABE


def require(condition, message):
    if not condition:
        raise ValueError(message)


def runtime(arch, version):
    archive = CACHE / f"electron-v{version}-darwin-{arch}.zip"
    with archive.open("rb") as f:
        digest = file_digest(f, "sha256").hexdigest()
    checksums = (CACHE / "SHASUMS256.txt").read_text().splitlines()
    require(any(line.split() == [digest, archive.name] or
                line.split() == [digest, "*" + archive.name] for line in checksums),
            f"Bad or missing runtime checksum for {archive}")
    return ZipFile(archive)


def renamed(name):
    if name in ("LICENSE", "LICENSES.chromium.html", "version"):
        return RESOURCES + name
    if name == "Electron.app/Contents/MacOS/Electron":
        return CONTENTS + "MacOS/Finch"
    require(name.startswith("Electron.app/"), "Unexpected runtime path " + name)
    return name.replace("Electron.app/", "Finch.app/", 1)


def metadata(source, name):
    info = copy(source)
    info.filename = name
    info.compress_type = ZIP_DEFLATED
    return info


def regular(name):
    info = ZipInfo(name)
    info.create_system = 3
    info.external_attr = 0o100644 << 16
    info.compress_type = ZIP_DEFLATED
    return info


def digest_slice(reader, size, writer=None):
    digest = sha256()
    while size:
        block = reader.read(min(size, 1024 * 1024))
        require(block, "Truncated Mach-O file")
        if writer is not None:
            writer.write(block)
        digest.update(block)
        size -= len(block)
    return digest.digest()


def write_universal(dest, sources, original, output):
    """Stream a big-endian fat_arch table and aligned, unmodified slices."""
    table = []
    offset = 8 + 20 * len(sources)
    for src, (_, cpu, _) in zip(sources, ARCHES):
        with src.open(original) as f:
            magic, cputype, subtype = unpack_from("<III", f.read(12))
        require((magic, cputype) == (0xFEEDFACF, cpu), "Unexpected binary " + original)
        size = src.getinfo(original).file_size
        offset = (offset + (1 << ALIGN) - 1) & -(1 << ALIGN)
        table.append((cpu, subtype, offset, size, ALIGN))
        offset += size
    header = pack(">II", FAT_MAGIC, len(table))
    header += b"".join(pack(">IIIII", *entry) for entry in table)
    checks = []
    with dest.open(output, "w") as writer:
        writer.write(header)
        pos = len(header)
        for src, (_, _, offset, size, _) in zip(sources, table):
            writer.write(bytes(offset - pos))
            with src.open(original) as reader:
                checks.append(digest_slice(reader, size, writer))
            pos = offset + size
    return checks


def verify_fat(z, name, expected):
    info = z.getinfo(name)
    require(info.external_attr >> 16 & 0o111, "Missing executable permission " + name)
    with z.open(info) as f:
        require(unpack_from(">II", f.read(8)) == (FAT_MAGIC, 2), "Missing fat header")
        table = [unpack_from(">IIIII", f.read(20)) for _ in range(2)]
        for (cpu, subtype, start, size, alignment), arch, digest in zip(table, ARCHES, expected):
            require(cpu == arch[1] and alignment == ALIGN and start % (1 << ALIGN) == 0
                    and start >= f.tell(), "Bad slice alignment or CPU " + name)
            f.read(start - f.tell())
            require(digest_slice(f, size) == digest, "Changed CPU slice " + name)
        require(f.tell() == info.file_size, "Invalid fat file extent " + name)


def build(sources, version, files, target):
    intel, arm = sources
    snapshots = {SNAPSHOT.format(a[2]) for a in ARCHES}
    require(set(intel.namelist()) ^ set(arm.namelist()) == snapshots,
            "Unexpected differences in platform-specific resources")
    images = {}
    symlinks = {}
    with ZipFile(target, "w", ZIP_DEFLATED, compresslevel=5) as dest:
        for entry in intel.infolist():
            original = entry.filename
            name = renamed(original)
            if original in snapshots or name in (RESOURCES + "default_app.asar",
                                                   RESOURCES + "electron.icns"):
                continue
            other = arm.getinfo(original)
            info = metadata(entry, name)
            if (entry.CRC, entry.file_size) != (other.CRC, other.file_size):
                images[name] = write_universal(dest, sources, original, info)
                continue
            data = intel.read(entry)
            require(data == arm.read(other), "Unexpected mismatch " + original)
            if name == CONTENTS + "Info.plist":
                details = plistlib.loads(data)
                details.update(CFBundleName="Finch", CFBundleDisplayName="Finch",
                               CFBundleIdentifier="app.finch.finance", CFBundleExecutable="Finch",
                               CFBundleShortVersionString=version, CFBundleVersion=version,
                               CFBundleIconFile="Finch.icns",
                               LSApplicationCategoryType="public.app-category.finance")
                data = plistlib.dumps(details)
            if stat.S_ISLNK(entry.external_attr >> 16):
                symlinks[name] = data
            dest.writestr(info, data)
        for src, (_, _, arch) in zip(sources, ARCHES):
            snapshot = SNAPSHOT.format(arch)
            files[renamed(snapshot)] = src.read(snapshot)
        for name, data in files.items():
            dest.writestr(regular(name), data)
    require(len(images) == 14 and symlinks, "Unexpected binary or symlink count")
    with ZipFile(target) as z:
        require(len(set(z.namelist())) == len(z.namelist()), "Duplicate archive path")
        for item in z.infolist():
            name = item.filename
            require(name.startswith("Finch.app/"), "Bad output path " + name)
            if name in images:
                verify_fat(z, name, images[name])
                continue
            data = z.read(item)  # also verifies the ZIP CRC for each non-binary file
            if name in symlinks:
                require(stat.S_ISLNK(item.external_attr >> 16) and data == symlinks[name],
                        "Changed framework symlink " + name)
        for name, data in files.items():
            require(z.read(name) == data, "Changed resource " + name)
        details = plistlib.loads(z.read(CONTENTS + "Info.plist"))
        require(details["CFBundleVersion"] == version and
                CONTENTS + "MacOS/" + details["CFBundleExecutable"] in images and
                RESOURCES + details["CFBundleIconFile"] in files, "Bad app metadata")
        print(f"Verified Finch {version} for macOS {details['LSMinimumSystemVersion']}+, "
              f"{len(images)} universal binaries, {len(symlinks)} symlinks, "
              "both V8 snapshots and all staged resources.")


def main():
    from subprocess import run
    run(["node", "tools/stage.cjs"], check=True)
    files = {RESOURCES + "app/" + p.relative_to(APP).as_posix(): p.read_bytes()
             for p in APP.rglob("*") if p.is_file()}
    files[RESOURCES + "Finch.icns"] = Path("Finch.icns").read_bytes()
    package = json.loads(files[RESOURCES + "app/package.json"])
    electron = package["devDependencies"]["electron"]
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    temporary = TARGET.with_suffix(".partial")
    with runtime("x64", electron) as intel, runtime("arm64", electron) as arm:
        build((intel, arm), package["version"], files, temporary)
    temporary.replace(TARGET)
    print(TARGET, TARGET.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
