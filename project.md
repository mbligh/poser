# Poser project

Goal: approachable self-hosted miniature editor for existing sculpt libraries, with joint posing, interchangeable parts, and printable geometry. The UI should make basic rigging and posing accessible without needing to learn Blender.

## Current prototype

Static Three.js frontend with MakeHuman anatomical as the default and sole built-in character choice. Mannequin.js procedural figures and CesiumMan remain supported for previously saved projects. Imported rigged GLB models are still supported. Git includes the MakeHuman GLB under vendor/bundled so existing installations receive it on pull. The optional ./setup --rebuild-makehuman command regenerates it with Blender from CC0 geometry and original weights. Generic skinned GLB import, body-part and bone-segment selection, forward kinematic rotation about the selected pivot, local axis locking, mannequin knee/elbow hinge and ankle turn, upper-arm X limits of ±45° and Y and Z limits of ±90° and ±45° on all three Head axes, ±45° on all three axes of Hips and ±90° on both individual hip joints, ±45° on all three MakeHuman Waist axes, ±45° on lower-leg X and Y and −135° to 0° on Z for MakeHuman and CesiumMan, and optional parent-joint screen-space IK in automatic mode, pose presets for MakeHuman and legacy mannequins, rigid STL attachment and local project JSON import/export. Binary STL export bakes the current pose, scales to millimetres, adds an optional round base and rotates to Z-up. Python standard-library HTTP server offers optional headless Blender voxel remeshing. No database for this local-file prototype. Trusted LAN deployment on Debian 13. The server disables browser storage for application files and requires revalidation of bundled character assets so updates take effect on reload.

Sliders, drag and IK updates, pose presets and project loading share rotation limits. Ready, Stride and Wave use HM08-specific joint rotations for the anatomical model, retain body shape and equipment, and preserve finger rotations on hands with catalog props. Unsupported rigs disable presets with an explanatory tooltip. Hands allow ±90° on every axis. MakeHuman and CesiumMan also constrain chest rotation to ±45°, neck rotation to ±70° on X and ±90° on Y and Z, and forearm rotation to ±90° on Y and −110° to +45° on Z. Forearm X retains its full range.

## Character shapes

MakeHuman has editable Human, Elf, Dwarf, Halfling and Orc presets. Gender, build, muscularity, height, adult age, heroic proportions and pointed ears must remain adjustable without losing pose or attachments. Projects store named slider values and default to the original body when absent.

The offline build-shapes tool packs selected CC0 MakeHuman vertex offsets and skeleton helper averages. The browser blends those targets from the original mesh, with additional procedural stature and shoulder adjustments. It updates local bone translations, rebuilds inverse bind matrices and handles in the rest pose, then restores joint rotations. STL export uses the same modified geometry. The original human defines the print scale, and the UI reports each character’s standing height.

Detailed body shaping keeps the original seven controls above 22 collapsible anatomical sections. The compressed detail pack uses sparse HM08 vertex offsets and pivot averages, with paired directions and mirrored targets grouped into sliders and independent left/right corrections available below them. It covers 648 mapped targets with 425 unique sliders. Combined macro targets remain inputs to the coarse controls, not independent additive sliders. All detail values are saved separately in project JSON; preset selection clears them, and the detail reset retains the main values. The same summed offsets update skin, garment helpers, pivots, pose handles and STL output.

## Equipment

Head, torso, legs, feet, shoulders, back and both hands each accept multiple items. Rigid STL items use an editable joint anchor and local transform. Existing project attachments infer their slot from the joint. Fitted MakeHuman clothing uses the shared skeleton and updates with the shape controls. Save all equipment inside the project and bake it into STL.

The v2 shape pack keeps HM08 helper positions, morphs, nearest skin vertices and tights faces. Shirt, trousers and boots remain visible together for MakeHuman regardless of the active slot. Selecting an equipped garment opens its controls. The trousers waistband sits 83 mm higher on the reference body (about 3.6 inches at six feet). The browser clips helper faces at each garment boundary, shares interpolated vertices across faces and smooths rim normals in the cutting plane. Imported MHCLO and OBJ pairs retain their own edges. It blends skin weights from mapped vertices, offsets the surface and closes open hems with a lining. Body deletion masks, collision handling and garment simulation remain out of scope for this version.

The built-in MakeHuman equipment catalog contains 16 procedural miniature assets. Rigid headwear, shoulder armour, back accessories and held props use rest-space anatomical fitting and editable local transforms. Hand props align to a palm grip frame, with a preset finger curl for each hand; equipping a prop applies this curl and **Grip item** reapplies it on demand. Fitted armour uses the garment helper mesh; the cloak is a procedural skinned drape. Catalog IDs and local transforms roundtrip in project files, without embedding the generated geometry. All items are included in posed STL export. Equipment is decorative geometry with approximate fitting, not collision-aware cloth or physical interaction.

## Next iterations

- STL inspection, connected-component selection and separation.
- Interactive anatomical landmark placement with skeleton templates, automatic weights, and manual correction.
- Improve IK with anatomical joint limits, pinned feet, explicit world-space targets and pose mirroring.
- Preserve fine sculpt detail at export and verify manifoldness, connectivity, minimum thickness and base contact.
- Add reusable user-defined character and accessory libraries and saved presets; consider MongoDB Atlas if shared persistent metadata is needed.
