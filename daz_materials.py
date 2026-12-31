"""Approximate known Diffeomorphic surface layers with ordinary glTF PBR.

Runs on the conversion copy only, after texture recovery. Scalar texture
graphs are sampled in UV space, not arbitrary shader/light/geometry baking.
"""
import re

import bpy
import numpy as np

MAX_SIDE = 2048
MAX_READ_PIXELS = 4096 * 4096
MAX_STEPS = 256
WEIGHTS = np.array([.2126, .7152, .0722], dtype=np.float32)


class Unsupported(ValueError):
    pass


def scalar(value):
    if isinstance(value, (int, float, np.number)):
        return float(value)
    return float(np.dot(value[:3], WEIGHTS))


def constant(value):
    return np.ndim(value) == 0


def clamp(value):
    return np.clip(value, 0, 1)


def resize(a, shape):
    if constant(a) or a.shape == shape:
        return a
    # Bilinear resampling of a common default UV image domain.
    h, w = shape
    sy = np.clip((np.arange(h)+.5)*a.shape[0]/h-.5, 0, a.shape[0]-1)
    sx = np.clip((np.arange(w)+.5)*a.shape[1]/w-.5, 0, a.shape[1]-1)
    y, x = sy.astype(int), sx.astype(int)
    y1, x1 = np.minimum(y+1, a.shape[0]-1), np.minimum(x+1, a.shape[1]-1)
    fx, fy = (sx-x).astype('f'), (sy-y).astype('f')[:, None]
    return (a[y[:, None], x]*(1-fx)+a[y[:, None], x1]*fx)*(1-fy) + (a[y1[:, None], x]*(1-fx)+a[y1[:, None], x1]*fx)*fy


def align(*values):
    shapes = [v.shape for v in values if not constant(v)]
    if not shapes:
        return values
    h, w = max(s[0] for s in shapes), max(s[1] for s in shapes)
    return tuple(resize(v, (h,w)) for v in values)


def combine(a, b, f):
    a,b,f = align(a,b,f)
    return a*(1-f)+b*f


def linked(socket):
    if not socket or not socket.is_linked:
        return None
    links = [l for l in socket.links if l.is_valid and not getattr(l, "is_muted", False)]
    if len(links) != 1:
        raise Unsupported("ambiguous or invalid socket link")
    return links[0].from_socket


def input_for_identifier(sockets, identifier):
    return next((s for s in sockets if s.identifier == identifier), None)


class ScalarGraph:
    def __init__(self, limit):
        self.limit = min(limit or MAX_SIDE, MAX_SIDE)
        self.steps = 0
        self.cache = {}
        self.uv_domain = None
        self.cache_bytes = 0
        self.cubic = False

    def input(self, socket, stack=()):
        if socket is None:
            raise Unsupported("missing input")
        out = linked(socket)
        if out is not None:
            return self.output(out, stack)
        if not hasattr(socket, "default_value"):
            raise Unsupported("socket has no scalar default")
        return scalar(socket.default_value)

    def image(self, node, out, channel=None):
        image = node.image
        if not image or image.source not in {"FILE", "GENERATED"}:
            raise Unsupported("missing or unsupported image")
        # Only standard untransformed UV textures. Different UV sets or
        # texture transforms cannot safely be combined into one scalar map.
        vector = linked(node.inputs["Vector"])
        if vector and not (vector.node.type == "TEX_COORD" and vector.name == "UV"):
            raise Unsupported("non-default image coordinates")
        if node.projection != "FLAT" or node.extension != "REPEAT":
            raise Unsupported("non-default image projection/wrap")
        sampler = node.interpolation
        if sampler == "Cubic":
            # glTF has no cubic filter; approximate it with linear filtering.
            self.cubic = True
            sampler = "Linear"
        if sampler not in {"Linear", "Closest"}:
            raise Unsupported("unsupported image interpolation")
        if self.uv_domain is not None and self.uv_domain != sampler:
            raise Unsupported("mixed texture sampling")
        self.uv_domain = sampler
        w,h = image.size
        if w*h <= 0 or w*h > MAX_READ_PIXELS:
            raise Unsupported("image resolution exceeds bounded scalar sampler")
        count = len(image.pixels)
        if count != w*h*4:
            raise Unsupported("unexpected image channels")
        rgba = np.empty(count, dtype=np.float32)
        image.pixels.foreach_get(rgba)
        rgba = rgba.reshape((h,w,4))
        if out.name == "Alpha":
            data = rgba[:,:,3].copy()
        elif out.name == "Color":
            rgb = rgba[:,:,:3]
            # Blender exposes encoded byte-image pixels, but float buffers
            # are already scene-linear. Alpha is always linear.
            space = image.colorspace_settings.name
            if space == "sRGB" and not image.is_float:
                rgb = np.where(rgb <= .04045, rgb/12.92, ((rgb+.055)/1.055)**2.4)
            elif space not in {"sRGB", "Non-Color", "Linear Rec.709", "Linear", "Raw"}:
                raise Unsupported("unsupported image colour space "+space)
            data = rgb @ WEIGHTS if channel is None else rgb[:,:,channel].copy()
        else:
            raise Unsupported("unsupported image output")
        longest = max(w,h)
        return resize(data, (max(1,round(h*self.limit/longest)),max(1,round(w*self.limit/longest)))) if longest > self.limit else data

    def color_input(self, socket, channel, depth=0):
        """Evaluate one linear RGB channel without confusing it with luminance.

        Deliberately limited to the ordinary image/constant/tint mixes found on
        DAZ eye surfaces. Unknown procedural colours retain their original map.
        """
        self.steps += 1
        if depth > 12 or self.steps > MAX_STEPS:
            raise Unsupported("eye colour graph complexity limit")
        out = linked(socket)
        if out is None:
            v = socket.default_value
            return float(v if isinstance(v, (int, float)) else v[channel])
        n = out.node
        if n.mute:
            raise Unsupported("muted eye colour node")
        def get(i):
            return self.color_input(n.inputs[i], channel, depth+1)
        if n.type == "TEX_IMAGE":
            return self.image(n, out, channel)
        if n.type == "RGB":
            return float(out.default_value[channel])
        if n.type == "VALUE":
            return float(out.default_value)
        if n.type == "REROUTE":
            return get(0)
        if n.type in {"MIX", "MIX_RGB"}:
            if n.type == "MIX" and n.data_type != "RGBA":
                raise Unsupported("non-colour eye mix")
            a,b = (6,7) if n.type == "MIX" else (1,2)
            f = clamp(self.input(n.inputs[0]))
            if constant(f) and f == 0:
                return get(a)
            if n.blend_type == "MIX":
                v = get(b) if constant(f) and f == 1 else combine(get(a),get(b),f)
            elif n.blend_type == "MULTIPLY":
                av,bv,f = align(get(a),get(b),f)
                v = av*((1-f)+f*bv)
            else:
                raise Unsupported("unsupported eye colour mix "+n.blend_type)
            if getattr(n,"clamp_result",False) or getattr(n,"use_clamp",False):
                v = clamp(v)
            return v
        raise Unsupported("unsupported eye colour node "+n.type)

    def output(self, out, stack):
        key = (out.as_pointer(), tuple(n.as_pointer() for n in stack))
        if key in self.cache:
            return self.cache[key]
        self.steps += 1
        if self.steps > MAX_STEPS or len(stack) > 8:
            raise Unsupported("scalar graph complexity limit")
        n = out.node
        if n.mute:
            raise Unsupported("muted scalar node")

        def get(index):
            return self.input(n.inputs[index], stack)

        t = n.type
        if t in {"VALUE", "RGB"}:
            v = scalar(out.default_value)
        elif t == "TEX_IMAGE":
            v = self.image(n,out)
        elif t == "REROUTE":
            v = get(0)
        elif t == "GROUP_INPUT" and stack:
            v = self.input(input_for_identifier(stack[-1].inputs,out.identifier),stack[:-1])
        elif t == "GROUP" and n.node_tree:
            outputs = [a for a in n.node_tree.nodes if a.type == "GROUP_OUTPUT" and a.is_active_output]
            if len(outputs) != 1:
                raise Unsupported("ambiguous group output")
            v = self.input(input_for_identifier(outputs[0].inputs,out.identifier),stack+(n,))
        elif t in {"MIX","MIX_RGB"}:
            if t == "MIX":
                if n.data_type not in {"FLOAT","RGBA"}:
                    raise Unsupported("non-scalar mix")
                a,b = (2,3) if n.data_type == "FLOAT" else (6,7)
            else:
                a,b = 1,2
            f = clamp(get(0))
            mode = n.blend_type
            # Prune inactive branches (e.g. unused wet-skin textures).
            if constant(f) and f == 0:
                v = get(a)
            elif mode == "MIX":
                v = get(b) if constant(f) and f == 1 else combine(get(a),get(b),f)
            elif mode == "MULTIPLY":
                av,bv,f = align(get(a),get(b),f)
                v = av*((1-f)+f*bv)
            else:
                raise Unsupported("unsupported scalar mix "+mode)
            if getattr(n,"clamp_result",False) or getattr(n,"use_clamp",False):
                v = clamp(v)
        elif t == "MATH":
            op = n.operation
            a,b = align(get(0),get(1))
            if op == "MULTIPLY":
                v = a*b
            elif op == "ADD":
                v = a+b
            elif op == "SUBTRACT":
                v = a-b
            elif op == "DIVIDE":
                v = np.divide(a,b,out=np.zeros_like(a+b,dtype='f'),where=b!=0)
            elif op == "MULTIPLY_ADD":
                a,b,c = align(a,b,get(2))
                v = a*b+c
            elif op == "POWER":
                v = np.power(np.maximum(a,0),b)
            elif op == "MINIMUM":
                v = np.minimum(a,b)
            elif op == "MAXIMUM":
                v = np.maximum(a,b)
            else:
                raise Unsupported("unsupported math "+op)
            if n.use_clamp:
                v = clamp(v)
        elif t == "VALTORGB":
            ramp = n.color_ramp
            if ramp.color_mode != "RGB" or ramp.interpolation != "LINEAR":
                raise Unsupported("unsupported ramp interpolation")
            xs = [e.position for e in ramp.elements]
            ys = [e.color[3] if out.name == "Alpha" else scalar(e.color) for e in ramp.elements]
            v = np.interp(get(0),xs,ys).astype(np.float32)
        elif t == "INVERT":
            a,f = align(get(1),clamp(get(0)))
            v = a*(1-f)+(1-a)*f
        elif t == "RGBTOBW":
            v = get(0)
        elif t == "GAMMA":
            a,b = align(get(0),get(1))
            v = np.power(np.maximum(a,0),b)
        elif t == "MAP_RANGE" and n.data_type == "FLOAT" and n.interpolation_type == "LINEAR":
            x,a,b,c,d = align(*(get(i) for i in range(5)))
            f = np.divide(x-a,b-a,out=np.zeros_like(x-a+b-a,dtype='f'),where=b!=a)
            v = c+(d-c)*(clamp(f) if n.clamp else f)
        else:
            raise Unsupported("unsupported scalar node "+t)
        if not np.all(np.isfinite(v)):
            raise Unsupported("non-finite scalar graph")
        if not constant(v):
            self.cache_bytes += v.nbytes
            if self.cache_bytes > 128 * 1024**2:
                raise Unsupported("scalar graph memory budget")
        self.cache[key] = v
        return v


def group_kind(n):
    if n.type != "GROUP" or n.mute or not n.node_tree:
        return None
    name = re.sub(r"\.\d{3}$", "", n.node_tree.name)
    types = {a.type for a in n.node_tree.nodes}
    # Match names AND characteristic node kinds to avoid applying this
    # approximation to unrelated user groups with similar labels.
    checks = {
        "DAZ Dual Lobe PBR": "BSDF_GLOSSY", "DAZ Dual Lobe": "BSDF_GLOSSY",
        "DAZ Transparent": "BSDF_TRANSPARENT", "DAZ Refraction": "BSDF_REFRACTION",
        "DAZ Top Coat": "BSDF_GLOSSY", "DAZ Weighted": "MIX_SHADER",
        "DAZ Overlay": "MIX_SHADER", "DAZ Translucent": "MIX_SHADER",
        "DAZ Ray Clip": "MIX_SHADER"
    }
    if name in checks and checks[name] in types and "MIX_SHADER" in types:
        return name
    return None


def chain(output):
    layers = []
    socket = linked(output.inputs["Surface"])
    for _ in range(16):
        if socket is None:
            break
        n = socket.node
        if n.type == "BSDF_PRINCIPLED" and not n.mute:
            return n,layers
        kind = group_kind(n)
        if not kind:
            break
        layers.append((kind,n))
        name = "Diffuse Cycles" if kind == "DAZ Weighted" else "Shader" if kind == "DAZ Ray Clip" else "BSDF"
        socket = linked(n.inputs.get(name))
    return None,layers


def generated_texture(material, tree, label, values, created, sampler):
    values = np.asarray(clamp(values),dtype=np.float32)
    h,w = values.shape[:2]
    name = "Poser "+material.name+" "+label
    im = bpy.data.images.new(name,width=w,height=h,alpha=True,float_buffer=False)
    created.append(im)
    im.colorspace_settings.name = "sRGB" if label == "Base Color" else "Non-Color"
    rgba = np.ones((h,w,4),dtype=np.float32)
    if label == "Base Color":
        # Byte image buffers store encoded sRGB; glTF decodes them on load.
        rgba[:,:,:3] = np.where(values <= .0031308, 12.92*values,
                                 1.055*np.power(values, 1/2.4)-.055)
    elif label in {"Alpha", "Specular IOR Level"}:
        rgba[:,:,3] = values
    else:
        rgba[:,:,:3] = values[:,:,None]
    im.pixels.foreach_set(rgba.reshape(-1))
    im.update()
    im.pack()
    n = tree.nodes.new("ShaderNodeTexImage")
    n.label = name
    n.image = im
    n.interpolation = sampler or "Linear"
    return n


def eye_refraction_color(graph, socket, tint, transmission, retention):
    # glTF multiplies the transmitted background by its base color. DAZ uses
    # independent diffuse and refraction colors. Blend between their source
    # values in linear light, preserving the mask rather than hard-thresholding.
    # Retain a user-selected fraction of the diffuse tint in the clear region.
    blend = transmission * (1-retention/100)
    channels = []
    for channel in range(3):
        diffuse = graph.color_input(socket, channel)
        v = clamp(combine(diffuse, float(tint[channel]), blend))
        if not np.all(np.isfinite(v)):
            raise Unsupported("non-finite eye colour")
        channels.append(v)
    if all(constant(v) for v in channels):
        return (*map(float, channels), 1.0)
    channels = align(*channels)
    shape = next(v.shape for v in channels if not constant(v))
    return np.stack([np.broadcast_to(v, shape) for v in channels], axis=-1)


def translate(material, limit, eye_tint_retention=50):
    tree = material.node_tree
    outputs = [n for n in tree.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output]
    if len(outputs) != 1:
        return None
    output = outputs[0]
    first = linked(output.inputs["Surface"])
    if first is None or group_kind(first.node) is None:
        return None
    p,layers = chain(output)
    if p is None:
        raise Unsupported("DAZ chain does not terminate at a supported Principled shader")
    if "Specular IOR Level" not in p.inputs:
        raise Unsupported("DAZ translation needs Blender 4.x")
    if p.inputs["Metallic"].is_linked or p.inputs["Metallic"].default_value > .001:
        raise Unsupported("metallic base shader is left unchanged")
    graph = ScalarGraph(limit)
    settings = {}
    notes = []
    translated = []
    # Approximate layers from the base outward. Other groups in the chain
    # are explicit passthroughs: they were already unsupported by glTF.
    for kind,node in reversed(layers):
        def read(key):
            return graph.input(node.inputs.get(key))
        if kind.startswith("DAZ Dual Lobe"):
            try:
                r1,r2,ratio = align(clamp(read("Roughness 1")),clamp(read("Roughness 2")),clamp(read("Ratio")))
                # DAZ's final Mix Shader uses Ratio for the FIRST lobe.
                settings["Roughness"] = np.sqrt(ratio*r1*r1+(1-ratio)*r2*r2)
            except Unsupported as error:
                settings["Roughness"] = .55
                notes.append("Dual-lobe roughness texture could not be sampled; used 0.55: "+str(error))
            settings["Specular IOR Level"] = .5*clamp(read("Fac"))
            ior = read("IOR")
            if not constant(ior) or ior < 1 or ior > 3:
                raise Unsupported("unsupported dual-lobe IOR")
            settings["IOR"] = float(ior)
            settings["Specular Tint"] = (1,1,1,1)
            translated.append("dual-lobe roughness and reflection")
            notes.append("Approximated two reflection lobes by weighted RMS roughness; replaced base specular with DAZ lobe strength/IOR.")
        elif kind == "DAZ Transparent":
            alpha = settings.get("Alpha")
            if alpha is None:
                alpha = graph.input(p.inputs["Alpha"])
            a,f = align(clamp(alpha),clamp(read("Fac")))
            settings["Alpha"] = a*f
            translated.append("opacity")
        elif kind == "DAZ Refraction":
            settings["Transmission Weight"] = clamp(read("Fac"))
            settings["Roughness"] = clamp(read("Refraction Roughness"))
            ior = read("IOR")
            if not constant(ior) or not 1 <= ior <= 3:
                raise Unsupported("unsupported refraction IOR")
            settings["IOR"] = float(ior)
            settings["Specular IOR Level"] = .5
            settings["Specular Tint"] = (1,1,1,1)
            # glTF shares diffuse and transmitted color. For eye surfaces,
            # compensate the dark diffuse tint across the refraction mask.
            tint = node.inputs.get("Refraction Color")
            transmission = settings["Transmission Weight"]
            eye_surface = re.search(
                r"(?:^|[^a-z])(?:eye[ _-]?(?:moisture|surface)|cornea)(?:[^a-z]|$)",
                material.name.casefold()) and np.any(transmission > 0)
            if eye_surface:
                # Keep the source coat roughness separate; only lower the
                # shared base/refraction roughness used for transmitted light.
                settings["Roughness"] = np.minimum(settings["Roughness"], .025)
                notes.append("Capped eye refraction roughness at 0.025 to reduce iris blur in glTF; coat roughness is independent.")
            if constant(transmission) and transmission >= .999 and tint and not tint.is_linked:
                settings["Base Color"] = tuple(tint.default_value)
            elif tint and not tint.is_linked and eye_surface:
                try:
                    settings["Base Color"] = eye_refraction_color(
                        graph, p.inputs["Base Color"], tint.default_value, transmission, eye_tint_retention)
                    notes.append(f"Mixed eye diffuse and refraction colors in linear light using the original mask; retained {eye_tint_retention}% of the diffuse tint in fully refracting areas.")
                    translated.append("eye refraction tint")
                except Unsupported as error:
                    notes.append("Eye refraction tint left unchanged: "+str(error))
            translated.append("refraction")
            notes.append("glTF transmission shares the diffuse base colour; mixed-mask transitions remain approximate.")
        elif kind == "DAZ Top Coat":
            settings["Coat Weight"] = clamp(read("Fac"))
            settings["Coat Roughness"] = clamp(read("Roughness"))
            translated.append("top coat")
        else:
            notes.append(kind+" approximated by its base shader (no separate lobe).")
    if not translated:
        return None
    # Diffeomorphic's translucent eyebrow strands use a separate weighted,
    # anisotropic glossy/coat branch. The diffuse fallback still has ordinary
    # Principled reflection, which causes tiny strand highlights to shimmer
    # during camera movement. Do not reintroduce that reflection in the
    # approximation. Restrict this to named brows with the relevant DAZ chain;
    # ordinary brows, lashes, skin, hair and eye surfaces remain untouched.
    kinds = {kind for kind, _ in layers}
    if ("DAZ Transparent" in kinds and "DAZ Weighted" in kinds
            and re.search(r"(?:^|[^a-z])(?:eye[ _-]?brows?|brows?)(?:[^a-z]|$)",
                          material.name.casefold())):
        settings["Specular IOR Level"] = 0.0
        settings["Coat Weight"] = 0.0
        translated.append("matte eyebrow strand fallback")
        notes.append("Disabled fallback specular and coat on transparent weighted eyebrow strands to reduce shimmering; separate DAZ anisotropic hair reflection is not reproduced.")
    if graph.cubic:
        notes.append("Cubic source texture filtering approximated with glTF linear filtering.")
    # A new Principled node retains source defaults/texture links for
    # properties not translated. Only switch the surface output after
    # the approximation and generated maps are ready.
    original_nodes = set(tree.nodes)
    created = []
    old_method = material.surface_render_method
    try:
        n = tree.nodes.new("ShaderNodeBsdfPrincipled")
        n.label = "Poser DAZ PBR approximation"
        for key in ("distribution","subsurface_method"):
            setattr(n,key,getattr(p,key))
        for inp in n.inputs:
            src = input_for_identifier(p.inputs, inp.identifier)
            if src is None:
                continue
            old = linked(src)
            if old is not None:
                tree.links.new(old,inp)
            elif hasattr(src,"default_value") and hasattr(inp,"default_value"):
                inp.default_value = src.default_value
        fields = {}
        for key,v in settings.items():
            dest = n.inputs[key]
            for l in list(dest.links):
                tree.links.remove(l)
            if isinstance(v,tuple):
                dest.default_value = v
                fields[key] = list(v)
            elif constant(v):
                dest.default_value = float(v)
                fields[key] = float(v)
            else:
                # Blender's specular socket is half the glTF intensity. Its
                # texture exporter does not reliably double texture values,
                # so store the glTF-normalized map and use the default .5.
                if key == "Specular IOR Level":
                    v = clamp(v*2)
                    dest.default_value = .5
                else:
                    dest.default_value = (1,1,1,1) if key == "Base Color" else 1
                tex = generated_texture(material,tree,key,v,created,graph.uv_domain)
                channel = "Alpha" if key in {"Alpha","Specular IOR Level"} else "Color"
                tree.links.new(tex.outputs[channel],dest)
                fields[key] = {"image": tex.image.name, "range": [float(np.min(v)),float(np.max(v))],
                               "size": list(tex.image.size)}
        # Blender 4.x glTF exporter uses the alpha socket for alpha mode;
        # set BLEND explicitly so the scalar/texture coverage survives.
        if "Alpha" in settings and (not constant(settings["Alpha"]) or settings["Alpha"] < .999):
            material.surface_render_method = "BLENDED"
        tree.links.new(n.outputs["BSDF"],output.inputs["Surface"])
    except Exception:
        material.surface_render_method = old_method
        tree.links.new(first,output.inputs["Surface"])
        for node in list(tree.nodes):
            if node not in original_nodes:
                tree.nodes.remove(node)
        for im in created:
            bpy.data.images.remove(im,do_unlink=True)
        raise
    return {"name": material.name, "layers": translated, "fields": fields, "notes": notes}


def translate_materials(objects, limit, eye_tint_retention=50):
    used = {slot.material for obj in objects if obj.type == "MESH" and obj.visible_get()
            for slot in obj.material_slots if slot.material and slot.material.use_nodes and slot.material.node_tree}
    results = []
    for material in sorted(used,key=lambda m:m.name):
        if material.library:
            continue
        try:
            row = translate(material,limit,eye_tint_retention)
            if row:
                results.append(row)
        except (Unsupported, RuntimeError, ValueError, TypeError, AttributeError, KeyError) as error:
            results.append({"name": material.name,"layers":[],"notes":["DAZ material left unchanged: "+str(error)]})
    return results
