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
3. In Workers & Pages, create a Worker named `crystal-landing` without attaching a domain.
4. In that Worker's settings, add the encrypted secret named `DATABASE_URL` using the production Neon connection string.
5. Create a Cloudflare API token from the `Edit Cloudflare Workers` template and restrict its account and zone resources to the account that owns `crystal.design`.
6. In GitHub, create the `production` environment and add `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` as environment secrets.
7. Merge or push the deployment configuration to `main`. After validation passes, GitHub Actions deploys the Worker and Cloudflare attaches `crystal.design`, provisions its DNS record, and issues TLS.

Do not store the Cloudflare token, account ID, or Neon connection string in repository files. Pull requests build and validate without any production credentials and do not publish preview Workers.
