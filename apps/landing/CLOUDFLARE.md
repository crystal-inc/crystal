## Validate the Cloudflare build

From the repository root:

```bash
pnpm verify:landing-deploy
pnpm --filter=landing check:vinext
pnpm --filter=landing build:vinext
pnpm --filter=landing verify:cloudflare:built
pnpm --filter=landing exec cf deploy --prebuilt --dry-run
```

These commands validate the production bundle locally. The dry run does not publish it.

The Worker is configured in `cloudflare.config.ts`. The Cloudflare Vite plugin builds it into `.cloudflare/output/`, and the `cf` CLI deploys that output (`cf deploy --prebuilt`). Wrangler does not read this configuration and refuses to deploy the output.

## One-time production setup

Production is the `crystal-landing` Cloudflare Worker on the Custom Domain `crystal.design`.

1. Confirm that `crystal.design` is an active zone in the intended Cloudflare account.
2. Confirm that the apex hostname has no conflicting CNAME. Do not remove any unrelated DNS record; migrate an existing apex record only when the landing is ready to become the origin.
3. Create a Cloudflare API token with Workers Scripts, Workers Routes and D1 edit access, restricted to the account and the `crystal.design` zone.
4. In GitHub, create the `production` environment and add `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` as environment secrets.
5. Merge the deployment configuration to `main`, then run **Landing CI and deployment** from `main` in GitHub Actions. After validation passes, the workflow migrates the waitlist database and creates or updates the Worker. Cloudflare attaches `crystal.design`, provisions its DNS record, and issues TLS.

Do not store the Cloudflare token or account ID in repository files. Pull requests build and validate without any production credentials and do not publish preview Workers.

## Development environment

Development is the `crystal-landing-dev` Worker on the Custom Domain `dev.crystal.design`, built in the `dev` mode of `cloudflare.config.ts`. It talks to the development API at `https://dev-api.crystal.design` and has its own waitlist database, `crystal-waitlist-dev`. Every push to `main` that touches the landing validates it and deploys it here. Production still deploys only from a manual run, so production gets a commit that has already run on development.

To build or check the development bundle locally, run `pnpm --filter=landing build:vinext --mode dev` and `pnpm --filter=landing verify:cloudflare:built --mode dev`. The build output records the mode, so `cf deploy --prebuilt` deploys the Worker it was built for. Local `vinext dev` runs in Vite's `development` mode and uses production's settings.

One-time setup:

1. In GitHub, create the `development` environment. Limit its deployment branches to `main` and do not require reviewers. Add `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` as environment secrets; the production token works.
2. After the first deploy, open **Workers & Pages → crystal-landing-dev → Settings → Variables and Secrets** and add `LANDING_API_KEY`. Use the development API's value, never production's. Leave the PostHog variables unset so development traffic stays out of analytics.
3. In **Zero Trust → Access → Applications**, add a self-hosted application for `dev.crystal.design` with an Allow policy for emails ending in `@crystal.design` (One-time PIN login is enough). Access keeps crawlers and the public out, so the development pages need no separate noindex.

## Waitlist database

People waiting for Crystal on Windows or Linux are rows of `desktop_waitlist` in the D1 database `crystal-waitlist` (`crystal-waitlist-dev` in development). The ids are in `cloudflare.config.ts` and the deploy workflow; `verify:landing-deploy` and `verify:cloudflare:built` keep them right. The schema is `db/migrations`: applied files are never edited, a change is a new file, and it must work with the Worker already deployed, because a deploy migrates first.

`waitlist_subscribers` and `newsletter_subscriptions` in the same database hold the earlier waitlist and newsletter. Nothing reads or writes them.

`os` is the system they joined from (`SignupSystem` in `src/lib/visitor-client.ts`), so it can also be a Mac or a phone; joining again from Windows or Linux replaces those.

To see how many people joined from each system (needs `cf auth login`):

```bash
pnpm --filter=landing exec cf d1 query 7f2105cc-0f34-4748-a38e-1e192d7cfa55 --sql "SELECT os, count(*) AS people FROM desktop_waitlist GROUP BY os"
```

`WAITLIST_LIMITER` allows ten signups a minute from one address.

## Crystal download attribution

The public backend address (`API_PUBLIC_ORIGIN`) is set in `cloudflare.config.ts`.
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
every page view (`$pageview`, never an `/invite` page), the download page's
first visible view and explicit download clicks. Each carries where the visit
came from: the referring domain, the UTM tags and one `acquisition_source`
(`x`, `github`, `hackernews`, a campaign's own tag, `direct`, …), plus the
visitor's country from Cloudflare. Clicks include installer architecture and
whether they came from an invitation (`source`). For page views the Worker
builds `$current_url` from the production site origin and the validated
pathname. It omits the query string and fragment. The referring site is a
domain only. The Worker excludes IP addresses, invitation receipts, email
addresses and notes from the PostHog payload.

Every event carries the visitor's system (`$os`), browser name (`$browser`),
kind of device (`$device_type`) and the page's language (`locale`), read from
the request; never a version or the user agent. `download_page_viewed` says
which `view` /download gave: `download` or `waitlist`. An iPad that asks for
desktop sites counts as a Mac.

To count one visitor's pages and download as one funnel, also add
`ANALYTICS_VISITOR_SALT` as a Secret with at least 32 random characters
(`openssl rand -hex 32`). The Worker uses that secret as the HMAC key and
the UTC date, IP address and user agent as inputs. It sends the resulting
daily ID alone. Without the secret or address it uses a random page ID,
shared by the download view and its clicks.

Keep `/api/umami` uncached. The Worker redirects script requests to Umami
only when the request allows analytics. Do Not Track and Global Privacy
Control also suppress PostHog export.
