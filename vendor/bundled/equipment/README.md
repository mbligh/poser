# Community equipment

Source: MakeHuman Community official asset packs:

- [Suits 02](https://static.makehumancommunity.org/assets/assetpacks/suits02.html), `https://files.makehumancommunity.org/asset_packs/suits02/suits02_cc0.zip`
  - Viking tunic, trousers and boots — Rehman Polanski
  - Monk robe and hood variants — Donitz
- [Hats 02](https://static.makehumancommunity.org/assets/assetpacks/hats02.html), `https://files.makehumancommunity.org/asset_packs/hats02/hats02_cc0.zip`
  - Warrior helmet — culturalibre

The official CC0 packs list these assets as CC0. Some legacy MakeClothes-generated OBJ headers say AGPL3; the pack's explicit CC0 listing identifies the selected assets as CC0; some older mappings also retain legacy headers. Original headers are retained. No game assets included.

## Hair

- [Hair 01 (CC0)](https://static.makehumancommunity.org/assets/assetpacks/hair01.html), [ZIP](https://files.makehumancommunity.org/asset_packs/hair01/hair01_cc0.zip)
  - Short cropped, long straight — culturalibre (culturalibre_hair_02, culturalibre_hair_01).
  - Side swept, tousled — culturalibre, original by swift502 (culturalibre_hair_05, culturalibre_hair_06).
  - Inverted bob, bob with bangs — Margaret Toigo (toigo_inverted_bob, toigo_blunt_bob_with_bangs).
- [Hair 02 (CC-BY)](https://static.makehumancommunity.org/assets/assetpacks/hair02.html), [ZIP](https://files.makehumancommunity.org/asset_packs/hair02/hair02_ccby.zip)
  - Quiff — Elvaerwyn, [Maxwell hair](http://www.makehumancommunity.org/node/1639).
  - Short afro — Elvaerwyn, [Micky afro](http://www.makehumancommunity.org/node/2817).
  - 1950s updo — Elvaerwyn, [50s updo](http://www.makehumancommunity.org/node/2001).
  - Braided bun — Elvaerwyn, [Braid bun](http://www.makehumancommunity.org/node/2177).

The Hair 02 assets are distributed under their upstream [Creative Commons Attribution (CC-BY)](https://creativecommons.org/licenses/by/4.0/) terms (the pack does not specify a version). The Poser conversion removes UVs, texture and material references, compresses the geometry and fitting map, assigns a plain material and adds a printable lining at runtime. Original names, mapping and attribution headers are retained. Rebuild only hair with `./build-equipment --hair01 hair01_cc0.zip --hair02 hair02_ccby.zip`.

The gzip JSON contains the original HM08 mapping and geometry-only OBJ (vertex positions and face topology; unused texture coordinates/materials are omitted). Rebuild with `./build-equipment suits02_cc0.zip hats02_cc0.zip`.
