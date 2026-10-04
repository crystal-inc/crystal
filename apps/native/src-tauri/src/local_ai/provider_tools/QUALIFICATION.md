# Codex 0.160.0 qualification

Qualified on 2026-10-04 from the official [rust-v0.160.0 release](https://github.com/openai/codex/releases/tag/rust-v0.160.0). The compiled catalog owns these values; no remote catalog can select an executable.

| macOS target | Archive bytes | Extracted executable bytes | Archive SHA-256 | Executable SHA-256 |
| --- | ---: | ---: | --- | --- |
| aarch64 | 95,893,648 | 241,555,024 | `07c3c7ca376a8f791115342f53138dda37e97cfa29b8125d0652d93784894b5d` | `112fae7a5a1223e673c8a1791d32338f37df8b527ff1159bb8adac6c4dbf1b4b` |
| x86_64 | 104,691,669 | 260,633,072 | `a50c10606e4e81b8dd2f7b6bab635595aabc773c84cf2071773fbaf067825fbf` | `5383ef71dd1bd8d2f3658c04a219e2cf165c7969aebd0cceced1bc9f0f68877f` |

Each tar.gz contains exactly one regular executable named `codex-<target>-apple-darwin`. Both archive digests matched the GitHub release asset digest. Both executables passed `codesign --verify --strict` with the requirement `anchor apple generic and certificate leaf[subject.OU] = "2DC432GLL2"` (OpenAI's Developer ID). Signature validation preserves the downloaded executable; Crystal neither resigns it nor removes quarantine.

Both executables returned `codex-cli 0.160.0` from `--version`. The arm64 executable ran natively on Apple Silicon; the x86_64 executable ran through Rosetta, rather than on a physical Intel Mac. Both accepted the existing adapter's `--enable multi_agent_v2 app-server` launch and its `initialize` request with experimental API enabled, returning `codexHome`, `platformFamily`, `platformOs`, and `userAgent`. Processes exited successfully after stdin closed. Runs used separate empty temporary `HOME` and `CODEX_HOME`, with no inherited environment, authentication requests, or inference.

This slice qualifies installation, version, signature, and app-server handshake. Subscription/API login, credential reuse/refresh, authenticated inference, continuation and physical Intel hardware remain qualification work for later tickets. Codex's native executable has no npm package wrapper or npm self-update behavior in this installation.

Installation admission reserves measured archive + extracted sizes and 64 MiB of headroom, retaining any existing versions. Download writes and pre-extraction/activation checks revisit available capacity; actual filesystem ENOSPC remains an explicit failure. Downloads live in the app cache; extraction stages beside the app-data destination so activation uses a same-volume atomic rename. Readiness never means authenticated access.
