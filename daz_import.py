"""Load native DUF scenes using an explicitly installed Diffeomorphic add-on.

Called only inside a temporary headless Blender process, before GLB export.
The source package and administrator-managed DAZ library are read-only inputs.
"""
import os
from pathlib import Path
import sys
from urllib.parse import unquote

import addon_utils
import bpy


def import_duf(root, source, library, addon):
    # A fresh process is used for every conversion. Do not enable arbitrary
    # add-ons from uploaded content or persist Blender preferences.
    sys.path.insert(0, str(addon.parent))
    module = addon_utils.enable("import_daz", default_set=True)
    if module is None or Path(module.__file__).resolve().parent != addon.resolve():
        raise RuntimeError("Could not enable Diffeomorphic; install a version compatible with this Blender.")
    from import_daz.settings import GS, LS

    # Local packages can contain a complete content root; the main library
    # supplies reusable assets, e.g. Genesis 9 Starter Essentials.
    ancestors = [p for p in source.parents if p.is_relative_to(root)]
    roots = list(dict.fromkeys([root, *ancestors, library]))
    GS.contentDirs = [str(p) for p in roots]
    GS.mdlDirs = []
    GS.cloudDirs = []
    GS.caseSensitivePaths = True
    GS.silentMode = True
    GS.useDump = False
    GS.materialMethod = "SELECT"
    GS.settingsDir = str(Path.cwd())

    # Older versions (including 4.3) need a case-insensitive directory index.
    # Build it in memory instead of reading/writing the user's global scan.
    if hasattr(GS, "absPaths"):
        GS.absPaths = {}
        for base in roots:
            for folder, dirs, _ in os.walk(base, followlinks=False):
                dirs[:] = [d for d in dirs if not (Path(folder) / d).is_symlink()]
                rel = Path(folder).relative_to(base).as_posix()
                key = "" if rel == "." else "/" + rel.lower()
                GS.absPaths.setdefault(key, []).append(folder)

    # DAZ allows absolute asset references. Do not let the normal path
    # resolver return paths outside the explicitly allowed inputs.
    allowed = (root, library)
    def permitted(path):
        return any(Path(path).resolve().is_relative_to(base) for base in allowed)

    missing_refs = set()
    original = GS.getAbsPath
    original_many = GS.getAbsPaths

    def check_reference(ref):
        decoded = unquote(str(ref)).replace("\\", "/")
        if ".." in decoded.split("/"):
            raise RuntimeError("Unsafe DAZ asset reference: " + str(ref))

    def get_path(ref):
        check_reference(ref)
        result = original(ref)
        if not result and str(ref).lower().split("#")[0].endswith((".dsf", ".duf")):
            missing_refs.add(str(ref))
        if result and not permitted(result):
            raise RuntimeError("External DAZ asset reference: " + str(ref))
        return result

    def get_paths(ref):
        check_reference(ref)
        results = original_many(ref)
        if any(not permitted(p) for p in results):
            raise RuntimeError("External DAZ asset directory: " + str(ref))
        return results

    GS.getAbsPath = get_path
    GS.getAbsPaths = get_paths

    # Factory startup includes a cube, light and camera. They must not be
    # mistaken for imported geometry or included in the exported figure.
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)

    sidecar = source.with_suffix(".dbz")
    dbz = sidecar.is_file() and permitted(sidecar)
    mode = "DBZFILE" if dbz else "MORPHED"
    module.set_selection([str(source)])
    operator = bpy.ops.daz.easy_import_daz
    properties = operator.get_rna_type().properties
    options = dict(fitMeshes=mode, directory=str(source.parent),
                   files=[{"name": source.name}], materialMethod="FBX_COMPATIBLE",
                   useMergeRigs=True, useMergeToes=False)
    # Retain the native skeleton instead of creating Rigify/MHX controls.
    # Only use options present in this release.
    for name in ("useMakePosable", "useJcms", "useFlexions", "useUnits",
                 "useExpressions", "useVisemes", "useFacs", "useHead", "useBody"):
        if name in properties:
            options[name] = False
    if "useApplyRestPoses" in properties:
        options["useApplyRestPoses"] = True
    result = operator(**options)
    missing = sorted(missing_refs | set(getattr(LS, "missingAssets", {})))
    error = module.get_error_message()
    if missing:
        raise RuntimeError("Missing DAZ assets; install all required content in ~/.poser/daz: "
                           + ", ".join(missing[:12]))
    if result != {"FINISHED"} or getattr(LS, "error", False):
        raise RuntimeError("Diffeomorphic import failed: " + (str(error) or str(result)))
    if not any(o.type == "MESH" and len(o.data.polygons) for o in bpy.context.scene.objects):
        raise RuntimeError("DUF did not create a mesh. Upload a character/scene, not a pose or material preset.")
    if not any(o.type == "ARMATURE" and len(o.data.bones) for o in bpy.context.scene.objects):
        raise RuntimeError("DUF did not create a skeleton. Poser requires a rigged character.")

    # The shared exporter resolves and embeds permitted image paths, but
    # Diffeomorphic can have already loaded images. Reject external ones.
    for image in bpy.data.images:
        if image.source == "FILE" and image.filepath and not permitted(bpy.path.abspath(image.filepath)):
            raise RuntimeError("External DAZ texture: " + image.filepath)
    warnings = ["DAZ import: " + ("matching DBZ sidecar" if dbz else "native DUF, no DBZ (Morphed mode). "
                "ERC morphs, joint positions and clothing fit may differ from DAZ Studio."),
                "DAZ drivers, HD morphs, simulation and corrective deformation are not reproduced by GLB."]
    if error:
        warnings.append("Diffeomorphic: " + str(error))
    return warnings
