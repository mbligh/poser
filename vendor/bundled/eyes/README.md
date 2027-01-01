# MakeHuman stock eye textures (CC0)

Source: [MakeHuman system assets](https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html), MakeHuman Team. The upstream MakeHuman asset license is CC0 1.0 Universal. The original diffuse maps are also available as a byte-pinned copy in [bevy_make_human](https://github.com/slyedoc/bevy_make_human/tree/6d6652051db9795f4bb0f7b3ef5f27cbe217316c/assets/make_human/eyes/materials).

The cropped, lossless WebP maps retain the original iris detail, pupil and sclera. Five stock iris colours have a local linear-light luminance correction (Blue green ×0.55, Light blue ×0.60, Ice ×0.75, Grey ×0.80, Brown ×2.25), tapered at the pupil and limbal rim. The thumbnails are regenerated from the corrected crops. The planar HM08 helper-eye UVs require a front-eye crop rather than the entire two-eye atlas. The wet highlight is a separate Three.js physical material, not baked into the diffuse map.

Rebuild all nine with `./build-eyes` (Python with Pillow), or from an extracted 1.3.0 installation: `./build-eyes --source /path/to/makehuman/data/eyes/materials`. The script verifies every original PNG against a pinned SHA-256 before conversion.
