# Poser

Self-hosted browser studio for posing figurines and exporting them for 3D printing. Prototype for Debian 13.

## Install and run

```sh
sudo apt install python3 blender git
git clone https://github.com/mbligh/poser.git
cd poser
./setup
./serve --host 0.0.0.0
```

Open http://slagg:8789 on your LAN. Blender is needed to generate the anatomical MakeHuman character and to repair exported meshes. The mannequins, CesiumMan and raw STL export can work without it. Setup downloads pinned and checksummed Three.js, Mannequin.js and CesiumMan assets. No Node.js or database required. The browser uses only local assets after setup. The HTTP server has no authentication and is intended for a trusted LAN only. Do not expose it directly to the internet.

## Use

- Choose a mannequin the rigged anatomical MakeHuman base body (unclothed), or the skinned CesiumMan demonstration model.
- Drag the character surface or gold joint markers to pose. In Automatic mode the solver uses several rotation axes to follow the grabbed point. Choose X, Y or Z to constrain dragging to a local axis (keyboard shortcuts A, X, Y, Z). In Automatic mode right-drag locks X, middle-drag locks Y, and left-drag uses all available axes.
- Enable Move parent joints (IK) to move connected joints, such as shoulder and elbow when dragging a hand. Disable it for individual joint manipulation. Drag the background or Alt-drag anywhere to orbit the camera.
- Click a joint marker or select a named joint in the list to adjust its sliders. Generic imported rigs use local XYZ rotational offsets.
- Try mannequin pose presets or manually adjust each joint. Generic GLB poses are manual.
- Import a rigged GLB with embedded geometry. Import STL accessories and attach them to a selected joint. Adjust position, rotation and size.
- Save or open a JSON project on your computer. Projects include poses, print settings, imported GLB and attached STL data.
- Select a nominal standing figure height, round base dimensions, and export. Bent poses are shorter. STL coordinates use millimetres and Z-up.
- With repair enabled the server runs headless Blender voxel remeshing. Review every output in your slicer for disconnected islands, excessive thinness, lost detail and support requirements. Smaller voxels preserve more detail but take longer.

The prototype does not yet automatically separate or re-rig full STL sculptures, does not provide full-body IK or collision constraints, and does not contain detailed fantasy assets. The CesiumMan sample is low-poly geometry with a rig, useful as a deformation test.

## Dependencies and credits

- [Mannequin.js](https://github.com/boytchev/mannequin.js), Pavel Boytchev, GPL-3.0 (5.2.3).
- [Three.js](https://github.com/mrdoob/three.js), MIT (r170).
- [CesiumMan](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CesiumMan), © 2017 Cesium, CC BY 4.0. The Cesium logo is a Cesium mark. The studio displays neutral material, without the texture. Original model attribution is downloaded alongside the model in vendor/CesiumMan.md.
- [MakeHuman](https://github.com/makehumancommunity/makehuman), base mesh, skeleton and weights, CC0 (Data Collection AB, Joel Palmius and Jonas Hauquier). The setup script builds a weighted GLB from the original body and eye geometry and omits construction helper meshes.
- Blender, GPL.

## Browser regression test

With the app running locally, run `node tests/drag.cjs` in an environment with Playwright and Chromium installed. This optional developer test exercises mannequin and MakeHuman dragging, axis locks, camera orbit, pose save/reload and STL export. It is independent of the Debian runtime dependencies. Set `PLAYWRIGHT_MODULE`, `CHROME_BIN` and `POSER_URL` if using a non-default test environment.
