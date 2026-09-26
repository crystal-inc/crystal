# Authenticated resumable upload release proof

This gate is separate from the ordinary E2E fixture application. That application
uses an incognito profile and does not establish the real authenticated session
required here. A normal development WebView is not a packaged macOS result.

`releaseProof.ts` validates the recorded matrix and refuses partial evidence.
It does not generate measurements or execute the scenarios. Fixture generation
lives in `packages/client/product/__tests__/fixtures/resumableSync.ts`; the four
fixtures contain valid workspace Yjs snapshots with binary resource bodies.
The largest targets 127 MiB, leaving one MiB below the supported ceiling.
Record the exact encoded byte count, not just the nominal fixture label.

Measure upload from durable-outbox enqueue through verified commit receipt.
Count all upload-flow HTTP requests, recording POST/HEAD/PATCH and commit counts
separately in the linked artifact. Sample the browser/app and WebContent process
RSS throughout the run; identify process IDs and sampling interval. Capture a
main-thread trace with uploader attribution; timer lag alone cannot establish
the longest uploader-caused task. Fixture generation is outside the timing.

Use fresh isolated profiles and test accounts. Reopen from server authority in a
second profile and compare the snapshot's SHA-256 and visible workspace content.
For interruption, retain the actual outbox operation ID, digest, URL, and bytes;
observe HEAD/resumed offsets. Quit/relaunch and sleep/wake must be real app/OS
lifecycle events, not a new coordinator object or a synthetic browser event.
Record a 401 followed by real sign-in and second-client effective publication.
Check that incomplete and corrupt staging creates no document or op-log entry.

Run `pnpm --filter native build:macos` with explicit non-secret VITE_API_URL
and VITE_LOCAL_DOCUMENT_CONNECTION=true; the server must list the app's origin in
AUTH_NATIVE_ORIGINS so the bearer carrier is accepted. Record these
values, app bundle identity/build hash, browser/WebKit version, commands, and
measurement artifacts. Do not put session tokens or cookie values in artifacts.
The default release build has no production auth/sync opt-in configuration.

Compare 1 and 3 MiB time/RSS against the legacy direct-connect path. Keep the JS
transport only after both platform matrices pass. A transport failure or an
attributed task above 100 ms requires a measured fix at the existing TusTransport
interface and another run; missing evidence is an open gate, not a passed gate.
