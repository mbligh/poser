# Poser

Self-hosted browser studio for posing figurines and exporting them for 3D printing. Prototype for Debian 13.

## Install and run

```sh
sudo apt install python3 blender git
git clone https://github.com/mbligh/poser.git
cd poser
./setup
sudo ./install-service
sudo service poser start
```

**Debian service:** `install-service` installs the SysV init script, creates `/etc/default/poser` on first installation only, and enables boot startup through SysV runlevel links; on systemd hosts the compatibility unit is generated automatically. It runs as the non-root user who invoked sudo (or the checkout owner when run directly as root; override with `sudo ./install-service mbligh`). Stop any manually running `./serve` before starting the service. The default bind is `0.0.0.0:9789`, with the service user's `~/.poser` library; edit `/etc/default/poser` to change the user, checkout, bind address, port or equipment directory. Logs append to `/var/log/poser.log`. The standard commands are:

```sh
sudo service poser status
sudo service poser stop
sudo service poser start
sudo service poser restart
```

Run `./serve --host 0.0.0.0` instead if you prefer foreground operation, not at the same time as the service. For updates, run `git pull` followed by `sudo service poser restart`; rerun `sudo ./install-service` after changes to the init script itself (existing defaults are retained).

Open http://slagg:9789 on your LAN. Git includes the rigged MakeHuman body. Existing installations can run `git pull` and reload the page. Restart the server when updating serve itself. Application HTML, CSS and JavaScript are served without browser storage so the next reload gets the current files. Blender is optional for posing and raw STL export. Install it for voxel repair or to regenerate the bundled model from the CC0 sources with `./setup --rebuild-makehuman`. Setup downloads pinned and checksummed Three.js, Mannequin.js and CesiumMan assets. No Node.js or database required. The browser uses only local assets after setup. The HTTP server has no authentication and is intended for a trusted LAN only. Do not expose it directly to the internet.

## Use

- The rigged anatomical MakeHuman base body is the default and only built-in character choice. Existing mannequin and CesiumMan project files still open, and rigged GLB import remains available.
- Click and drag a body part directly, or grab its bone handle. The handle is located along the part, so dragging the lower leg rotates it about the knee. The body-parts list names the associated joint as well.
- Choose Automatic, or an explicit local X, Y or Z rotation (keyboard shortcuts A, X, Y, Z). In Automatic mode right-drag locks X and middle-drag locks Y. A mannequin knee or elbow is a hinge and only exposes its Z bend axis; unavailable axes are locked. Mannequin ankle turn (Y) is limited to ±30°, matching the upstream Mannequin.js limits. Head rotation is limited to ±45° on each axis. Mannequin.js shares each rotation between the head and neck. Both upper arms are limited to ±45° on X and ±90° on Y and Z. Both upper legs are limited to ±90° and the central Hips control to ±45° on all three axes. The MakeHuman Waist control allows ±45° on all three axes. MakeHuman and CesiumMan lower legs allow ±45° on X and Y and −135° to 0° on Z.
- Both hands allow ±90° on all axes. On MakeHuman and CesiumMan, the chest allows ±45° on all axes. The neck allows ±70° on X and ±90° on Y and Z. Forearms allow ±180° on X, ±90° on Y and −110° to +45° on Z.
- By default, dragging acts only on the selected part. Enable inverse kinematics in Automatic mode to move connected parent joints, such as shoulder and elbow when dragging a hand. Explicit axes always rotate the selected part only. Drag the background or Alt-drag anywhere to orbit the camera.
- Select a part to adjust its joint sliders. Generic imported rigs use local XYZ rotational offsets.
- MakeHuman has separate clavicle and shoulder-girdle controls. **Automatic shoulder movement** (on by default) gradually raises the girdle for elevated arm poses while preserving the requested arm orientation, and locally fills a depression in the posed upper shoulder contour. The surface correction follows the current body shape and affects fitted clothing and STL output. Turn it off to compare the original skinning or pose the shoulder manually. The checkbox is saved with projects; older projects default to on. Restart the service after updating to serve the shoulder-assist module.
- Try Ready, Stride or Wave on the anatomical model (or a legacy mannequin), or manually adjust each joint. Presets preserve body shape, equipment and existing grips on held catalog items. Reset restores the neutral pose. Generic GLB and CesiumMan poses are manual.
- Import a rigged GLB with embedded geometry. Meshopt-compressed GLBs are supported for characters, rigid equipment and replacement heads, using the decoder already included in the local Three.js setup. Import STL accessories and attach them to a selected joint. Adjust position, rotation and size. Rigid OBJ and GLB equipment is baked to STL geometry on import; rigging and materials are not retained.
- Imported GLB characters now keep original color/normal textures. **Imported GLB appearance → Clay view** removes coloration while retaining normal-map shading. **Surface relief** (experimental) turns a tangent-space normal map using UV0 into physical geometry in Smooth/Fine preview and STL; start at 0.15 print mm and increase gradually. Smooth/Fine use up to three/four subdivisions, capped for dense meshes. Choose Draft or set relief to zero for original geometry. In a relief preview normal/bump shading is disabled on the displaced mesh so you see the actual surface; use clay view to judge a print. This recovers shallow detail, not free-standing hair, and voxel repair can soften it. Rigid equipment and replacement head imports still bake the source mesh to STL.
- Save or open a JSON project on your computer. Projects include poses, print settings, imported GLB and attached STL data.
- Select a nominal standing figure height, round base dimensions, and export. Bent poses are shorter. STL coordinates use millimetres and Z-up.
- With repair enabled the server runs headless Blender voxel remeshing. Review every output in your slicer for disconnected islands, excessive thinness, lost detail and support requirements. Smaller voxels preserve more detail but take longer.

The prototype does not yet automatically separate or re-rig full STL sculptures, does not provide full-body IK or collision constraints, and does not yet provide a comprehensive fantasy asset library. The CesiumMan sample is low-poly geometry with a rig, useful as a deformation test.

## Appearance

On MakeHuman, open **Appearance** to select any of the 56 official CC0 MakeHuman community skins, grouped as natural female (23), natural male (13), and fantasy/other (20). The selected thumbnail and attribution appear beneath the skin picker. **Clay view** temporarily hides the skin texture without losing the choice. Eye and hair colour are editable; select any individual equipped item to adjust its colour. Skin selection, colours and clay mode persist in projects, and item colours persist in reusable equipment. Older projects open in the original clay view.

UV seams are kept separate for texturing, and the Smooth and Fine previews subdivide welded geometry with face-corner UVs. Available normal and bump maps supply visual detail. Texture colours and texture-only relief do not appear in STL. All skin assets are local, optimized to 1024 pixels per dimension, and fetched on demand. See [skin asset credits and rebuilding instructions](vendor/bundled/skins/README.md). Restart serve after this update to enable the appearance module.

## Replacement heads

On MakeHuman, choose the **Head** equipment slot and click **+ Replace head (STL / OBJ / GLB)**. Poser hides the original head, caps the neck, and attaches the imported head to the head bone. The initial alignment is approximate (STL Z-up, OBJ/GLB Y-up); use the usual equipment size, dimensions, offset, rotation and colour controls to fit it. The imported head must overlap the neck for the optional voxel repair to fuse them during STL export. It stays rigid while posing, and does not inherit facial morphs or skin textures. Save it to the equipment library for reuse or in a project. Importing another replacement head replaces the previous one; removing the replacement restores the original. Existing hair and helmets remain independent equipment. The replacement follows the actual neck opening during body-shape edits, while retaining the head bone for posing. Alignment saved against the neutral shape is unchanged; older heads adjusted against a non-neutral shape may need a one-time offset correction.

Select a replacement head and set **Neck blend (mm)** to about 0.35–0.50 mm for a 32 mm figure, then click **Preview neck blend**. The preview uses the exact export geometry in clay; moving the blend slider while the preview is displayed rebuilds it when released. Width is the approximate distance along the mesh from the neck intersection, at print scale. Set it to zero to disable. Enabling a blend switches off whole-figure voxel repair; leave that off if you want to retain sculpted detail. The server uses Blender's exact Boolean union on only the body and head, then smooths within the selected band. The body and head must overlap. Simple open boundary loops on an imported head (often its neck base) are capped with new triangles before union, without moving or voxel-remeshing the head surface. Branching boundaries and edges shared by more than two faces still require repair outside Poser. Preview success or the specific failure appears directly under the preview button. Restart serve after updating this feature. Other equipment and bases remain separate unless whole-figure voxel repair is explicitly enabled. Complex heads can take several seconds to preview. The number is a blend radius, not voxel resolution or gap-filling distance. Save the setting with the project or reusable head.


## Equipment

Choose a slot in the right sidebar. **Rigid STL / OBJ / GLB** attaches a file to the suggested joint. Check **Attach to** for the correct side or choose any other joint, especially on imported rigs. Select an equipped item to change its joint, overall size, width, height, depth, position or rotation. Each slot can hold multiple items. Rigid item offsets, dimensions and rotations all operate in figure coordinates: X left/right, Y up/down, Z forward/back. The frame stays independent of the camera, joint pose and original object axes. Rotations accumulate without gimbal lock and return to zero on release; dimension sliders apply a relative multiplier and return to 1.00. The result remains attached to the chosen joint when the figure is posed. **Reset rotation** restores the original attachment orientation and **Reset dimensions** restores the original dimensional proportions, independently of overall size and offsets. Existing project orientations and dimensional transforms are preserved on load.

On MakeHuman, Shirt, Trousers and Boots stay visible together in Equipment. Click to equip an item in its slot. Click a checked item to edit or remove it. For your own HM08 garment, click **Fitted clothing** and select its .mhclo and matching .obj together. Adjust clearance and wall thickness in life-size model millimetres before scaling to print size. Garments follow the body and pose. Project files embed imported assets. Reopen older projects to assign existing rigid items to slots automatically.

The MakeHuman equipment catalog offers helmets, wide-brim hats, hoods, breastplates, leather armour, pauldrons, backpacks, quivers, cloaks, swords, daggers, axes, bows, spears, staffs and shields. Choose a slot, select the item and click **Equip selected item**. Choose either shoulder or hand as appropriate. Equipping a held prop places its handle across the palm behind the knuckles, using the actual wrist-to-knuckle distance for the hand offset. The fingers curl around it and the thumb opposes them. Use **Grip item** to restore the grip after editing the finger pose. Older saved projects refit the anchor and upgrade untouched automatic grips, preserving any custom finger pose and manual item offsets. The editable Size control changes all dimensions together; X width, Y height and Z depth independently stretch the selected rigid item along the figure axes. Stretching a rotated object can change its proportions or skew its geometry, as expected from figure-axis scaling. The catalog uses slimmer shafts, blades, trims and fitted armour by default. Use the dimension controls to reinforce thin items for very small prints. Existing saved catalog items regenerate with the updated proportions, while custom transforms remain intact. Breastplates, leather armour and cloaks follow the skinned character, while rigid items refit to the changed rest skeleton. Existing clothing remains available alongside these items.

The catalog also includes seven sculpted MakeHuman community items: Viking tunic, trousers and boots, monk robe, raised and lowered monk hoods, and a warrior helmet. Select them in the corresponding equipment slot and click **Equip selected item**. They are fitted using the original HM08 mappings and included automatically in saved projects and the printable mesh. Credits, pack sources and rebuilding instructions are in [the asset README](vendor/bundled/equipment/README.md).

Under **Equipment → Head**, choose one of ten Hair styles (short cropped, side swept, tousled, quiff, short afro, inverted bob, bob with bangs, long straight, 1950s updo or braided bun). Equipping a new hairstyle replaces the previous catalog hairstyle, without removing hats or other equipment. Select the hair and click **Remove item** to return to bald. Hair uses the same fitted geometry, follows head poses and body morphs, and is included in saved projects, the reusable equipment library and STL exports. Inspect fine strands and helmet overlap before printing.

Fitting uses the vertex mappings and scale references. Materials, body deletion masks and cloth physics are unsupported. Open garments receive a lining and closed hems. Thickness adjusts that lining separately from the body clearance; independent width/height/depth scaling is reserved for rigid items to preserve garment fit. Check for clipping, thin walls and unattached parts in your slicer. Restart the server after updating so it serves the current equipment and clothing modules.

## Save and reuse equipment

After aligning an attachment, select it and click **Save to equipment library**. Enter a name. For MakeHuman wrist attachments, optionally save the current finger and thumb positions. Saved equipment appears in the **Saved equipment** dropdown for its slot and compatible character rig. Equip it on a differently posed figure; the original mesh, relative rotation, size, stretch and offset are preserved. The saved grip can be restored with **Grip item**. Fitted clothing retains its clearance, thickness and fabric detail. Each equipped item is an independent copy, so editing or deleting a saved entry does not affect existing projects. Saving with the same name in the same folder updates it; a different name or folder creates a copy. The optional Folder field accepts a relative path such as swords/medieval.

The equipment library is shared by browsers using the same Poser server. Use Refresh for changes made in another browser, Export to download a portable `.poser-equipment.json` file, Import saved equipment to add one, or Delete to remove an entry. Imported rig equipment is only offered on compatible rigs. On MakeHuman, saved rigid items attached to a side-specific bone are also offered in the opposite slot with a **(mirrored to …)** suffix, even if originally saved for the other hand. For shoulders, feet or legs, both choices appear in the same slot. Select the mirrored entry and equip it; the mesh, rotation, offset, stretch, size and optional grip are mirrored using neutral anatomical bone frames, independently of the current pose. In the equipped item's editor, **Mirror to …** moves it to the other side, while **Mirror copy to …** leaves the original equipped. A mirrored library export is portable; deleting a mirrored choice deletes its underlying saved entry. Mirroring applies to rigid MakeHuman attachments, not whole fitted garments or arbitrary imported skeletons. Asymmetric engravings or details are physically reflected; check any item whose handedness matters.

Records are stored outside Git in `~/.poser/`: equipment under slot directories (for example right_hand/swords/longsword.json), and projects under projects/. Both support nested folders. Restart Poser after manually adding, deleting or renaming files. Existing .poser-equipment directories can be moved there manually while Poser is stopped. Re-run install-service to update an already installed init script; explicit POSER_EQUIPMENT_DIR overrides remain in effect. Back it up separately or select a different directory with `./serve --equipment-dir /path/to/equipment`. As with the rest of Poser, the server is intended for a trusted LAN; anyone with access can use or delete saved items. Restart the server after updating to enable the equipment library API.

## Surface detail and printing

Under **Print settings**, choose Draft (original mesh), Smooth (one subdivision, the default), or Fine (two subdivisions). Smooth and Fine generate real, rounded geometry rather than just smooth lighting; each subdivision quadruples the body triangle count. Click **Preview detail** above the viewport to see the actual posed geometry that will be exported. Orbit to inspect it, then click **Edit pose** or change a setting to return to the lightweight editable model. After changing the pose, shape or equipment, preview the result again. Rigid props and imported STL equipment retain their original geometry.

Shirts, trousers, boots, leather armour and cloaks have a **Fabric detail** section with fold depth, fold size, fold density, fine fabric texture and fabric stiffness. The raised folds follow the garment and strengthen near selected bent joints. Depth and texture are measured in life-size model millimetres before scaling to miniature size. Set both to zero for smooth fabric. These are procedural creases, not simulated cloth; purchased or imported garments are smoothed but do not receive the built-in garment-specific fold pattern.

Projects store the detail level and fabric settings. The same subdivision and relief are used for raw STL export and as input to optional voxel repair. Fine produces more triangles and takes longer; voxel repair and printer resolution may soften or remove the finest relief. Check the fit, contact, wall thickness and detail in the slicer. Restart the server after updating to serve the new surface-detail.js module.

## Shaping a miniature

Select **MakeHuman · anatomical**, then open **Body shape** in the left sidebar. Choose Human, Elf, Dwarf, Halfling or Orc. Adjust gender, build, muscularity, height, age, proportions and ear shape independently. Below the seven main controls, 22 collapsible sections expose 425 detailed sliders. Paired targets share a signed slider, and mirrored limbs and face features have separate left/right corrections. Select a preset to reset the detailed adjustments. The Reset detailed adjustments button keeps the main sliders and current pose. Human resets the shape without clearing the pose. The pose Reset button keeps the shape. Save project stores the slider values, pose, accessories and print settings.

**Human scale** sets the height of the original standing body. At 32 mm, the presets range from about 24 mm to 36 mm. Check the standing height shown under Print settings before exporting. Posing changes the final bounding box. A base and accessories can also change the overall height.

These presets use blended human anatomy and pointed ears. They do not include equipment or separate creature sculpts. Check extreme combinations for intersections, especially around bent joints, and inspect thin ears in your slicer.

The CC0 shape pack ships with Git. Only maintainers rebuilding it need Python with NumPy and internet access. Run `./build-shapes` from the project root to regenerate `vendor/bundled/shapes-v2.bin`. Source targets are cached under vendor/shape-source by upstream revision. The separate compressed detail pack contains 648 independent targets, including adult-neutral breast size/firmness and facial expression units averaged across the three upstream variants. The hundreds of age, gender, weight, height and muscle combination targets are inputs to MakeHuman’s macro system and are not individual sliders. To rebuild the detail pack, obtain the pinned MakeHuman source revision named in build-shapes and run `./build-detail-shapes /path/to/makehuman/data` with NumPy. Both packs ship in Git. Restart the server after updating to allow the new detail-shapes.js module.

## Dependencies and credits

- [Mannequin.js](https://github.com/boytchev/mannequin.js), Pavel Boytchev, GPL-3.0 (5.2.3).
- [Three.js](https://github.com/mrdoob/three.js), MIT (r170).
- [CesiumMan](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CesiumMan), © 2017 Cesium, CC BY 4.0. The Cesium logo is a Cesium mark. The studio displays neutral material, without the texture. Original model attribution is downloaded alongside the model in vendor/CesiumMan.md.
- [MakeHuman](https://github.com/makehumancommunity/makehuman), base mesh, skeleton, weights and [morph targets](https://github.com/makehumancommunity/makehuman/tree/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data/targets), CC0 (Data Collection AB, Joel Palmius and Jonas Hauquier). The bundled weighted GLB is built from the original body and eye geometry without construction helper meshes.
- Blender, GPL.

## Browser regression test

With the app running locally, run `node tests/drag.cjs`, `node tests/shapes.cjs` and `node tests/equipment.cjs` in an environment with Playwright and Chromium installed. Run `node tests/detail-shapes.cjs` to verify target coverage and unique sliders without a browser. This optional developer test suite exercises mannequin and MakeHuman dragging, axis locks, camera orbit, pose save/reload and STL export. It is independent of the Debian runtime dependencies. Run `node tests/catalog.cjs` to exercise every built-in equipment item, both hands, shape changes and project/STL roundtrips. Run `node tests/presets.cjs` to verify anatomical presets, limits, grip retention and save/reload. Run `node tests/rotations.cjs` for figure-relative offsets, dimensions and quaternion rotations at ±90°, posed joints, saved transforms and legacy project conversion. Run `node tests/surface-detail.cjs` to check subdivision counts, garment closure, geometric folds, preview/export agreement and detail setting roundtrips. Set `PLAYWRIGHT_MODULE`, `CHROME_BIN` and `POSER_URL` if using a non-default test environment.

Run `node tests/skins.cjs` for skin catalog coverage, material maps, UVs, morphs, detail previews, unchanged STL geometry and saved appearance. Run `node tests/hair.cjs` to exercise hairstyles, replacement, morphs, and project/STL roundtrips. Run `node tests/community-equipment.cjs` to exercise the bundled community assets, rigid imports, shape changes, pose and STL/project roundtrips. For the standalone geometry check with Node 24+, link `vendor/three` as `node_modules/three` and run `node tests/community-geometry.mjs`.

Run `node tests/equipment-library.cjs` against a test server started with a temporary `--equipment-dir` to verify saving, pose-independent placement and optional grips, export/import and deletion. Run `./tests/equipment-library-api` for storage persistence and HTTP validation.

Run `node tests/equipment-mirror.cjs` against a test server with a temporary equipment directory to verify opposite-hand library reuse, move/copy, pose independence, winding, and project roundtrips.

Run `node tests/neck-blend.mjs` with Blender installed to check the actual MakeHuman cap, HTTP blending, watertight output, unchanged distant vertices and disjoint-head rejection.

Run `node tests/replacement-anchor.mjs` to verify morph-relative head placement and pose retention.

Run `./tests/service` as a non-root user to test the service lifecycle without modifying system files.


Run `node tests/meshopt.cjs [optional-rigged-compressed.glb]` with the app running to test a generated Meshopt-compressed rig, project reload, STL export and GLB equipment/head imports. Pass a local GLB path to repeat the checks on an external model.

Run `node tests/glb-relief.cjs [optional-textured-rigged.glb]` with the app running to check material retention, clay mode, actual displacement, preview/STL agreement and project roundtrip.
