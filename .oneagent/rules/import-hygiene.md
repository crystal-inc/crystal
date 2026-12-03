---
name: "Import & re-export hygiene"
description: "Import ownership, value/type imports, and module boundaries"
globs: "**/*.{ts,tsx}"
applyTo: "**/*.{ts,tsx}"
paths:
  - "**/*.{ts,tsx}"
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

## 2. Import directly from the owning module

Within a workspace, import from the module that defines the symbol. Do not introduce local barrels, compatibility barrels, or forwarding files solely to shorten import paths. Across workspaces (apps and packages), use the owning package's supported public API rather than a local re-export.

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

A package's declared public entry points may export its own modules to define its supported API. Consumers use those entry points or documented subpath exports; imports within the package go directly to the defining module. Public entry points must not forward another workspace's symbols.

## 3. Placement — reuse down, never generalize up

A thing lives in the package whose concern it is. A lower-layer package holds only what that layer owns. A higher-layer package that needs something similar **reuses** the lower-layer thing and **extends or overrides it locally** for its own needs.

Two things we never do:

- Store a thing that only a higher layer uses in a lower layer — a higher-layer-only concern does not move down just to be shared.
- Over-generalize a lower-layer thing so it straddles both layers — a lower-layer thing is never reshaped to also serve a higher layer.

Dependencies flow one way (higher layer → lower layer), so the lower layer never bends to a higher layer's concern. When a higher layer needs a variant, it builds that variant in its own layer, on top of the reused base.
