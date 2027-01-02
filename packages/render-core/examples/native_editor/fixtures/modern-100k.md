# Modern 100K native fixture

Run from the repository root with the installed workspace dependencies.

```sh
pnpm exec tsx packages/render-core/examples/native_editor/fixtures/export-modern.mts
```

An optional directory argument overrides `.local-blood/native3/modern`. The exporter uses the product's `populateModernBench` in a temporary in-memory workspace. The renderer's `DeltaSerializerV2` writes one complete scene, with layout projection and the document's component index. The generated fixture files belong in ignored local storage.

| File                                                | Format                                                                                                                                                                                          |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `modern-100k.delta.bin`                             | Render-core v2, `GLZD`, wire version 17, one `BULK` containing 100,000 parent-before-child UPSERT records. Geometry in the delta uses the render-core convention of parent-relative transforms. |
| `modern-100k.names.tsv`                             | UTF-8, numeric wire ID, tab, layer name, LF. IDs are in ascending order with no header.                                                                                                         |
| `modern-100k.manifest.json`                         | Scene and wire versions, file names, node and root counts, registration arguments, background and camera. File names are relative to the manifest.                                              |
| `sample-profile.jpg`, `bg.png`, `InterVariable.ttf` | Byte copies of the product benchmark resources.                                                                                                                                                 |

Register image IDs 1 and 2 through `register_asset` with `sample-profile.jpg` and `bg.png`, respectively. Register `InterVariable.ttf` through `register_font` with family ID 1, face ID 1, weight 400, style 0 and flags 0. Apply the bulk before the first scene frame. The default light canvas background uses `set_background(0xf8f8f8, 0xd3d3d3, 1)` for a plain background. The manifest uses decimal RGB24 values.

The reference camera uses the A/B performance rig's gesture starting pose, which centers the world point `(120, 220)` on board one. For canvas width `w`, height `h` and scale `s`, the logical screen offset is `(w/2 - 120*s, h/2 - 220*s)`. Render-core and `EditorView` take that offset divided by `s`. The manifest's `x` and `y` are logical screen offsets, while `tx` and `ty` are world translations. At the historical 1440 × 870 points and 100% zoom, both are `(600, 215)`. The 2× DPR is the macOS E2E default. Use the actual backing scale and canvas dimensions when preparing a run. The separate pre-gesture camera recorded by A/B before the rig centers the board was `(6, 82, 1)` in screen units and scale.

For a smaller run, pass the output directory followed by `modern-10k`. This variant has 10,000 authored nodes on 99 boards and uses the same camera and resources. The exported scene and manifest use the `modern-10k` prefix.

The fixture includes every referenced image and scene font. The renderer lays out the fixed-size text with the supplied Inter face at runtime. The export covers the projected render scene, while the app still owns chrome, selection and editing. A/B opens and streams a workspace, so the bulk fixture gives C a different startup workload. Pixel parity and live device settings require verification on the native host.
