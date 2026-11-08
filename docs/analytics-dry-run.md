# Crystal analytics: implementation and account hookup

Current implementation checkpoint: 8 November 2026. The authoritative operations guide is [Analityka Crystal — obsługa i uruchomienie](analytics-operations.pl.md); the [data catalog](analytics-data-catalog.pl.md) lists exact facts, source journals and SQL access. Historical research documents explain design choices, rather than the current rollout status.

`VITE_ANALYTICS_MODE=local` and `AGENT_ACTIVITY_REPORTS_ENABLED=false` remain the defaults. Keys alone do not turn on collection. Production migrations, deployment and a signed application pilot have not been performed. Local mode does not load vendor browser SDKs or send analytics RPCs/vendor reports. Optional recording is denied until the relevant authority is verified; raw native-memory capture is separately denied by default.

## Implemented

- Server-authoritative, independent product/category/replay/diagnostic choices, a separate raw-memory permission, account/device generations, an initial nonblocking default-off invitation and Settings controls. No retrospective anonymous-to-account claim.
- Durable offline product/error queues, original timestamps, source deduplication and shared retry/resume helpers used by document sync. Ordinary close or temporarily unknown auth pauses retained queues; withdrawal and erasure invalidate old authority. Unknown consent does not authorize new collection.
- Same-working-agent hidden reports, multiple goals/phases/checkpoints, revision coverage and explicit missing/malformed/interrupted coverage. No second LLM. Public chat excludes control operations and internal output. Real-model reporting overhead has not been benchmarked.
- Selected dynamic categories exported to PostHog as `activity_items`, with pseudonymous subject identities and hashed goal/phase/checkpoint identifiers. Profiles contain selected closed roles, no name/email. Tool/task traces remain separate from model-declared categories.
- At most one active day and one persisted-value day per account/UTC day, with durable deduplication and a daily waiting outbox. Coverage gaps are observable. Seven managed PostHog reports cover retention, activation, performed/requested/missing categories and coverage.
- Durable vendor-erasure jobs, privacy rotation, exact PostHog event/profile/replay verification, and explicit Sentry operator states. An HTTP202 response does not establish erasure completion.
- Controlled native crash capture that installs the handler only after current identity and raw-memory permission are verified. Withdrawal detaches it and stops the reporter. Raw report provenance survives queuing; no anonymous startup report is later assigned to an account. Busy privacy locks drop immediately with a loss counter.
- Migrations077–081 registered in the actual runner, authenticated local/free analytics infrastructure routes, separate management credentials, release flags and a safe readiness command.

`unknown-tool` refusals, historical closed-session backfill and every editor mutation are not comprehensively covered. There is no per-button expected-action or monetization instrumentation. Source facts and model categories have different evidence levels; reported completion is not a user satisfaction score.

## Fixed shared limits

| Stream | Allowance per verified vendor period |
| --- | ---: |
| PostHog product | 1,000,000 attempts |
| PostHog AI traces/spans | 100,000 attempts |
| PostHog replay | 5,000 admissions |
| Sentry JS and native combined | 5,000 attempts |
| Native attachments | 0 bytes by default |

Retries count. Erasure does not refund usage. An admitted replay is limited to30minutes and10MiB captured JSON; that is not a wire-byte guarantee. Replay reconstructs masked WebView DOM, without Metal pixels or full-screen recording. SDK transport is retired before teardown; bytes already accepted remotely cannot be recalled. Provider-side zero-overage settings remain necessary against direct abuse of public ingest credentials.

## Credentials and release placement

| Consumer | Location | Values |
| --- | --- | --- |
| Local desktop | ignored `apps/native/.env.local` | `VITE_ANALYTICS_MODE`, PostHog public ingest key/host, Sentry public DSN, release identity, explicit agent flag |
| Desktop release CI | `crystal-inc/crystal-releases` Actions Variables/Secrets | public configuration and agent flag as Variables; `SENTRY_AUTH_TOKEN` as Secret |
| Local backend | ignored `.private/crystal-server/apps/server/.env.local` | export/admission limits and periods, public capture configuration, private PostHog management token/host/project |
| Backend GitHub | `crystal-inc/crystal`, Environment `production` | `ANALYTICS_POSTHOG_MANAGEMENT_TOKEN` Secret; management host/project Variables |
| OVH runtime | `/etc/crystal/api.env` | server configuration; code-only deployment preserves this file |

The PostHog management token is server-only. Saving it as a GitHub Secret does not install it on OVH, expose it to the desktop, or trigger deployment. The limited key is restricted to project Crystal with dashboard:write, insight:write, query:read, person:write and session_recording:write. Capture keys cannot manage reports or erase history.

PostHog EU project is Crystal339913, Free with no card; ingestion uses EU endpoints. Account autocapture/heatmaps/web-vitals/console/network bodies are off, replay privacy masks all text/images, canvas capture is off, replay retention30days and third-party AI/training are off. Vite onboarding matches the Tauri React/Vite renderer; Rust capture has its own adapter.

Sentry organization/project is `crystal-wc/crystal-desktop`, public DSN in the German region. The official CLI provisioned the dedicated release token `crystal-releases-github-actions` (`org:ci`) as the release Secret. Credential authentication was verified without uploading application telemetry or symbols. The signup trial transitions to Free; no paid plan/card was added.

Release configuration changes are prepared in draft [PR14](https://github.com/crystal-inc/crystal-releases/pull/14). Application and private-server changes remain uncommitted in the analytics worktree. No release was dispatched.

## Activation and verification

```sh
node --env-file=apps/native/hosted.env --env-file=apps/native/.env.local --env-file=.private/crystal-server/apps/server/.env.local --import tsx scripts/analytics-readiness.ts
```

The command prints configuration status without secrets/network traffic. `--require-remote` fails on missing prerequisites. Verify actual provider-period timestamps and zero-overage, set backend runtime configuration, deploy the registered migrations/server and build a signed pilot before enabling remote mode. Test actual delivery, JS/native symbolication, replay, offline/restart, consent/withdrawal/erasure and real-agent reporting quality/latency on that pilot. Privacy notices and processor agreements require the owner's completion; SDK and SQL tests do not establish legal readiness. Provider subscriptions/login are outside this change.

Focused unit/DOM, actual PostgreSQL concurrency, installed-SDK transport and native fatal-process tests are recorded in the implementation ledger. This does not claim every repository test or signed-release end-to-end verification passed. Consult the operations guide for current evidence and remaining limits.
