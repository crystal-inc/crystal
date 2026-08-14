# Remove the dedicated Slice export E2E

## Decision

Remove the dedicated Slice export E2E instead of keeping a web-only test or
building a cross-platform file-export adapter in this PR.

## Scope

- Remove the Slice browser workflow and its architecture contract.
- Remove the web-specific Slice export Playwright spec and focused package
  scripts.
- Remove the now-unused `slice-region-export` E2E scenario from the product and
  root harness catalogs, including catalog/reset tests that mention it.
- Keep renderer, transport, format, PDF parity, and browser-level unit and
  integration coverage already owned below the product E2E seam.

## Rationale

The root E2E harness is cross-platform. It does not yet expose one shared
file-export transport for web and macOS, so moving the current test would either
remain web-specific or introduce a disproportionate new subsystem. Export E2E
coverage can be added later with the shared adapter rather than through an app
specific exception.

## Verification

- The E2E catalog and harness typecheck without `slice-region-export`.
- Web package scripts and architecture tests no longer reference the focused
  Slice browser command or workflow.
- Existing renderer, product, and PDF parity suites remain green.
- `.scratch/` remains untouched.
