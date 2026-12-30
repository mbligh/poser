"""Read-only Blender → GLB material comparison; no shader evaluation or baking."""
import json
import math

from shader_graph import ShaderGraphs

# Keep the extra metadata comfortably below the browser's 8 MiB report limit.
MAX_MATERIALS = 256
MAX_BYTES = 1024 * 1024
MAX_GRAPH_NODES = 64
SOCKETS = {
    "baseColor": ("Base Color",),
    "roughness": ("Roughness",),
    "metallic": ("Metallic",),
    "ior": ("IOR",),
    "specularLevel": ("Specular IOR Level", "Specular"),
    "specularTint": ("Specular Tint",),
    "normal": ("Normal",),
    "alpha": ("Alpha",),
    "subsurface": ("Subsurface Weight", "Subsurface"),
    "coat": ("Coat Weight", "Clearcoat"),
    "transmission": ("Transmission Weight", "Transmission"),
}


def number_or_vector(value):
    if isinstance(value, (int, float)):
        return value if math.isfinite(value) else None
    try:
        return [v if math.isfinite(v) else None for v in value]
    except (TypeError, ValueError):
        return None


def label(value):
    return str(value)[:256]


def socket_info(socket):
    result = {"linked": socket.is_linked}
    if hasattr(socket, "default_value"):
        result["default"] = number_or_vector(socket.default_value)
    if not socket.is_linked:
        return result
    link = socket.links[0]
    node = link.from_node
    result["from"] = {"node": label(node.name), "type": node.type, "socket": label(link.from_socket.name)}
    if node.type in {"VALUE", "RGB"} and hasattr(link.from_socket, "default_value"):
        result["constant"] = number_or_vector(link.from_socket.default_value)
    # Find image dependencies in this node tree, not the evaluated texture
    # or graph result. Group internals and procedural math are not evaluated.
    pending = [node]
    seen = set()
    images = set()
    grouped = False
    while pending and len(seen) < MAX_GRAPH_NODES:
        current = pending.pop()
        if current in seen:
            continue
        seen.add(current)
        if current.type == "TEX_IMAGE" and current.image:
            images.add(label(current.image.name))
        if current.type == "GROUP":
            grouped = True
        for inp in current.inputs:
            for edge in inp.links:
                if edge.from_node not in seen and len(pending) < MAX_GRAPH_NODES:
                    pending.append(edge.from_node)
    if images:
        result["images"] = sorted(images)[:16]
    if grouped or pending or len(seen) >= MAX_GRAPH_NODES or len(images) > 16:
        result["incompleteTrace"] = True
    return result


def inspect_source(objects):
    used = {}
    for obj in objects:
        if obj.type != "MESH" or not obj.visible_get():
            continue
        for slot in obj.material_slots:
            if slot.material:
                used.setdefault(slot.material, set()).add(label(obj.name))
    records = []
    graphs = ShaderGraphs()
    for material, meshes in sorted(used.items(), key=lambda item: item[0].name)[:MAX_MATERIALS]:
        row = {"name": label(material.name), "meshCount": len(meshes), "meshes": sorted(meshes)[:8],
               "principled": [], "notes": [],
               "renderSettings": {key: getattr(material, key) for key in
                                  ("surface_render_method", "blend_method", "alpha_threshold",
                                   "use_backface_culling", "use_transparency_overlap",
                                   "use_raytrace_refraction", "use_screen_refraction")
                                  if hasattr(material, key)}}
        if not material.use_nodes or not material.node_tree:
            row["notes"].append("No node shader; only material properties are available.")
            row["properties"] = {key: number_or_vector(getattr(material, key))
                                 for key in ("diffuse_color", "roughness", "metallic", "specular_intensity")
                                 if hasattr(material, key)}
        else:
            nodes = material.node_tree.nodes
            outputs = [node for node in nodes if node.type == "OUTPUT_MATERIAL" and node.is_active_output]
            surface_nodes = {link.from_node for node in outputs
                             for link in node.inputs["Surface"].links}
            row["surface"] = [{"node": label(node.name), "type": node.type}
                              for node in sorted(surface_nodes, key=lambda n: n.name)[:8]]
            principled = sorted((node for node in nodes if node.type == "BSDF_PRINCIPLED"),
                                key=lambda node: (node not in surface_nodes, node.name))
            for node in principled[:4]:
                shader = {"node": label(node.name), "directSurface": node in surface_nodes, "inputs": {}}
                for field, names in SOCKETS.items():
                    for name in names:
                        socket = node.inputs.get(name)
                        if socket is not None:
                            shader["inputs"][field] = {"socket": name, **socket_info(socket)}
                            break
                row["principled"].append(shader)
            if len(outputs) > 1:
                row["notes"].append("Multiple active material outputs; render-engine-specific surfaces may differ.")
            if not surface_nodes or any(node.type != "BSDF_PRINCIPLED" for node in surface_nodes):
                row["notes"].append("Surface is not directly driven by a Principled BSDF; listed nodes may not describe the final shader.")
            if len(principled) > 4:
                row["notes"].append("Additional Principled nodes omitted.")
            if any(node.type == "GROUP" for node in nodes):
                row["shaderTree"] = graphs.register(material.node_tree)
                row["notes"].append("Shader group topology and instance sockets are recorded separately; shader results are not evaluated.")
        records.append(row)
    return len(used), records, graphs.snapshot()


def texture_ref(doc, info):
    index = info["index"]
    texture = doc["textures"][index]
    # Blender normally exports core glTF textures; include extension images
    # if an alternate encoded image is present.
    sources = [texture.get("source")] + [ext.get("source") for ext in texture.get("extensions", {}).values()
                                        if isinstance(ext, dict)]
    images = []
    for source in dict.fromkeys(sources):
        if source is None:
            continue
        image = doc["images"][source]
        images.append({"index": source, "name": label(image.get("name", "")),
                       "embedded": "bufferView" in image})
    return {"index": index, "texCoord": info.get("texCoord", 0), "images": images}


def inspect_export(doc):
    materials = doc.get("materials", [])
    records = []
    for index, material in enumerate(materials[:MAX_MATERIALS]):
        pbr = material.get("pbrMetallicRoughness", {})
        extensions = material.get("extensions", {})
        spec = extensions.get("KHR_materials_specular", {})
        unlit = "KHR_materials_unlit" in extensions
        row = {"index": index, "name": label(material.get("name", "")), "unlit": unlit,
               "specularExtension": "KHR_materials_specular" in extensions,
               "baseColor": pbr.get("baseColorFactor", [1, 1, 1, 1]),
               "roughness": pbr.get("roughnessFactor", 1), "metallic": pbr.get("metallicFactor", 1),
               "ior": extensions.get("KHR_materials_ior", {}).get("ior", 1.5),
               "specularFactor": spec.get("specularFactor", 1),
               "specularFactorExplicit": "specularFactor" in spec,
               "specularColorFactor": spec.get("specularColorFactor", [1, 1, 1]),
               "specularColorFactorExplicit": "specularColorFactor" in spec,
               "alphaMode": material.get("alphaMode", "OPAQUE"),
               "alphaCutoff": material.get("alphaCutoff", .5),
               "doubleSided": material.get("doubleSided", False),
               "transmission": extensions.get("KHR_materials_transmission", {}).get("transmissionFactor", 0),
               "clearcoat": extensions.get("KHR_materials_clearcoat", {}).get("clearcoatFactor", 0),
               "clearcoatRoughness": extensions.get("KHR_materials_clearcoat", {}).get("clearcoatRoughnessFactor", 0),
               "anisotropyStrength": extensions.get("KHR_materials_anisotropy", {}).get("anisotropyStrength", 0),
               "anisotropyRotation": extensions.get("KHR_materials_anisotropy", {}).get("anisotropyRotation", 0),
               "extensions": sorted(extensions), "textures": {}}
        for container, keys in [(pbr, ("baseColorTexture", "metallicRoughnessTexture")),
                                (material, ("normalTexture", "occlusionTexture", "emissiveTexture")),
                                (spec, ("specularTexture", "specularColorTexture")),
                                (extensions.get("KHR_materials_transmission", {}), ("transmissionTexture",)),
                                (extensions.get("KHR_materials_clearcoat", {}), ("clearcoatTexture", "clearcoatRoughnessTexture", "clearcoatNormalTexture")),
                                (extensions.get("KHR_materials_anisotropy", {}), ("anisotropyTexture",))]:
            for key in keys:
                if key in container:
                    row["textures"][key] = texture_ref(doc, container[key])
        records.append(row)
    return len(materials), records


def material_report(source, doc, blender_version):
    source_count, source_rows, graphs = source
    export_count, export_rows = inspect_export(doc)
    report = {"blenderVersion": blender_version, "sourceCount": source_count, "exportCount": export_count,
              "source": [], "exported": [], "shaderGraphs": graphs}
    # Limit encoded bytes as well as item count; keep the two sides balanced.
    for key, rows in (("source", source_rows), ("exported", export_rows)):
        budget = MAX_BYTES // 2
        for row in rows:
            budget -= len(json.dumps(row).encode("utf-8"))
            if budget < 0:
                break
            report[key].append(row)
    report["truncated"] = len(report["source"]) < source_count or len(report["exported"]) < export_count
    return report
