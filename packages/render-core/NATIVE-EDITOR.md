# Standalone editor prototype on Apple Silicon

For the full Crystal application and the controlled input comparison, use
[the desktop experiment](BLOOD.md#full-macos-client-with-appkit-wheel-preview).
This smaller example omits product features and is unsuitable for claiming a
performance improvement over the desktop application.

This macOS experiment adds a small single-page editor to [the Blood renderer](BLOOD.md).
It runs in an AppKit window with a CAMetalLayer. No WKWebView, Tauri, Node
or JavaScript engine runs inside the executable.

| Variant      | Editor                                             | Renderer                           |
| ------------ | -------------------------------------------------- | ---------------------------------- |
| A · Original | Crystal desktop with React, TypeScript and Tauri   | Rust with Skia and Metal           |
| B · Hybrid   | Same Crystal desktop                               | Blood v2 with Rust, Skia and Metal |
| C · Native   | Blood session and UI with AppKit and Rust adapters | Same renderer as B                 |

The app lives in `examples/native_editor`. The `native-editor` feature
builds the six editor sources and the renderer into one Blood static library.
It also compiles the window and drawing helpers with ARC. A and B have no
dependency on the editor.

## Run

Use the repository's Rust toolchain, Xcode command line tools and Blood 0.0.30.
From the repository root, set `BLOOD` to an absolute compiler path or put
`blood` on PATH. Cargo runs from the package directory to pick up the pinned toolchain.

```sh
cd packages/render-core
cargo build --release --locked --example native_editor --features native-editor
./target/release/examples/native_editor
```

The default document contains two editable posters. Click a layer or a shape,
drag the selection, or drag its bottom-right handle. Click a value in the
inspector to edit its world coordinates or size. Return commits the value.
Use V for selection, H or held Space for pan, the trackpad for scrolling
and pinch, and Command with the scroll wheel for pointer-centered zoom.
Command-0 fits the document. Command-Z and Shift-Command-Z undo and redo.
All changes are in memory. Closing the window discards them.

## Replay the desktop workload

Generate the [modern-100k fixture](examples/native_editor/fixtures/modern-100k.md)
once with the repository's Node tooling. From the repository root run

```sh
pnpm exec tsx packages/render-core/examples/native_editor/fixtures/export-modern.mts
fixture="$PWD/.local-blood/native3/modern/modern-100k.delta.bin"
app="$PWD/packages/render-core/target/release/examples/native_editor"
"$app" "$fixture"
```

To compare the smaller 10,000-node document used for repeated runs, change the fixture before launching the app.

```sh
pnpm exec tsx packages/render-core/examples/native_editor/fixtures/export-modern.mts .local-blood/native3/10k/modern modern-10k
fixture="$PWD/.local-blood/native3/10k/modern/modern-10k.delta.bin"
```

For unattended replay use

```sh
CRYSTAL_NATIVE_REPORT="$PWD/.local-blood/native3/receipts.json" "$app" "$fixture"
```

Replay uses the full 1440 × 870 point surface behind the panels. The ordinary
interactive window insets the surface between its panels. Check the logged
backing scale against the reference before comparing timings. The app waits
for a presented scene, centers the world point (120, 220), then replays
360 pixel wheel events at each of 100%, 10% and 2% zoom and two 270-event
zoom legs. The second zoom leg continues from the first. Each tick requests
the desktop driver's 16 ms post-dispatch pause. Event delivery and coalescing
differ between AppKit and WebKit. Logs include the exact camera before
rounding the final screen offset to a backing pixel.

The JSON contains one row per replay input. Phases 1 to 5 follow the order
above. Phase 0 contains setup and settle commits. A latency sample requires
a matching input sequence with a Metal presentation timestamp. Subtract
`input_ms` from `displayed_ms` on that row. Unchanged, merged, superseded
and unsupported inputs carry no latency sample. A gap between receipts
can include many unticketed presentations.

For a separate visual check, set `CRYSTAL_NATIVE_STILL` to an output path.
The app writes a settled RGBA canvas snapshot and logs its pixel dimensions.
Avoid snapshots and window recording during timing runs.

Run the existing desktop canvas performance rig with `CRYSTAL_PERF_REOPEN=1`
in A and B. Use the same zoom revision and the same screen. Confirm the
reopened document shows artwork and matches the fixture counts (10,000 nodes and 119 roots, or 100,000 nodes and 1,019 roots). Compare
the calibrated `displayedInputP95Ms` intervals and coverage with C. The
desktop probe starts at DOM input and C timestamps entry to the AppKit
scroll handler. The comparison covers different application paths. The
native fixture is preprojected and omits the desktop workspace load.

## Implementation boundary

Blood owns the session, camera, tool state, axis-aligned picking and edits,
history, panel layout, command hit regions and drawing order. Objective-C
forwards events, maps wheel units, hosts the text field, draws primitives
and manages the window and layer. Rust loads the document and resources,
provides stable node storage, publishes geometry modifiers, and sends the same
absolute camera to the fast presentation mailbox and the ordered frame stream.
The render thread retains its Skia and Metal bindings. A separate consumer
resolves presentation tickets so the input handler never waits for a drawable.

Use translation-only fixtures for editing. Hit regions use bounding boxes
and ignore clipping and path interiors. A resized parent keeps its children's
local geometry. Instances are single selectable nodes. The prototype omits
persistence, workspace synchronization, rich text editing and the full set of
Crystal tools. The fixture exporter runs separately from the native app.
