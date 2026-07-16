---
name: "Import & re-export hygiene"
description: "Two common mistakes to avoid when writing imports"
globs: "**/*.{ts,tsx}"
applyTo: "**/*.{ts,tsx}"
---

# Import & re-export hygiene

## 1. Merge value and type imports from the same module

```ts
// BAD
import { foo } from './m';
import type { Foo } from './m';

// GOOD
import { foo, type Foo } from './m';
```

Same rule for `export` statements.

## 2. Never re-export symbols from another workspace

This applies to **every** workspace (apps and packages). A workspace must not create a file whose job is to forward a symbol from a different `@repo/*` package just to shorten imports or act as a local alias. Import directly from the owning package at the callsite.

```ts
// BAD — any file in workspace A that just forwards a symbol from workspace B
import { SceneGraph } from '@repo/engine/scene';
export { SceneGraph };
```

```ts
// BAD — importing through such a bridge
import { SceneGraph } from '@/shared/engine';

// GOOD — import directly from the owning package
import { SceneGraph } from '@repo/engine/scene';
```

Only exception: a package's own public API barrel (its top-level `index.ts` re-exporting its own internal modules). That's the package defining its surface, not bridging another workspace.

## 3. Placement — reuse down, never generalize up

A thing lives in the package whose concern it is. A lower-layer package holds only what that layer owns. A higher-layer package that needs something similar **reuses** the lower-layer thing and **extends or overrides it locally** for its own needs.

Two things we never do:

- Store a thing that only a higher layer uses in a lower layer — a higher-layer-only concern does not move down just to be shared.
- Over-generalize a lower-layer thing so it straddles both layers — a lower-layer thing is never reshaped to also serve a higher layer.

Dependencies flow one way (higher layer → lower layer), so the lower layer never bends to a higher layer's concern. When a higher layer needs a variant, it builds that variant in its own layer, on top of the reused base.
