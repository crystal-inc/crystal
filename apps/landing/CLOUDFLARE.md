## Validate the Cloudflare build

From the repository root:

```bash
pnpm verify:landing-deploy
pnpm --filter=landing check:vinext
pnpm --filter=landing build:vinext
pnpm --filter=landing verify:cloudflare:built
pnpm --filter=landing exec wrangler deploy --dry-run --config dist/server/wrangler.json
```

These commands validate the production bundle locally. The dry run does not publish it.

## One-time production setup

Production is the `crystal-landing` Cloudflare Worker on the Custom Domain `crystal.design`.

1. Confirm that `crystal.design` is an active zone in the intended Cloudflare account.
2. Confirm that the apex hostname has no conflicting CNAME. Do not remove any unrelated DNS record; migrate an existing apex record only when the landing is ready to become the origin.
3. In D1, create a database named `crystal-waitlist` in Western Europe and copy its Database ID into `wrangler.jsonc`.
4. Create a Cloudflare API token with Workers Scripts, Workers Routes, and D1 edit access, restricted to the account and the `crystal.design` zone.
5. In GitHub, create the `production` environment and add `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` as environment secrets.
6. Merge the deployment configuration to `main`, then run **Landing CI and deployment** from `main` in GitHub Actions. After validation passes, the workflow applies D1 migrations and creates or updates the Worker. Cloudflare attaches `crystal.design`, provisions its DNS record, and issues TLS.

The D1 Database ID is a non-secret resource identifier and belongs in `wrangler.jsonc`. Do not store the Cloudflare token or account ID in repository files. Pull requests build and validate without any production credentials and do not publish preview Workers.

## Crystal download attribution

The public backend address (`API_PUBLIC_ORIGIN`) is set in `wrangler.jsonc`.
In Cloudflare, open **Workers & Pages → crystal-landing → Settings → Variables and Secrets**
and add `LANDING_API_KEY` as a Secret. Use the same value as in
`/etc/crystal/api.env` on OVH. The existing GitHub deployment credentials only
authenticate the deploy. For local testing, override `API_PUBLIC_ORIGIN` and set
a test `LANDING_API_KEY` in your local Worker bindings.

Deploy the backend with `POST /auth/product-invites/public/download`
and deploy the Worker together before sending invite emails with download
receipts. The Worker sends an invite receipt to Crystal only after someone
clicks an installer. Loading the page or previewing the email link leaves
invite status unchanged. Installer links go directly to GitHub.

To enable optional PostHog analytics, set `ANALYTICS_POSTHOG_HOST` to the
project's ingestion host (for the EU project, `https://eu.i.posthog.com`) and
`ANALYTICS_POSTHOG_TOKEN` to its project capture token. The Worker captures
the first visible pageview and explicit download clicks using a random ID
for that page. Clicks include installer architecture and an aggregate source.
PostHog receives no invitation receipts, email addresses, notes, or URLs.
