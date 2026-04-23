---
name: "@repo/shared architecture"
description: "Architecture and API docs for @repo/shared"
globs: "packages/shared/**"
applyTo: "packages/shared/**"
---

# @repo/shared

Small shared utilities used by multiple packages. Zero-dependency TypeScript.

## What's in here

Currently just an id generator with a swappable strategy:

```ts
import { generateId, setIdGenerator } from '@repo/shared/utils/id';
```

`setIdGenerator` lets tests inject a deterministic sequence; production leaves the default incrementing counter.

## When to add something here

If a helper is needed by two or more packages and has no domain or framework baggage, it belongs here. If it's specific to scene graphs, colors, rendering, or the web app, put it in that package instead.

## Testing

```bash
pnpm shared:test
```
