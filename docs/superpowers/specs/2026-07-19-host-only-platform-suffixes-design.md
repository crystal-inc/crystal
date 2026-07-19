# Host-only platform suffixes

Status: approved
Date: 2026-07-19

## Decision

Client module resolution distinguishes only the host that owns an implementation:

| Target | Resolution order |
| --- | --- |
| Web | `.web` → shared |
| Tauri | `.tauri` → shared |

The resolver gives no special meaning to `.native`, operating-system-like names such as `.ios` or `.macos`, compound names such as `.tauri.ios`, or React Native-like names. They remain ordinary filenames: they are neither selected as platform variants nor rejected by repository policy.

## Boundaries

macOS and iOS remain explicit Tauri/Rust build targets and may select native Rust code, entitlements, or packaging. They share one JavaScript frontend configuration and do not participate in TypeScript/Vite module-name resolution. A real operating-system-specific module suffix may be designed later if an actual product requirement appears.

The repository boundary checker does not classify or reject filenames that resemble platform suffixes. Resolution behavior is defined entirely by the resolver. Shared unsuffixed files remain the default.

## Implementation impact

- simplify `@repo/platform-resolution` to web and Tauri hosts without an OS field;
- use `.tauri` then shared in the native TypeScript and Vite/Vitest configurations;
- replace suffix proof fixtures with host-only precedence proofs;
- remove suffix-name policing from the boundary checker and update all architecture/README references;
- keep macOS and iOS as Tauri CLI/Rust targets without exposing that identity to the JavaScript frontend.

## Verification

- resolver unit tests prove `.web`/`.tauri` precedence;
- web probe builds resolve `.web` then shared, while both macOS and iOS Tauri probe builds resolve the same `.tauri` then shared order;
- repository boundary tests treat every other suffix-like filename as ordinary while preserving dependency and runtime-detector checks;
- lint and focused platform tests pass.
