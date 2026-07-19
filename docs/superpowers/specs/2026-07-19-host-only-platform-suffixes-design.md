# Host-only platform suffixes

Status: approved
Date: 2026-07-19

## Decision

Client module resolution distinguishes only the host that owns an implementation:

| Target | Resolution order |
| --- | --- |
| Web | `.web` → shared |
| Tauri | `.tauri` → shared |

The resolver does not support `.native`, operating-system suffixes such as `.ios` or `.macos`, compound suffixes such as `.tauri.ios`, or speculative React Native targets.

## Boundaries

macOS and iOS remain explicit Tauri build targets and may select native configuration, Rust code, entitlements, or host behavior. They do not participate in TypeScript/Vite module-name resolution. A real operating-system-specific module suffix may be designed later if an actual product requirement appears.

The repository boundary checker accepts only `.web` and `.tauri` platform variants and rejects undocumented suffixes. Shared unsuffixed files remain the default.

## Implementation impact

- simplify `@repo/platform-resolution` to web and Tauri hosts without an OS field;
- use `.tauri` then shared in both native TypeScript configurations and Vite/Vitest;
- replace suffix proof fixtures with host-only precedence proofs;
- update boundary fixtures and all architecture/README references;
- keep `tauri-macos` and `tauri-ios` CLI modes because they select build targets, not module suffixes.

## Verification

- resolver unit tests prove `.web`/`.tauri` precedence;
- web probe builds resolve `.web` then shared, while both macOS and iOS Tauri probe builds resolve the same `.tauri` then shared order;
- repository boundary tests reject removed suffixes;
- lint and focused platform tests pass.
