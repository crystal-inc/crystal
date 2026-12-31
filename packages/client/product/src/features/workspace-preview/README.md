# workspace-preview

The image on a workspace card. It is **not** a screenshot of the editor. It is a
second, offscreen bake of the document through the same Rust/Skia render-core,
whose JPEG output is cached. The picture is the result; the renderer is what
produces it.

## The path a preview takes

```
editor open
  └─ subscribeRevision ──► scheduler          cheap: one revision string per Yjs transaction
                             │                no I/O, no serialization
   editor hidden + 20s idle, │
       or the editor is left │
                             ▼
                        captureCheckpoint()   revision + first page id, and for a hosted file
                             │                its full Yjs update bytes
                             ▼
                    generator (CAS)           aim the manifest at this revision, take a lease
                             │
                             ▼
                    renderer (offscreen)      document → register resources → delta → export
                             │
                             ▼
                     JPEG ──► CustomValueStore + manifest reference
                             │
                             ▼
                    card: manifest → bytes → object URL → <img>
```

**A bake never runs while the editor is on screen.** It serializes, rebuilds
and renders the whole document on the editor's own thread (measured on a
12.5k-node file at 0.6–12.7 s per bake, repeated every 20–60 s of editing), and
the card it feeds is only seen outside the editor. `connectWorkspacePreviewLifecycle`
therefore allows a scheduled capture only while the document is `hidden`; leaving
the editor (`pagehide`, unmount) still flushes the final state. A session that
ends without either (a crash, a killed process) leaves the card at the last
state captured, until the file is next left or hidden.

**Observation is deliberately cheap.** The document moves on every keystroke and
every auto-layout frame, so the scheduler receives `doc.getRevision()` (a hash
of a Yjs snapshot, flat in document size) and does nothing but reset a timer.
Serializing there is what made this cost a frame per keystroke; see the revision
contract in the `@repo/workspace` README.

**The bake renders a scene, not pixels.** `WebWorkspacePreviewRenderer`:

1. It takes the document to draw. A local file is drawn from its live document,
   borrowed for the bake: only committed content is read, never the editor's
   viewport, gestures or selection, and nothing is written. The bake holds for
   one revision; a picture whose document moved meanwhile is dropped. A repaired
   card and a closed editor's last picture are asked for once, so when the
   document moved they are drawn again from a detached copy. A hosted file is
   always drawn from one: `WorkspaceDoc.createEphemeralFromSnapshot(...)`
   rebuilds a throwaway document from the captured bytes.
2. It allocates its OWN offscreen canvas and render-core instance. The editor's
   renderer owns the on-screen surface and its scene mirror; borrowing it would
   mean overwriting what is on screen.
3. Resources are registered into that instance, the page is serialized as one
   bulk delta, and `exportRegion` bakes it with a camera derived from
   `getVisibleContentBounds`: the page's own painted extent, so the same
   document always frames identically.

## Why resources are collected

Because step 3 renders the document model. A text node is a run of glyphs with
typeface marks, not baked pixels, so render-core needs the actual **font bytes**
to shape and rasterize them: without them it falls back to a bundled face and
the card shows the wrong typography. An image fill carries only an `imageHash`;
the bytes live in the document's registry and must be registered or the fill
draws as a placeholder.

So `collectPreviewResources` is not about the picture. It is about what ends up
in it.

- **Images are required.** A preview that silently substitutes a missing bitmap
  misrepresents the document, so a missing asset fails the bake.
- **Fonts are optional.** A bundled fallback is degraded but honest output.
- **The document's own fonts win.** A document was laid out with the binary it
  carries; a same-tuple face registered by whatever else is running is not
  guaranteed to be that binary.
- Making an absent face resident goes through the editor's
  `ensureDocumentFontsResident`, which is cache-first. A second copy of that
  strategy would re-fetch faces already in IndexedDB.

## Host capability

Baking needs a renderer that is not the one driving the screen, which is why the
offscreen renderer allocates its own detached canvas. Every host that runs the
product in a webview can use it, the Tauri application included: its build
prepares the same WASM artifact.

`createRenderer()` may still return `null`, for a host with genuinely no WebGL.
The provider then publishes a runtime with no generator, the editor skips the
revision plumbing entirely, and previews baked elsewhere still load and display.
See `generation/previewRenderer.ts`.

## Where this is heading

Local baking is one implementation of a port, not the destination.
`WorkspacePreviewRepository` is the boundary; `LocalWorkspacePreviewRepository`
is the local-first adapter. The remote path is already wired: a
`ThumbnailReference` is an opaque string, `useWorkspacePreview` skips
`readAsset` entirely for an `https:` reference, and the URL registry passes it
through as an image source with no blob and no object URL. A server-backed
adapter therefore needs no client change: the manifest returns a URL and the
card renders it, with no local bake at all.

## Correctness under concurrent tabs

Every capture goes through a compare-and-set on a durable manifest:
`markStale` aims it at a revision, `beginGeneration` issues a lease only for the
manifest's current target, and `commitGeneration` refuses a lease that has been
superseded. Two tabs therefore never both bake, and a slow bake can never
overwrite a newer one. Reads are pure (an expired lease is normalized in memory,
never written back), so a collection screen cannot invalidate itself.
