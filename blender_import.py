"""Persistent Blender source packages and bounded, temporary GLB conversions."""
import json
import os
import pathlib
import re
import shutil
import stat
import struct
import subprocess
import tempfile
import threading
import uuid
import zipfile

MAX_BYTES = 4 * 1024**3
MAX_FILES = 10000
SOURCE_SUFFIXES = {".blend", ".duf"}
MAX_MANIFEST = 4 * 1024**2
def limit_mib(name, default, maximum=None):
    value = int(os.environ.get(name, str(default)))
    if value <= 0 or (maximum is not None and value > maximum):
        raise ValueError(f"Invalid {name}: expected a positive MiB limit" +
                         (f" no larger than {maximum}." if maximum else "."))
    return value * 1024**2


MAX_GLB = limit_mib("POSER_MAX_GLB_MIB", 1024, 4095)
TIMEOUT = 600
PACKAGE_ID = re.compile(r"[a-zA-Z0-9_-]{1,80}-[0-9a-f]{12}")
LOCK = threading.Lock()
WORKER = pathlib.Path(__file__).with_name("convert-blender")


def path_parts(name):
    if not isinstance(name, str) or not name or len(name) > 4096 or "\\" in name or "\x00" in name:
        raise ValueError("Invalid package path.")
    parts = name.split("/")
    if any(p in ("", ".", "..") or ":" in p or any(ord(c) < 32 for c in p) for p in parts):
        raise ValueError(f"Unsafe package path: {name!r}")
    return parts


def read_exact(stream, size):
    data = stream.read(size)
    if len(data) != size:
        raise ValueError("Incomplete upload.")
    return data


def copy_exact(stream, target, size):
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open("xb") as out:
        while size:
            chunk = read_exact(stream, min(size, 1024**2))
            out.write(chunk)
            size -= len(chunk)


def extract_zip(archive, source):
    with zipfile.ZipFile(archive) as z:
        entries = z.infolist()
        if len(entries) > MAX_FILES or sum(i.file_size for i in entries) > MAX_BYTES:
            raise ValueError("ZIP exceeds extracted size or file count limit.")
        seen = set()
        for entry in entries:
            # Reject symlinks, devices and traversal even if not extracted.
            name = entry.filename.rstrip("/") if entry.is_dir() else entry.filename
            parts = path_parts(name)
            mode = stat.S_IFMT(entry.external_attr >> 16)
            if mode not in (0, stat.S_IFREG, stat.S_IFDIR) or entry.flag_bits & 1:
                raise ValueError("ZIP contains special or encrypted files.")
            if name in seen:
                raise ValueError("ZIP contains duplicate paths.")
            seen.add(name)
            target = source.joinpath(*parts)
            if entry.is_dir():
                target.mkdir(parents=True, exist_ok=True)
            else:
                with z.open(entry) as stream:
                    copy_exact(stream, target, entry.file_size)
                    if stream.read(1):
                        raise ValueError("ZIP entry exceeds declared length.")


def packages_root(storage):
    root = storage / "imports"
    root.mkdir(mode=0o750, parents=True, exist_ok=True)
    if root.is_symlink() or not root.is_dir():
        raise ValueError("Invalid Blender imports directory.")
    return root


def model_files(source):
    return sorted(p.relative_to(source).as_posix() for p in source.rglob("*")
                  if p.is_file() and not p.is_symlink() and p.suffix.lower() in SOURCE_SUFFIXES
                  and p.resolve().is_relative_to(source.resolve()))


def package_info(package):
    source = package / "source"
    if package.is_symlink() or source.is_symlink() or not source.is_dir():
        raise ValueError("Invalid saved Blender package.")
    files = model_files(source)
    if not files:
        raise ValueError("No .blend or .duf files in the source package.")
    return {"id": package.name, "files": files}


def list_packages(storage):
    results = []
    for package in sorted(packages_root(storage).iterdir()):
        if PACKAGE_ID.fullmatch(package.name):
            try:
                results.append(package_info(package))
            except (OSError, ValueError):
                continue
    return results


def upload(storage, stream, length):
    if not 4 < length <= MAX_BYTES + MAX_MANIFEST + 4:
        raise ValueError("Upload exceeds 4 GiB or is empty.")
    manifest_size = struct.unpack(">I", read_exact(stream, 4))[0]
    if not 0 < manifest_size <= min(MAX_MANIFEST, length - 4):
        raise ValueError("Invalid upload manifest length.")
    files = json.loads(read_exact(stream, manifest_size))
    if not isinstance(files, list) or not 0 < len(files) <= MAX_FILES:
        raise ValueError("Select between 1 and 10000 source files.")
    paths, total = set(), 0
    for item in files:
        if not isinstance(item, dict):
            raise ValueError("Invalid file manifest.")
        name, size = item.get("path"), item.get("size")
        path_parts(name)
        if name in paths or type(size) is not int or size < 0:
            raise ValueError("Invalid or duplicate upload file.")
        paths.add(name)
        total += size
    if total > MAX_BYTES or total != length - manifest_size - 4:
        raise ValueError("Upload size does not match manifest or exceeds 4 GiB.")
    root = packages_root(storage)
    label = pathlib.PurePosixPath(files[0]["path"].split("/")[0]).stem
    ident = (re.sub(r"[^a-zA-Z0-9_-]+", "-", label).strip("-")[:80] or "model") + "-" + uuid.uuid4().hex[:12]
    with tempfile.TemporaryDirectory(prefix=".upload-", dir=root) as temp:
        package = pathlib.Path(temp) / ident
        source = package / "source"
        source.mkdir(parents=True)
        if len(files) == 1 and files[0]["path"].lower().endswith(".zip"):
            archive = pathlib.Path(temp) / "upload.zip"
            copy_exact(stream, archive, total)
            extract_zip(archive, source)
        else:
            for item in files:
                copy_exact(stream, source.joinpath(*path_parts(item["path"])), item["size"])
        info = package_info(package)
        package.rename(root / ident)
    return info


def conversion_source(storage, ident, name):
    if not isinstance(ident, str) or not PACKAGE_ID.fullmatch(ident):
        raise ValueError("Unknown Blender package.")
    package = packages_root(storage) / ident
    if name not in package_info(package)["files"]:
        raise ValueError("Choose a .blend or .duf file from the package.")
    root = package / "source"
    return root, root.joinpath(*path_parts(name))


def conversion_options(data):
    # Missing values preserve the previous API's full-detail behavior.
    triangles = data.get("targetTriangles", 0)
    texture = data.get("maxTextureSize", 0)
    bake = data.get("bakeMorphs", False)
    discard_normals = data.get("discardMorphNormals", False)
    translate_daz = data.get("translateDazMaterials", True)
    eye_tint = data.get("eyeTintRetention", 50)
    if type(triangles) is not int or triangles != 0 and not 100 <= triangles <= 10_000_000:
        raise ValueError("Invalid triangle target (0 or 100–10000000).")
    if type(texture) is not int or texture not in (0, 512, 1024, 2048, 4096, 8192):
        raise ValueError("Invalid texture size.")
    if type(bake) is not bool:
        raise ValueError("Invalid Bake shape keys option.")
    if type(discard_normals) is not bool:
        raise ValueError("Invalid Discard morph target normals option.")
    if type(translate_daz) is not bool:
        raise ValueError("Invalid Convert DAZ materials option.")
    if type(eye_tint) is not int or not 0 <= eye_tint <= 100:
        raise ValueError("Invalid DAZ eye tint retention (0–100).")
    return {"targetTriangles": triangles, "maxTextureSize": texture, "bakeMorphs": bake,
            "discardMorphNormals": discard_normals, "translateDazMaterials": translate_daz, "eyeTintRetention": eye_tint}


def daz_paths(storage):
    return storage / "daz", storage / "diffeomorphic" / "import_daz"


def convert(source, blend, output, report, blender, settings=None, report_only=False, storage=None):
    # Factory configuration, no embedded scripts/drivers. Only the explicit
    # DAZ importer is enabled for DUF jobs.
    command = [blender, "-b", "--factory-startup", "--disable-autoexec", "-t", "2",
               *([str(blend)] if blend.suffix.lower() == ".blend" else []),
               "--python-exit-code", "1", "--python", str(WORKER),
               "--", str(source), str(blend), str(output), str(report),
               json.dumps(conversion_options(settings or {}))]
    is_daz = blend.suffix.lower() == ".duf"
    if is_daz:
        if storage is None:
            raise ValueError("DAZ conversion requires a configured content library.")
        library, addon = daz_paths(storage)
        if not (addon / "__init__.py").is_file():
            raise ValueError("Diffeomorphic is not installed. Run ./install-daz as the Poser service user.")
        library.mkdir(mode=0o750, parents=True, exist_ok=True)
        command.extend([str(library.resolve()), str(addon.absolute())])
    log = output.with_suffix(".log")
    with log.open("wb") as out:
        proc = subprocess.run(command, cwd=output.parent, stdout=out, stderr=subprocess.STDOUT, timeout=TIMEOUT)
    if proc.returncode or not output.is_file() or not report.is_file():
        with log.open("rb") as f:
            f.seek(max(0, log.stat().st_size - 6000))
            tail = f.read().decode(errors="replace")
        print(tail, flush=True)
        raise ValueError(("DAZ conversion failed. " if is_daz else "Blender conversion failed. ") + tail[-1800:])
    length = output.stat().st_size
    if length < 12:
        raise ValueError("Blender produced an empty or incomplete GLB.")
    size_warning = (f"Converted GLB is {length / 1024**2:.1f} MiB; server limit is "
                    f"{MAX_GLB // 1024**2} MiB. Try fewer triangles or smaller textures.")
    if length > MAX_GLB and not report_only:
        raise ValueError(size_warning)
    with output.open("rb") as f:
        magic, version, size = struct.unpack("<4sII", f.read(12))
    if magic != b"glTF" or version != 2 or size != output.stat().st_size:
        raise ValueError("Blender did not produce a valid GLB.")
    metadata = json.loads(report.read_text())
    metadata["glbBytes"] = length
    if length > MAX_GLB:
        metadata["warnings"].append(size_warning)
    return metadata
