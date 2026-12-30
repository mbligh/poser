"""Bounded, read-only snapshots of Blender shader trees and group instances."""
import json
import math
from collections import deque

MAX_TREES = 128
MAX_DEPTH = 8
MAX_NODES = 160
MAX_LINKS = 768
MAX_SOCKETS = 48
MAX_BYTES = 2 * 1024 * 1024


def label(value):
    return str(value)[:256]


def value_of(value):
    if isinstance(value, (bool, str)):
        return label(value) if isinstance(value, str) else value
    if isinstance(value, (int, float)):
        return value if math.isfinite(value) else None
    try:
        return [v if math.isfinite(v) else None for v in value][:16]
    except (TypeError, ValueError):
        return None


def socket_record(socket, index):
    result = {"index": index, "identifier": label(socket.identifier), "name": label(socket.name),
              "type": socket.type, "linked": socket.is_linked, "enabled": socket.enabled}
    if hasattr(socket, "default_value"):
        result["default"] = value_of(socket.default_value)
    return result


class ShaderGraphs:
    """Tree IDs deduplicate shared definitions; group nodes retain instance inputs."""

    def __init__(self):
        self.ids = {}
        self.pending = deque()
        self.truncated = False
        self.omitted = 0

    def register(self, tree, depth=0):
        if tree is None:
            return None
        key = tree.as_pointer()
        if key in self.ids:
            return self.ids[key]
        if depth > MAX_DEPTH or len(self.ids) >= MAX_TREES:
            self.truncated = True
            self.omitted += 1
            return None
        ident = f"g{len(self.ids) + 1}"
        self.ids[key] = ident
        self.pending.append((ident, tree, depth))
        return ident

    def node_record(self, node, depth):
        result = {"name": label(node.name), "type": node.type, "blIdname": node.bl_idname,
                  "mute": node.mute,
                  "inputs": [socket_record(s, i) for i, s in enumerate(node.inputs[:MAX_SOCKETS])],
                  "outputs": [socket_record(s, i) for i, s in enumerate(node.outputs[:MAX_SOCKETS])]}
        if node.label:
            result["label"] = label(node.label)
        if len(node.inputs) > MAX_SOCKETS or len(node.outputs) > MAX_SOCKETS:
            result["socketsTruncated"] = True
        # Capture operations, not arbitrary RNA properties or filesystem paths.
        for prop in ("operation", "blend_type", "data_type", "factor_mode", "clamp_factor",
                     "clamp_result", "use_clamp", "distribution", "subsurface_method",
                     "target", "is_active_output", "space", "uv_map", "interpolation",
                     "projection", "extension", "attribute_name"):
            if hasattr(node, prop):
                result[prop] = value_of(getattr(node, prop))
        if node.type == "GROUP" and node.node_tree:
            result["groupName"] = label(node.node_tree.name)
            result["groupTree"] = self.register(node.node_tree, depth + 1)
        if node.type == "TEX_IMAGE" and node.image:
            image = node.image
            result["image"] = {"name": label(image.name), "colorSpace": label(image.colorspace_settings.name),
                               "alphaMode": image.alpha_mode, "source": image.source,
                               "size": list(image.size) if image.has_data else None, "packed": bool(image.packed_file)}
        if node.type == "VALTORGB":
            ramp = node.color_ramp
            result["colorRamp"] = {"interpolation": ramp.interpolation, "colorMode": ramp.color_mode,
                                   "hueInterpolation": ramp.hue_interpolation,
                                   "elements": [{"position": e.position, "color": list(e.color)}
                                                for e in ramp.elements[:32]],
                                   "truncated": len(ramp.elements) > 32}
        # Muted nodes have internal bypass links: Blender can route a different
        # socket than the visible inputs imply.
        if node.mute:
            result["internalLinks"] = [{"from": label(l.from_socket.identifier),
                                        "to": label(l.to_socket.identifier)} for l in node.internal_links[:MAX_SOCKETS]]
        return result

    def tree_record(self, ident, tree, depth):
        nodes, links = list(tree.nodes), list(tree.links)
        # Prefer the live output path in oversized trees, then include remaining
        # nodes (such as fallback Principled shaders not driving the output).
        incoming = {}
        for link in links:
            incoming.setdefault(link.to_node.name, []).append(link.from_node)
        outputs = [n for n in nodes if n.type in {"OUTPUT_MATERIAL", "GROUP_OUTPUT"}
                   and n.is_active_output]
        pending = deque(outputs)
        chosen = {}
        while pending and len(chosen) < MAX_NODES:
            node = pending.popleft()
            if node.name in chosen:
                continue
            chosen[node.name] = node
            pending.extend(incoming.get(node.name, []))
        for node in nodes:
            if len(chosen) >= MAX_NODES:
                break
            chosen.setdefault(node.name, node)
        records = [self.node_record(node, depth) for node in chosen.values()]
        # Socket identifiers and indices disambiguate repeated display names,
        # e.g. Mix Shader inputs both labelled Shader.
        indices = {n.name: ({s.as_pointer(): i for i, s in enumerate(n.inputs[:MAX_SOCKETS])},
                            {s.as_pointer(): i for i, s in enumerate(n.outputs[:MAX_SOCKETS])})
                   for n in chosen.values()}
        edges = []
        for link in links:
            a, b = link.from_node.name, link.to_node.name
            if a not in indices or b not in indices:
                continue
            out = indices[a][1].get(link.from_socket.as_pointer())
            inp = indices[b][0].get(link.to_socket.as_pointer())
            if out is None or inp is None:
                continue
            if len(edges) >= MAX_LINKS:
                break
            edges.append({"fromNode": a, "fromSocket": out, "toNode": b, "toSocket": inp,
                          "valid": link.is_valid, "muted": bool(getattr(link, "is_muted", False))})
        truncated = (len(records) != len(nodes) or len(edges) != len(links)
                     or any(n.get("socketsTruncated") or n.get("colorRamp", {}).get("truncated")
                            for n in records))
        return {"id": ident, "name": label(tree.name), "depth": depth,
                "nodeCount": len(nodes), "linkCount": len(links), "nodes": records, "links": edges,
                "truncated": truncated}

    def snapshot(self):
        trees = []
        remaining = MAX_BYTES
        while self.pending:
            ident, tree, depth = self.pending.popleft()
            try:
                record = self.tree_record(ident, tree, depth)
                size = len(json.dumps(record).encode("utf-8"))
            except Exception as error:
                # Unsupported node data must not suppress the rest of the
                # material report. Keep an explicit stub for this tree.
                record = {"id": ident, "name": label(tree.name), "depth": depth,
                          "nodeCount": len(tree.nodes), "linkCount": len(tree.links),
                          "nodes": [], "links": [], "truncated": True,
                          "error": label(error)}
                size = len(json.dumps(record).encode("utf-8"))
            if size > remaining:
                self.truncated = True
                self.omitted += 1
                continue
            remaining -= size
            self.truncated |= record["truncated"]
            trees.append(record)
        return {"trees": trees, "truncated": self.truncated, "omittedCount": self.omitted,
                "limits": {"trees": MAX_TREES, "depth": MAX_DEPTH, "nodesPerTree": MAX_NODES,
                           "linksPerTree": MAX_LINKS, "bytes": MAX_BYTES}}
