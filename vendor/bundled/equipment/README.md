# Community equipment

Source: MakeHuman Community official asset packs:

- [Suits 02](https://static.makehumancommunity.org/assets/assetpacks/suits02.html), `https://files.makehumancommunity.org/asset_packs/suits02/suits02_cc0.zip`
  - Viking tunic, trousers and boots — Rehman Polanski
  - Monk robe and hood variants — Donitz
- [Hats 02](https://static.makehumancommunity.org/assets/assetpacks/hats02.html), `https://files.makehumancommunity.org/asset_packs/hats02/hats02_cc0.zip`
  - Warrior helmet — culturalibre

The official CC0 packs list these assets as CC0. Some legacy MakeClothes-generated OBJ headers say AGPL3; the pack's explicit CC0 listing identifies the selected assets as CC0; some older mappings also retain legacy headers. Original headers are retained. No game assets included.

## Retained community hair and historical credits

Sixteen community hairstyles are bundled. Short cropped and Long straight retain their original IDs; the fourteen new assets use their upstream names prefixed with `hair-`. Former styles are documented for older projects that embed their geometry.

- [Hair 01 (CC0)](https://static.makehumancommunity.org/assets/assetpacks/hair01.html), [ZIP](https://files.makehumancommunity.org/asset_packs/hair01/hair01_cc0.zip)
  - Short cropped, long straight — culturalibre (culturalibre_hair_02, culturalibre_hair_01).
  - Side swept, tousled — culturalibre, original by swift502 (culturalibre_hair_05, culturalibre_hair_06).
  - Inverted bob, bob with bangs — Margaret Toigo (toigo_inverted_bob, toigo_blunt_bob_with_bangs).
- [Hair 02 (CC-BY)](https://static.makehumancommunity.org/assets/assetpacks/hair02.html), [ZIP](https://files.makehumancommunity.org/asset_packs/hair02/hair02_ccby.zip)
  - Quiff — Elvaerwyn, [Maxwell hair](http://www.makehumancommunity.org/node/1639).
  - Short afro — Elvaerwyn, [Micky afro](http://www.makehumancommunity.org/node/2817).
  - 1950s updo — Elvaerwyn, [50s updo](http://www.makehumancommunity.org/node/2001).
  - Braided bun — Elvaerwyn, [Braid bun](http://www.makehumancommunity.org/node/2177).

The Hair 02 assets are distributed under their upstream [Creative Commons Attribution (CC-BY)](https://creativecommons.org/licenses/by/4.0/) terms (the pack does not specify a version). The Poser print conversion retains the geometry and fitting map and adds a printable lining at runtime. Separate `vendor/bundled/hair-materials` bundles restore original UVs, source alpha, diffuse strand detail and available normal/specular maps for visual rendering. Diffuse textures are normalized to grayscale to preserve the hair colour picker; source shader settings are approximated with Three.js PBR materials. Original names, mapping and attribution headers are retained. Rebuild the selected styles with `./build-equipment --hair01 hair01_cc0.zip --hair02 hair02_ccby.zip --hair03 hair03_ccby.zip`.

### Selected community hair assets

| Upstream asset | Author | License | Source |
|---|---|---|---|
| `culturalibre_hair_01` | culturalibre | CC0 | [Original](http://www.makehumancommunity.org/node/2893) |
| `culturalibre_hair_02` | culturalibre | CC0 | [Original](http://www.makehumancommunity.org/node/2892) |
| `elvs_double_mh_braid` | Elvaerwyn | CC0 | [Original](http://www.makehumancommunity.org/node/1336) |
| `elvs_french_braid_variation` | Elvaerwyn | CC0 | [Original](http://www.makehumancommunity.org/node/1335) |
| `elvs_unkempt_french_braid` | Elvaerwyn | CC0 | [Original](http://www.makehumancommunity.org/node/1334) |
| `rehmanpolanski_hair_bun_brown` | RehmanPolanski | CC0 | [Original](http://www.makehumancommunity.org/node/2477) |
| `toigo_blunt_bob` | MargaretToigo | CC0 | [Original](http://www.makehumancommunity.org/node/1669) |
| `toigo_curled_under_bob` | MargaretToigo | CC0 | [Original](http://www.makehumancommunity.org/node/1677) |
| `elvs_adrienne_hair` | Elvaerwyn | CC-BY | [Original](http://www.makehumancommunity.org/node/1862) |
| `elvs_hazel_hair` | Elvaerwyn | CC-BY | [Original](http://www.makehumancommunity.org/node/2816) |
| `elvs_keylth_hair` | Elvaerwyn | CC-BY | [Original](http://www.makehumancommunity.org/node/2173) |
| `elvs_lara_hair` | Elvaerwyn | CC-BY | [Original](http://www.makehumancommunity.org/node/2634) |
| `elvs_short_daisy_hair` | Elvaerwyn | CC-BY | [Original](http://www.makehumancommunity.org/node/1860) |
| `elvs_that_80s_babe_hair` | Elvaerwyn | CC-BY | [Original](http://www.makehumancommunity.org/node/2174) |
| `punkduck_alpha7_curly` | punkduck | CC-BY | [Original](http://www.makehumancommunity.org/node/480) |
| `punkduck_alpha7_long` | punkduck | CC-BY | [Original](http://www.makehumancommunity.org/node/482) |

The punkduck Alpha 7 styles credit the original MakeHuman team as identified by the upstream descriptions, with adaptation by punkduck. Hair 03 is available as [CC-BY ZIP](https://files.makehumancommunity.org/asset_packs/hair03/hair03_ccby.zip). Hair 02/03 are published by the pack under CC-BY; source UV and texture data are available in the separate visual bundles. Rebuild using `./build-hair-materials --hair01 hair01_cc0.zip --hair02 hair02_ccby.zip --hair03 hair03_ccby.zip` (Pillow).

The gzip JSON contains the original HM08 mapping and geometry-only OBJ (vertex positions and face topology; unused texture coordinates/materials are omitted). Rebuild with `./build-equipment suits02_cc0.zip hats02_cc0.zip`.

## MakeHuman 1.3.0 stock hair and poses

Original MakeHuman Team, copyright (c) www.makehumancommunity.org 2001–2020; the stock hair mappings and pose metadata identify their assets as [CC0](https://creativecommons.org/publicdomain/zero/1.0/). Source: https://files.makehumancommunity.org/releases/makehuman-community-1.3.0-windows.zip (SHA-256 4437e431d3fcc1f882a639079e68b298ec69e7920af6ec5e5561496774ebbb91). Extract the NSIS installer using 7-Zip without executing it and run `./build-stock-assets /path/to/makehuman/data` with NumPy. The ten stock hair maps and mesh faces are converted to the existing printable geometry format. The pose bundle preserves source BVH, metadata and thumbnails; hair thumbnails retain the stock PNGs. No installer executable is bundled. Stock hair visual UV/texture/material bundles are generated separately with `./build-hair-materials --stock /path/to/makehuman/data`; original diffuse alpha and strand detail, plus the supplied Short 02 normal map, are preserved for rendering and print relief.
