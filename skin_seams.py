"""Offline, topology-aware diffuse texture seam correction for the HM08 atlas."""
from collections import defaultdict
import gzip
import io
import json

import numpy as np
from PIL import Image

# Distances are in source texels at the stock 1024 px atlas size.
BLEND = 6.0
PAD = 8.0


class SeamPlan:
    def __init__(self, uv_path, size):
        self.size = width, height = size
        scale = max(size) / 1024
        self.blend = max(3, BLEND * scale)
        self.pad = max(4, PAD * scale)
        data = json.loads(gzip.decompress(uv_path.read_bytes()))
        # Image coordinates refer to texel centres; OBJ V increases upwards.
        uv = np.asarray(data['uv']) * [width, -height] + [-.5, height-.5]
        faces = [np.asarray(f[1:]).reshape(-1, 2) for f in data['faces'] if f[0] == 0]
        parent = list(range(len(faces)))

        def find(x):
            while parent[x] != x:
                parent[x] = parent[parent[x]]
                x = parent[x]
            return x

        # Pair physical edges, with endpoint orientation fixed by vertex ID.
        edges = defaultdict(list)
        centres = []
        for i, face in enumerate(faces):
            centre = uv[face[:, 1]].mean(axis=0)
            centres.append(centre)
            for a, b in zip(face, np.roll(face, -1, axis=0)):
                if a[0] > b[0]:
                    a, b = b, a
                edges[(a[0], b[0])].append((i, uv[[a[1], b[1]]]))
        for pair in edges.values():
            if len(pair) == 2 and np.allclose(pair[0][1], pair[1][1], atol=1e-6, rtol=0):
                parent[find(pair[0][0])] = find(pair[1][0])
        charts = [find(i) for i in range(len(faces))]
        # Rasterize face coverage at texel centres, including tiny islands.
        # Protect any texel covered by different charts from edits.
        labels = np.full((height, width), -1, np.int32)
        for i, face in enumerate(faces):
            poly = uv[face[:, 1]]
            for j in range(1, len(poly)-1):
                a, b, c = poly[[0, j, j+1]]
                lo = np.maximum(np.ceil(np.minimum(np.minimum(a, b), c)).astype(int), 0)
                hi = np.minimum(np.floor(np.maximum(np.maximum(a, b), c)).astype(int), [width-1, height-1])
                if np.any(hi < lo):
                    continue
                xx, yy = np.meshgrid(np.arange(lo[0], hi[0]+1), np.arange(lo[1], hi[1]+1))
                def cross(p, q):
                    return (q[0]-p[0])*(yy-p[1]) - (q[1]-p[1])*(xx-p[0])
                ab, bc, ca = cross(a,b), cross(b,c), cross(c,a)
                hit = ((ab >= -1e-7)&(bc >= -1e-7)&(ca >= -1e-7)) | ((ab <= 1e-7)&(bc <= 1e-7)&(ca <= 1e-7))
                y, x = yy[hit], xx[hit]
                old = labels[y, x]
                labels[y, x] = np.where((old == -1)|(old == charts[i]), charts[i], -2)
        # Nearest boundary segment per texel, restricted to its own island
        # or unoccupied atlas space. Never paint across another island.
        distance = np.full((height,width), np.inf)
        self_pair = np.zeros((height,width,2), np.float32)
        other_pair = np.zeros_like(self_pair)
        self.seams = []
        for pair in edges.values():
            if len(pair) != 2:
                continue
            (fi, line), (fj, opposite) = pair
            if np.allclose(line, opposite, atol=1e-6, rtol=0):
                continue
            self.seams.append((line, opposite))
            for (i, a), (j, b) in (pair, pair[::-1]):
                e = a[1]-a[0]
                norm = np.linalg.norm(e)
                if norm < 1e-8:
                    continue
                lo = np.maximum(np.floor(a.min(axis=0)-self.pad).astype(int), 0)
                hi = np.minimum(np.ceil(a.max(axis=0)+self.pad).astype(int), [width-1,height-1])
                xx, yy = np.meshgrid(np.arange(lo[0],hi[0]+1),np.arange(lo[1],hi[1]+1))
                xy = np.stack([xx,yy],axis=-1)
                t = np.clip(np.sum((xy-a[0])*e,axis=-1)/(norm*norm),0,1)
                closest = a[0]+t[...,None]*e
                dist = np.linalg.norm(xy-closest,axis=-1)
                owner = labels[yy,xx]
                hit = ((owner == charts[i])&(dist < self.blend) | (owner == -1)&(dist < self.pad)) & (dist < distance[yy,xx])
                y,x = yy[hit],xx[hit]
                distance[y,x] = dist[hit]
                # Sample on the interior side of both edges, not in the
                # surrounding atlas. Cap the inset at the face centroid's
                # perpendicular distance for exceptionally small UV faces.
                def inward(line, centre):
                    delta = line[1]-line[0]
                    length = np.linalg.norm(delta)
                    if length < 1e-8:
                        return np.zeros(2)
                    n = np.array([-delta[1],delta[0]])/length
                    h = np.dot(n,centre-line.mean(axis=0))
                    return n*np.sign(h)*min(1.25,abs(h)*.7)
                self_pair[y,x] = closest[hit]+inward(a,centres[i])
                other_pair[y,x] = b[0]+t[hit,None]*(b[1]-b[0])+inward(b,centres[j])
        self.y, self.x = np.where(np.isfinite(distance))
        self.local = self_pair[self.y,self.x]
        self.remote = other_pair[self.y,self.x]
        dist = distance[self.y,self.x]
        self.padding = labels[self.y,self.x] == -1
        # A 1.5 texel matching plateau covers the bilinear footprint;
        # smoothstep feathers the additive correction back to original skin.
        u = np.clip((dist-1.5)/(self.blend-1.5),0,1)
        self.weight = np.where(self.padding,1.,1-u*u*(3-2*u))[:,None]
        self.edge_weight = np.where(self.padding,1.,np.clip((2.5-dist),0,1))[:,None]

    @staticmethod
    def sample(im, xy):
        h,w = im.shape[:2]
        xy = np.clip(xy,[0,0],[w-1,h-1])
        ix,iy = np.floor(xy).astype(int).T
        fx,fy = (xy - np.column_stack((ix,iy))).T
        jx,jy = np.minimum(ix+1,w-1),np.minimum(iy+1,h-1)
        return (im[iy,ix]*(1-fx)[:,None]*(1-fy)[:,None] +
                im[iy,jx]*fx[:,None]*(1-fy)[:,None] +
                im[jy,ix]*(1-fx)[:,None]*fy[:,None] +
                im[jy,jx]*fx[:,None]*fy[:,None])

    def apply(self, im):
        rgb = np.asarray(im.convert('RGB'))
        assert (rgb.shape[1],rgb.shape[0]) == self.size
        # Blend in linear light. Outside the band keep decoded pixels exact.
        srgb = rgb.astype(np.float32)/255
        linear = np.where(srgb <= .04045,srgb/12.92,((srgb+.055)/1.055)**2.4)
        local = self.sample(linear,self.local)
        remote = self.sample(linear,self.remote)
        target = (local+remote)*.5
        original = linear[self.y,self.x]
        shifted = original+(target-local)*self.weight
        result = np.clip(shifted*(1-self.edge_weight)+target*self.edge_weight,0,1)
        encoded = np.where(result <= .0031308,result*12.92,1.055*result**(1/2.4)-.055)
        out = rgb.copy()
        out[self.y,self.x] = np.round(encoded*255).astype(np.uint8)
        return Image.fromarray(out)

    def encode(self, encoded):
        with Image.open(io.BytesIO(encoded)) as im:
            corrected = self.apply(im)
        stream = io.BytesIO()
        # Lossless re-encoding preserves the original decoded pixels exactly
        # outside the seam band, and does not add further WebP artifacts.
        corrected.save(stream,'WEBP',lossless=True,method=4)
        return stream.getvalue()
