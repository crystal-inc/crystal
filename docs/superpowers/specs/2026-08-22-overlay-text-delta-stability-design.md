# Overlay Text Delta Stability Design

## Problem

`serializeOverlayDelta.ts` assigns every text node a monotonic fallback content key because its `Y.XmlFragment` cannot be JSON-stringified directly. Consequently, a text ghost or overridden text node is considered changed every time the active overlay is inspected, even when its rendered payload is identical. The serializer sends another full text UPSERT to render-core on every driven frame.

The web renderer absorbs that work in-process. Native pays binary encoding, Tauri IPC, Rust decoding, text layout, and tile invalidation, which makes the same bug substantially more expensive.

## Goals

- Give an unchanged effective text node a stable content key.
- Re-emit text whenever its actual render-core wire payload changes.
- Avoid repeatedly flattening unchanged ghost text.
- Keep overlay diff output equivalent to a bulk serialization.
- Leave committed-graph dirty tracking and recovery semantics unchanged.

## Design

Replace the monotonic text fallback with a serializer-scoped content-key function.

For ordinary nodes, the function keeps the existing deep component key. For text nodes, it replaces the live `Y.XmlFragment` with `flattenTextDoc(...)`, using the same `DeltaWireRegistry.fontIdFor` mapping as the actual encoder. It then serializes the remaining components plus that flattened text payload deterministically. The key therefore reflects the exact text, typography, layout options, font IDs, and all other component data that can affect the emitted UPSERT.

The content-key function owns a `WeakMap<BaseNode, string>`. Live-draft ghosts retain their node object while unchanged, so their flattened text key is computed once. A changed ghost is replaced with a new node object by `LocalScene`; a changed committed node is surfaced through the committed dirty set. Both paths miss or bypass the stale key and are re-emitted.

The cache belongs to one `DeltaSerializerV2` instance because numeric font IDs belong to that serializer's registry. It is discarded on page rebind or serializer disposal.

`snapshotOverlayEmit` receives this key function instead of reading a module-global counter. Hidden entries retain the existing sentinel. Parent identity remains a separate part of `OverlayEmitState`, so reparenting still emits even when content is identical.

## Correctness boundaries

- Two equal keys must describe equal serialized node content under the same registry.
- Text document or formatting changes must produce a different key.
- Transform-only overlays on text must produce a different key when the transform changes and the same key on an unchanged continuation frame.
- Removing, hiding, restoring, or reparenting a text node keeps the current REMOVE/UPSERT/reorder behavior.
- No host-specific branch is added; web and native use the same corrected delta stream.

## Verification constraint

At the user's request, this implementation session will not add or run tests. The handoff will explain how to compare native frame/delta behavior manually after a fresh build.

