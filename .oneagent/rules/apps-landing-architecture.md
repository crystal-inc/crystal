---
name: "landing architecture"
description: "Architecture and API docs for landing"
globs: "apps/landing/**"
applyTo: "apps/landing/**"
---

# Crystal Landing

## Run locally

From the repository root:

```bash
pnpm web:landing
```

The app runs at `http://localhost:3002`.

## Configure the waitlist API

The API uses the Cloudflare D1 binding `WAITLIST_DB`. Create the production
database once, put its ID in `wrangler.jsonc`, and apply its migrations:

```bash
pnpm --filter=landing exec wrangler d1 migrations apply crystal-waitlist --remote --config wrangler.jsonc
```

`pnpm web:landing` uses Vinext so the same binding is available during local
development. Local D1 data is separate from production data.

## Test the endpoint

```bash
curl -i http://localhost:3002/api/waitlist \
  -H 'content-type: application/json' \
  --data '{"email":"designer@example.com"}'
```

A first subscription returns `201`; a retry of the same normalized email returns `200` with the same response body.
