# Live native AI gate

This explicit-only macOS embedded test uses the normal dashboard, normal test-account
sign-in, the configured real provider and the actual native renderer. It creates
three new draft workspaces in the isolated local test database. Two requests reach
materialized review and explicit approval; the third is cancelled through the UI.
It does not activate fixture scenarios, mutate the database or manufacture review,
approval, canonical-commit or presentation evidence.

The provider model and credentials are configured on the real server deployment;
record that deployment configuration alongside the run and correlate its durable
provider receipts when inspecting model usage. The test does not add a product
model selector or pretend an environment label verifies the deployed model.

Before running:

- Start isolated local API, database, object storage and identity-provider services.
  Build the normal native frontend with its API/auth endpoints pointing to those
  services. Do not point it at a personal or production account.
- Build the native `e2e-runtime` app bundle using the existing macOS E2E build flow.
  The embedded profile and `CrystalNativeRuntimeService` launch and activate that
  real bundle. Use `--no-build` only when that bundle is already current.
- Unlock the Mac and leave Crystal visible in the foreground. A locked or hidden
  window cannot produce an actual Metal presentation receipt; the test fails with
  this precondition before sending a model request.
- Export `CRYSTAL_LIVE_AI=1`, `CRYSTAL_LIVE_AI_APP_URL` (local frontend origin),
  `CRYSTAL_LIVE_AI_AUTH_ORIGIN` (local identity-provider origin),
  `CRYSTAL_LIVE_AI_LOGIN` and `CRYSTAL_LIVE_AI_PASSWORD` from the test environment.
  No credentials are committed here. Origins accept loopback hosts only, with no
  path, query, fragment or embedded credentials.

From the repository root:

```sh
pnpm e2e:macos --spec specs/editor/design-agent/live-prompt-to-commit.e2e.ts --profile embedded --no-build
```

Optional `CRYSTAL_LIVE_AI_SIMPLE_PROMPT` and `CRYSTAL_LIVE_AI_COMPLEX_PROMPT`
override the two real prompts. They remain ordinary composer text and never enter
the navigation URL. A request requiring manual confirmations needs a dedicated
assertion that verifies each relevant review item; this gate will not tick them
blindly. Keep those cases separate from these default machine-verifiable requests.

The gate is excluded from `full` and `editor`. Explicit selection without its
opt-in configuration fails rather than silently skipping or using a fake provider.
Review and completion evidence is saved under the execution's `live-ai` artifact
directory. WebKit screenshots show the proposal image and controls but exclude the
Metal underlay. Completion additionally requires the native host's real presented
scene generation to match its current scene. Failure observations are read-only
and never replace the original failure; cancellation is attempted only through an
available normal UI control. Test documents are retained for diagnosis.
