# Live native AI gate

This explicit-only macOS embedded test creates a workspace through the normal
dashboard, selects **Full** in the AI composer and submits `create rect` or
`create Netflix-like app`. It requires actual chat delegation, a real provider
run and an authoritative `LIVE_APPLIED` outcome with `stopReason: completed`.
Saved partial work fails. Completion may remain `unverified` because content
measurement does not certify visual quality.

The receipt must bind the document, run and final checkpoint. Its saved roots
must appear in the canonical canvas with positive geometry and in the normal
Layers panel. The native renderer must present its current scene. Reload must
restore the same layer identities and durable receipt. The composed case requires
at least ten layers. A third, separately selectable case tests cancellation and
accepts earlier saved LIVE work only when the outcome reports cancellation.

Before reload, the parent conversation must show its completed timer, no active
stop control, pending activity or error notice, and a final assistant message. After reload, native presentation must use a new host instance
or a strictly newer scene generation. Retaining the old presented texture is
insufficient even when its pixels match.

Native pixels also have to change from the fresh empty workspace: at least 256
pixels and a solid 8×8 area must differ by more than 16 in a color channel. Fine
grid lines or selection outlines alone cannot pass. Normal **Fit canvas** controls
set the viewport before saved/reloaded captures, whose dimensions must agree.
At least 90% of saved content pixels must survive reload within that color
tolerance. This proves native content and reload consistency, not a backend node
hash or aesthetic correctness.

The gate never activates fixture scenarios, calls the start RPC directly, writes
application stores or manufactures provider, commit or presentation evidence.
Authenticated public RPC reads observe the run; session credentials stay inside
the browser. Correlate the reported `runId` with server provider effects and
durable events to verify the deployed model and diagnose failures.

Before running:

- Start the isolated local API, database, object storage and identity provider.
  The supported native local setup (`pnpm native:dev --slot 0`) serves the
  frontend at `http://localhost:5172`, proxies API routes to
  `http://localhost:3011` and uses the identity provider at
  `http://localhost:5556`.
- Export `CRYSTAL_LIVE_AI=1`, `CRYSTAL_LIVE_AI_APP_URL=http://localhost:5172`,
  `CRYSTAL_LIVE_AI_AUTH_ORIGIN=http://localhost:5556`, `CRYSTAL_LIVE_AI_LOGIN` and
  `CRYSTAL_LIVE_AI_PASSWORD` from the local test environment. Use the isolated
  test account. Credentials must never enter logs or artifact names.
- Unlock the Mac and leave Crystal visible in the foreground. Hidden native
  rendering cannot prove actual presentation, so the gate fails this precondition.

Build the native E2E bundle from the repository root:

```sh
VITE_API_URL=http://localhost:5172 VITE_LOCAL_DOCUMENT_CONNECTION=true VITE_AUTH_SIGN_IN_URL=http://localhost:5172/auth/oidc/local/start pnpm e2e:build:macos
```

The E2E bundle permits its remote native bridge only at
`http://localhost:5172`. Identity-provider navigation and sign-in at port 5556 use
standard WebDriver controls and need no native bridge permission. Although
configuration validation accepts other loopback origins, a different frontend
origin requires an explicit E2E capability update and rebuild. This remote
permission does not enter the production bundle.

Run the rectangle first, then the composed case:

```sh
pnpm e2e:macos --spec specs/editor/design-agent/live-prompt-to-commit.e2e.ts --profile embedded --no-build --grep LIVE-AI-001
pnpm e2e:macos --spec specs/editor/design-agent/live-prompt-to-commit.e2e.ts --profile embedded --no-build --grep LIVE-AI-002
```

Use `--grep LIVE-AI-003` for cancellation or omit `--grep` for all three.
`--no-build` requires a current bundle. Optional `CRYSTAL_LIVE_AI_SIMPLE_PROMPT`
and `CRYSTAL_LIVE_AI_COMPLEX_PROMPT` replace ordinary composer text. The gate has
an eight-minute provider deadline and does not retry a failed paid request.

The gate is excluded from `full` and `editor`. Missing opt-in or required
configuration fails rather than skipping. Artifacts under the execution's
`live-ai` directory include bounded transcript/layer observations, authoritative
snapshots, progress JSONL and WebView screenshots. Successful saved/reloaded
stages also capture actual native RGBA pixels as PNGs, bounded to 4.5 megapixels;
WebView screenshots alone exclude the Metal underlay. PNG encoding uses a
detached canvas and cannot alter the product document. The empty baseline, pixel
comparison counts and latest failed native readback are retained too.

Failure observation is read-only and preserves the original failure. The gate
attempts cancellation only through an available normal UI control. Test
documents remain available for diagnosis. Passing proves the persisted and
presented execution path; inspect the native PNGs when assessing design quality.
