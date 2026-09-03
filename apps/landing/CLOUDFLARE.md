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
6. Merge or push the deployment configuration to `main`. After validation passes, GitHub Actions applies D1 migrations, creates or updates the Worker, and Cloudflare attaches `crystal.design`, provisions its DNS record, and issues TLS.

The D1 Database ID is a non-secret resource identifier and belongs in `wrangler.jsonc`. Do not store the Cloudflare token or account ID in repository files. Pull requests build and validate without any production credentials and do not publish preview Workers.
