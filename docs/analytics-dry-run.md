# Crystal analytics — first rollout

The first rollout includes PostHog product analytics/replay and Sentry diagnostics. Agent reporting, task/tool analytics, AI traces, dynamic categories, private report tools and model continuations are removed from active source. The full earlier implementation is retained on `codex/agent-analytics-saved`: public `8890fd843`, private `a62c5957`.

See the [operations guide](analytics-operations.pl.md) for consent, offline delivery, provider quota handling, append-only configuration and rollout verification; the [data catalog](analytics-data-catalog.pl.md) lists collected facts and access paths.

`VITE_ANALYTICS_MODE=local` is the source default. Remote builds require complete SDK configuration and current server permissions. For early access a remote build shares product, replay and diagnostics by default (one Settings switch turns all of it off); raw crash memory stays off. Local builds collect nothing.

The backend must include migrations077–081 and the matching private-server revision. Provider Free plans enforce their own quota limits. No manual billing window or mirrored monthly quota is configured. Standard production deployment includes a backup and health check; the existing service env is only appended to, never inspected by the configuration operation.

A signed test installer must confirm actual vendor receipt, JS/native symbolication, WebView replay, offline/restart, provider refusal handling and erasure. Unit tests and configured credentials are not proof of these release outcomes.
