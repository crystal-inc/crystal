---
name: "compatibility architecture"
description: "Architecture and API docs for compatibility"
globs: "testing/compatibility/**"
applyTo: "testing/compatibility/**"
paths:
  - "testing/compatibility/**"
---

# Released-client compatibility evidence

`releases/<app-version>/release.json` records immutable provenance for a shipped
client. Start with 1.0.0. Keep a separate directory/build record if another build
reuses that version with different source; never overwrite an old baseline.
The public source commit pins the private-server gitlink too, but that gitlink
does **not** prove which backend revision was running when a client was released.

The first record is verified against the stable release's `build.json` and
Git source objects. It is **not** a passing test, nor a capture of a client's
actual local files. No binary downloads or compatibility runner are included.

For each affected future migration, place small synthetic, secret-free fixture
captures under that release directory (for example `workspace/`, `rpc/`,
`outbox/`). Record how the **released writer** produced them, hashes, expected
content, version and the owning test that consumes them. SQLite fixture capture
must use a consistent snapshot/backup, including committed WAL state. Keep
API decoding expectations from the released parser, not just today's schemas.
Never include customer documents, credentials, user identifiers or production
database copies.

Run assertions in the existing owner test suite, referencing these fixtures.
Test direct upgrades from every supported source format, interrupted conversion,
retry and late offline writes as applicable. Updating shared types is not proof
of wire compatibility. Fixture files are immutable once used as a baseline; add
a new capture instead of silently refreshing old bytes from current code.

See [the guide](../../docs/compatibility/README.md) and
[change template](../../docs/compatibility/change-template.md).
