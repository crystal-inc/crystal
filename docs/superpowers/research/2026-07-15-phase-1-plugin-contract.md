# Phase 1 plugin contract research

Checked: 2026-07-15. Sources were re-opened during implementation; this record contains only facts that affect the Glaze contract.

## Current host behaviour that affects the contract

- [Figma manifest](https://developers.figma.com/docs/plugins/manifest/): a plugin has a host-assigned `id`, a local `main` file, an optional local `ui` file, and manifest-declared network patterns. Figma's network restriction covers plugin requests and the directly framed website origin, but does not recursively restrict every resource loaded by that website.
- [Figma plugin UI](https://developers.figma.com/docs/plugins/creating-ui/): the UI is HTML displayed in an iframe and communicates with plugin code by messages. A local UI that has not navigated elsewhere has a null origin.
- [Penpot plugin guide](https://help.penpot.app/plugins/getting-started/): the current manifest format is version 2, names a reachable code file, declares a closed permission vocabulary, and executes separately from Penpot in an iframe through messages.
- [Penpot installation](https://help.penpot.app/user-guide/plugins-integrations/): users install from a manifest URL or hub, each user installs independently, and an update that adds permissions requires a new user decision.
- [VS Code web extensions](https://code.visualstudio.com/api/extension-guides/web-extensions): browser extensions execute in a Web Worker host without Node APIs, module loading, child processes, or direct workspace filesystem access; the extension is bundled into one entry and communicates through host APIs.
- [Chrome permissions](https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions): declaring authority and granting it are separate concerns. Host access is scoped by URL match patterns; optional permissions may be requested at runtime and permission changes can produce user warnings.

## Decisions supported by those facts

- Glaze owns a stable manifest `id`; display names are not identities and cannot safely merge offline installations.
- `main` and optional `ui` are artifact-relative POSIX paths, never runtime URLs. An HTTPS URL is only an explicit installation source; execution always uses the validated, persisted byte snapshot.
- Network access is a separate permission whose grant is narrowed to exact origins. Declaration is necessary but never sufficient: policy/user consent supplies the effective grant.
- UI and worker RPC use versioned messages and opaque handles. Neither side receives engine or backend objects.
- Permission additions during an update are presented as a delta and require confirmation before activation.
- Artifact publisher/signature state starts as explicitly `Unverified`; the product does not infer trust from HTTPS or a source label.

## Ownership audit

| Concern | Canonical owner | Explicitly not owned by `plugin-runtime` |
| --- | --- | --- |
| Neutral document reads/writes and operation IR | `@glaze/universal-plugin` | No duplicate node, paint, layout, variable, or backend operation model |
| Figma/Penpot facades and projection loss | `@glaze/universal-plugin` | No duplicate compatibility facade |
| Glaze/Figma/Penpot backend routing | `@glaze/universal-plugin` and host adapters | No engine or backend-specific types in RPC |
| Validated artifact, manifest, digest, install catalog | `@glaze/plugin-runtime` | Host UI does not parse ZIPs or reinterpret source URLs |
| Permission registry and RPC authorization vocabulary | `@glaze/plugin-runtime` | UI components do not invent permission semantics |
| Versioned RPC lifecycle and VM execution port | `@glaze/plugin-runtime` | Phase 1 has no evaluator or sandbox implementation |
| Durable web/native storage adapter | Web/native applications implementing runtime ports | Runtime contracts contain no browser/Tauri persistence dependency |
| Plugin manager and running-window presentation | Web/native applications | Runtime package contains no product UI state |

## Archive parser selection

[`fflate` 0.8.3](https://github.com/101arrowz/fflate) is the single selected DEFLATE implementation. Glaze reads the central directory itself so duplicate raw names and local/central metadata conflicts remain observable before extraction. For DEFLATE, Glaze supplies `fflate` a caller-owned buffer of `declaredSize + 1`; the library's documented `out` contract truncates instead of growing that buffer. The one-byte probe distinguishes exact output from a forged undersized declaration while bounding allocation before decompression. The malicious-fixture suite also proves stored/deflated entries, data descriptors, forged sizes, Unicode-normalized duplicates, entry types, CRC, and every configured ceiling. `JSZip` remains confined to the existing Figma import feature and is not a plugin-package parser.

## Install-store decisions

- The content address is SHA-256 of the exact `.glaze-plugin` bytes that are persisted and later launched. Provenance never substitutes for those bytes.
- An integrity digest cannot cover the ZIP containing that same digest without a circular definition. Optional author integrity is therefore a complete path-to-SHA-256 map for every non-manifest artifact file; `/manifest.json` is excluded by definition and missing/extra paths fail closed.
- The web adapter uses one IndexedDB transaction to persist the candidate, switch the active digest, and remove the prior snapshot. Every read re-hashes and re-parses persisted bytes.
- The native adapter stores the same catalog version and content-addressed shape in app data. [`atomic-write-file` 0.3.0](https://docs.rs/atomic-write-file/latest/atomic_write_file/) is the one cross-platform atomic replace implementation; Glaze syncs bytes before commit and the containing directory on Unix. Native reads reject non-regular artifact paths and never follow symlinks.

## Neutral text replacement

Rechecked 2026-07-15 against current host documentation:

- [Figma `TextNode.characters`](https://developers.figma.com/docs/plugins/api/properties/TextNode-characters/) is a writable string, requires the font to be loaded, and explicitly resets character-range styles when assigned.
- [Figma `loadFontAsync`](https://developers.figma.com/docs/plugins/api/properties/figma-loadfontasync/) is required before any text mutation that may change rendering.
- [Figma's text guide](https://developers.figma.com/docs/plugins/working-with-text/) requires every font already used by a mixed-font node to be loaded before assigning `characters`; `getRangeAllFontNames(0, characters.length)` is the documented enumeration path.
- [Penpot `Text`](https://penpot-plugins-api-doc.pages.dev/interfaces/Text) exposes writable `characters` directly.

The neutral operation is therefore one explicit full plain-text replacement, not a scalar patch and not a styled-range editor. Every host reports structured-range loss. The Figma adapter enumerates and de-duplicates the node's current range fonts, loads all of them, and assigns characters only after every load succeeds. There is no single-font fallback and no alternate direct-assignment path.

## Image writes

Rechecked 2026-07-15 against the current host APIs and the existing Glaze image-node contract:

- [Figma `ImagePaint`](https://developers.figma.com/docs/plugins/api/Paint/) carries a stable `imageHash`, `scaleMode` (`FILL`, `FIT`, `CROP`, or `TILE`), optional 2×3 `imageTransform`, optional `scalingFactor`, and the seven optional `ImageFilters` values. Figma represents a bitmap applied to an arbitrary shape as an image paint, not as a separate image node.
- [Figma `Image`](https://developers.figma.com/docs/plugins/api/Image/) is the content-addressed byte handle behind that paint. The paint stores its hash rather than embedding bytes.
- [Penpot `Fill`](https://doc.plugins.penpot.app/interfaces/Fill) stores an image as a `fillImage: ImageData` object.
- [Penpot `ImageData`](https://doc.plugins.penpot.app/types/ImageData) is the complete media object, including dimensions and byte access. The current public API creates one through `uploadMediaData` / `uploadMediaUrl`; it does not expose a lookup that can reconstruct `ImageData` from an arbitrary stable id.

The neutral paint therefore owns one content handle plus the exact paint rendering fields. Figma and Glaze can round-trip that value; Penpot outbound conversion is typed unavailable until the host supplies an explicit media-object registry boundary. It never guesses, re-uploads an unknown id, or stores a host object in neutral IR.

Image-node adjustment is a separate partial operation from whole-fill replacement. This matches Glaze's dedicated image-node component while the Figma adapter deliberately projects it onto the node's first image paint. A patch can change fit, adjustments, crop, or tile scale independently and uses `null` only as an explicit clear. Figma's image-paint `FILL` means aspect-preserving cover, so the Glaze image-node `fit: 'fill'` stretch mode is rejected rather than approximated. Penpot exposes no equivalent adjustment/crop/tile surface and remains typed unavailable.

This Phase 1 operation work does not reinterpret the separately deferred Glaze image-fill renderer. The existing dedicated image-node renderer remains the visual path for Glaze image nodes; capability metadata in this phase describes the document-operation mapping audited here.

## Flex auto-layout writes

Rechecked 2026-07-15 against the current official host APIs and the canonical Glaze solver/model:

- [Figma `layoutMode`](https://developers.figma.com/docs/plugins/api/FrameNode/) enables horizontal or vertical auto layout. The same frame surface exposes per-side padding, `itemSpacing`, reverse z-index, primary/counter alignment, and fixed/auto sizing. Physical `layoutSizingHorizontal` / `layoutSizingVertical` are the current writable `FIXED | HUG | FILL` shorthands for both containers and children.
- [Figma `primaryAxisAlignItems`](https://developers.figma.com/docs/plugins/api/properties/nodes-primaryaxisalignitems/) supports only min, center, max, and space-between. It has no space-around or space-evenly value.
- [Figma `layoutGrow`](https://developers.figma.com/docs/plugins/api/properties/nodes-layoutgrow/) currently accepts only 0 or 1. `layoutPositioning`, min/max dimensions, and physical sizing cover the remaining Glaze child fields.
- Figma's current sizing contract restricts `HUG` to text nodes and frames that already own auto layout. A generic shape child therefore receives typed unavailability for `HUG`; the adapter does not wait for an untyped native setter failure.
- [Penpot `FlexLayout`](https://doc.plugins.penpot.app/interfaces/FlexLayout) is created on a board with `addFlexLayout()` and exposes direction, justify/align, row/column gaps, per-side padding, and physical sizing. The current public surface also exposes wrapping and reverse flow, which are different concepts from Glaze's no-wrap flow and reverse paint order and are not conflated.
- [Penpot `LayoutChildProperties`](https://doc.plugins.penpot.app/interfaces/LayoutChildProperties) exposes absolute positioning, physical sizing, align-self, margins, z-index, and physical min/max fields. It has no numeric flex-grow weight.

The neutral contract is the existing Glaze no-wrap model, expressed structurally in the SDK without importing engine types. Container and child writes are distinct full-value operations. Container fields are mode, primary/cross alignment, four paddings, one main-axis gap, reverse z-index, and physical width/height fixed-or-hug sizing. Child fields are primary/cross fixed/hug/fill sizing, absolute positioning, optional primary grow, and physical min/max constraints.

Adapters map only exact values. Figma rejects space-around/space-evenly and any grow other than 1; Penpot rejects baseline, reverse-z, and any grow other than 1. Target-dependent invalid combinations (for example a container operation on a non-frame/non-board, or child sizing without an auto-layout parent) are typed unavailable. There is no closest-alignment substitution, wrap emulation, flow reversal, alternate write path, or host object in neutral IR.

Enabling host auto layout can synchronously reflow descendants, and Penpot's `addFlexLayout()` creates a removable layout object. Immediate-host transaction checkpoints therefore own those indirect effects: Figma snapshots the complete affected subtree, while Penpot restores the existing layout object or calls its native `remove()` when the transaction introduced it. Rollback does not assign through readonly host properties or leave a newly created layout behind.

## Variable and token authoring

Rechecked 2026-07-15 against current official APIs and the canonical Glaze stable-ID store:

- Figma exposes document-global `createVariableCollection(name)` and `createVariable(name, collection, resolvedType)`. A new collection owns a host-generated stable ID and a default mode; `Variable.setValueForMode(defaultModeId, value)` writes the initial value. The current common literal types reached by the golden operation are `FLOAT` and `COLOR`.
- Figma's overload taking a collection ID is deprecated. The adapter keeps and passes the collection object produced in the same action; it does not look it up by name or use the deprecated overload.
- Penpot exposes `library.local.tokens: TokenCatalog`, `TokenCatalog.addSet({name})`, and `TokenSet.addToken({type,name,value})`. Token sets and tokens receive host-generated stable internal IDs. Token values are source strings; the exact common golden subset is `number` and `color` literals.
- Penpot requires unique token names inside one set and applies tokens by name across active sets. The neutral create route therefore never merges or resolves sets by name: it carries an action-scoped set ref, and each adapter passes the returned set object directly to the variable create operation.
- Glaze's canonical `VariableStore` persists stable IDs and source-string values. The Glaze host boundary, not guest code, allocates the real set/variable IDs with the project generators before calling the existing workspace variable actions.

The neutral family is deliberately creation-only for this golden-probed slice: `create-variable-set` followed by `create-variable` with an initial finite number or validated CSS hex color. Refs are opaque and action-scoped; persisted IDs always come from the host. Rename, removal, modes/themes, aliases/references, binding, and additional token types remain unavailable until each gets its own exact operation and runtime probe. There is no name-based upsert, default-set lookup, deprecated-ID overload, or cross-host ID fabrication.

## Document plugin data

Rechecked 2026-07-15 against current Figma and Penpot plugin-data contracts:

- Both hosts expose private `get/setPluginData` and public `get/setSharedPluginData` on document entities. An empty string removes an entry. Figma limits one private (`pluginId + key + value`) or shared (`namespace + key + value`) entry to 100 kB; Glaze adopts the same deterministic UTF-8 ceiling for the neutral contract.
- Private data is scoped by the running installed plugin identity. Guest payloads contain only target/key/value; they can never select `pluginId`. Shared data is a separate operation and permission, and its namespace is validated explicitly rather than inferred as private authority.
- Figma requires a shared namespace of at least three alphanumeric characters. The neutral namespace is the stricter portable identifier `^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$`; keys are non-empty bounded strings without NUL and values are strings.

Glaze owns one canonical schema-1 plugin-data map keyed by target, visibility scope, injected plugin identity or validated namespace, and key. Writes participate in the workspace atomic action/undo stream, emit the ordinary document observer change, and target deletion cascades the target-owned entries. Missing plugin-data storage is a typed schema failure, never absence-as-empty. No development-data migration or repair route is introduced.
