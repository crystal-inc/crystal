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

## Verify search readiness

With the dev server running (or a production bundle served locally):

```bash
pnpm --filter landing verify:seo http://localhost:3002
```

The check requests real HTML and checks canonical URLs, social metadata,
initial product content, WebSite data, robots.txt, sitemap.xml, excluded editor
snapshots, and a real 404. Pass the production origin after deployment as well.

The SEO audit and remaining launch work are in [SEO-AUDIT.md](./SEO-AUDIT.md).
In Umami, `waitlist_signup_success` counts API responses that create a new
subscriber (201); `waitlist_signup_existing` records returning subscribers (200).
Never send form email addresses to analytics.
