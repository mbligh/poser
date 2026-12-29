# Community equipment

Source: MakeHuman Community official asset packs:

- [Suits 02](https://static.makehumancommunity.org/assets/assetpacks/suits02.html), `https://files.makehumancommunity.org/asset_packs/suits02/suits02_cc0.zip`
  - Viking tunic, trousers and boots — Rehman Polanski
  - Monk robe and hood variants — Donitz
- [Hats 02](https://static.makehumancommunity.org/assets/assetpacks/hats02.html), `https://files.makehumancommunity.org/asset_packs/hats02/hats02_cc0.zip`
  - Warrior helmet — culturalibre

The official CC0 packs list these assets as CC0. Some legacy MakeClothes-generated OBJ headers say AGPL3; the pack's explicit CC0 listing identifies the selected assets as CC0; some older mappings also retain legacy headers. Original headers are retained. No game assets included.

## Retained community hair and historical credits

Only Short cropped and Long straight are still bundled from these community packs. Former styles are documented for older projects that embed their geometry.

- [Hair 01 (CC0)](https://static.makehumancommunity.org/assets/assetpacks/hair01.html), [ZIP](https://files.makehumancommunity.org/asset_packs/hair01/hair01_cc0.zip)
  - Short cropped, long straight — culturalibre (culturalibre_hair_02, culturalibre_hair_01).
  - Side swept, tousled — culturalibre, original by swift502 (culturalibre_hair_05, culturalibre_hair_06).
  - Inverted bob, bob with bangs — Margaret Toigo (toigo_inverted_bob, toigo_blunt_bob_with_bangs).
- [Hair 02 (CC-BY)](https://static.makehumancommunity.org/assets/assetpacks/hair02.html), [ZIP](https://files.makehumancommunity.org/asset_packs/hair02/hair02_ccby.zip)
  - Quiff — Elvaerwyn, [Maxwell hair](http://www.makehumancommunity.org/node/1639).
  - Short afro — Elvaerwyn, [Micky afro](http://www.makehumancommunity.org/node/2817).
  - 1950s updo — Elvaerwyn, [50s updo](http://www.makehumancommunity.org/node/2001).
  - Braided bun — Elvaerwyn, [Braid bun](http://www.makehumancommunity.org/node/2177).

The Hair 02 assets are distributed under their upstream [Creative Commons Attribution (CC-BY)](https://creativecommons.org/licenses/by/4.0/) terms (the pack does not specify a version). The Poser conversion removes UVs, texture and material references, compresses the geometry and fitting map, assigns a plain material and adds a printable lining at runtime. Original names, mapping and attribution headers are retained. Rebuild the two retained styles with `./build-equipment --hair01 hair01_cc0.zip`.

The gzip JSON contains the original HM08 mapping and geometry-only OBJ (vertex positions and face topology; unused texture coordinates/materials are omitted). Rebuild with `./build-equipment suits02_cc0.zip hats02_cc0.zip`.

## MakeHuman 1.3.0 stock hair and poses

Original MakeHuman Team, copyright (c) www.makehumancommunity.org 2001–2020; the stock hair mappings and pose metadata identify their assets as [CC0](https://creativecommons.org/publicdomain/zero/1.0/). Source: https://files.makehumancommunity.org/releases/makehuman-community-1.3.0-windows.zip (SHA-256 4437e431d3fcc1f882a639079e68b298ec69e7920af6ec5e5561496774ebbb91). Extract the NSIS installer using 7-Zip without executing it and run `./build-stock-assets /path/to/makehuman/data` with NumPy. The ten stock hair maps and mesh faces are converted to the existing printable geometry format. The pose bundle preserves source BVH, metadata and thumbnails; hair thumbnails retain the stock PNGs. No installer executable, textures, or material definitions are bundled.
