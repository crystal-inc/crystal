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
