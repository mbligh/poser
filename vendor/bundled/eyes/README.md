# MakeHuman eye textures (CC0)

Source: [MakeHuman system assets](https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html), MakeHuman Team. The upstream MakeHuman asset license is CC0 1.0 Universal. The original diffuse maps are also available as a byte-pinned copy in [bevy_make_human](https://github.com/slyedoc/bevy_make_human/tree/6d6652051db9795f4bb0f7b3ef5f27cbe217316c/assets/make_human/eyes/materials).

The cropped, lossless WebP maps retain the original iris detail, pupil and sclera. Five stock iris colours have a local linear-light luminance correction (Blue green ×0.44, Light blue ×0.48, Ice ×0.60, Grey ×0.80, Brown ×2.25), tapered at the pupil and limbal rim. The thumbnails are regenerated from the corrected crops. The planar HM08 helper-eye UVs require a front-eye crop rather than the entire two-eye atlas. The wet highlight is a separate Three.js physical material, not baked into the diffuse map.

Rebuild all sixteen with `./build-eyes` (Python with Pillow), or from an extracted 1.3.0 installation: `./build-eyes --source /path/to/makehuman/data/eyes/materials`. The script verifies every stock PNG and the official community ZIP against pinned SHA-256 hashes before conversion. Use `--community-pack /path/to/system_eye_materials01_cc0.zip` for offline community input, or `--community-only` to regenerate only the seven additional materials.

## Community materials

Source: [System Eye Materials 01](https://static.makehumancommunity.org/assets/assetpacks/system_eye_materials01.html), all CC0. The five bobby_03 diffuse textures are Amber, Blue (alternative), Grey (alternative), Hazel and Sea breeze; Mindfront contributed Brown (alternative); Nyloseth contributed Sapphire blue. The official material metadata selects each diffuse image; the same centered 512-pixel crop matches the stock atlas. Brown (alternative) receives the same iris-only linear-light ×2.25 gain as stock Brown because the original iris is similarly dark. The other six retain their original colours. Existing material settings provide the wet highlight, so separate source specular maps are not imported. The six anime/toon entries are excluded.
