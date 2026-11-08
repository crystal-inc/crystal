# Release symbols

Symbol uploads are optional. Without `SENTRY_AUTH_TOKEN`, production builds run without generating or uploading Sentry source maps or dSYMs. To enable uploads for a release, set these environment variables in the release environment:

- `SENTRY_AUTH_TOKEN`: a server-side Sentry upload token. Never prefix it with `VITE_` or place it in client configuration.
- `SENTRY_ORG` and `SENTRY_PROJECT`: the destination organization and project slugs.
- `VITE_APP_BUILD`: the exact release identifier used by the application. Use the same value across the release's frontend and native builds.

Run the usual web build or native release command with those variables set. A configured but incomplete upload fails the build. Vite emits hidden maps, injects debug IDs and uploads the generated assets; maps are removed from the output only after a successful upload. Failed uploads retain maps locally for diagnosis. The macOS release builder generates a dSYM for the main `Crystal` executable and uploads it before signing and distribution. Development and E2E builds do not upload. This does not upload symbols for separate helper executables or libraries.

The pinned `@sentry/cli` binary must be installed and usable in the release environment. No credentials are needed for normal local builds.
