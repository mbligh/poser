# MakeHuman skin appearances

All 56 entries of the official MakeHuman Community CC0 skin packs are bundled:
- [Skins 01 — Natural female (23)](https://static.makehumancommunity.org/assets/assetpacks/skins01.html)
- [Skins 02 — Natural male (13)](https://static.makehumancommunity.org/assets/assetpacks/skins02.html)
- [Skins 03 — Non-natural (20)](https://static.makehumancommunity.org/assets/assetpacks/skins03.html)

The catalog retains each original asset ID, author, source URL, license and a resized thumbnail. The skin binaries concatenate browser-compatible WebP diffuse, normal and bump textures specified in the original .mhmat file. The catalog stores each byte range. Textures are capped at 1024 pixels per dimension to limit Git size and browser memory; use a larger --size when rebuilding if desired. Other material channels (specular maps, displacement, alpha, shader settings) are not imported. Colours and texture relief are preview-only.

The HM08 face-corner UV mapping is compressed from the original CC0 MakeHuman base.obj (copyright holders: Data Collection AB, Joel Palmius, Jonas Hauquier). The eye helper meshes use separate [MakeHuman eye materials](../eyes/README.md) mapped onto planar UVs; legacy saved custom colours use procedural irises. No base body geometry or pose is changed by choosing a skin. The original packs are unmodified and available upstream.

## Rebuild

Maintainers need Python with Pillow and NumPy. Download the three official CC0 ZIPs from the linked pages and the same base.obj pinned in the Poser setup script. Run:

```sh
./build-skins base.obj skins01_cc0.zip skins02_cc0.zip skins03_cc0.zip
```

The script verifies the four source SHA256 hashes. Git includes the generated assets, and browsers fetch only the selected skin from Poser's own server.

The diffuse maps are seam-corrected in linear light using the canonical HM08 UV edge correspondence, a 6-texel feather and 8-texel padding at 1024 px. Diffuse WebP is now lossless after correction; normal/bump maps are unchanged. The original ZIP assets remain untouched. For unstitched pre-existing Poser bundles, use `./stitch-skins original-directory output-directory` and `./tests/skin-seams --original original-directory --output output-directory` before replacing the bundled files. The catalog marks corrected maps with `seamBlend: 1`.
