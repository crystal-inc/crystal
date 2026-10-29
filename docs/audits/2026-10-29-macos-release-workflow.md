# macOS release workflow: simplification and reliability

Research date: 2026-10-29. Baseline: application `1575640844f7b09299d0069ed25b18c771cad5e4`, distribution `6129624f98b71987f33dd213fd6ada87fac72bde`. Primary documentation and the exact Tauri CLI 2.11.4 sources were compared with the implementation. Experiments use temporary files and already signed artifacts; no installed application or user data is modified.

## Decision

Keep two clear owners: the application produces verified distribution files; `crystal-releases` publishes immutable builds and promotes channels. Remove the alternate application publisher. Compare the existing pinned `dmgbuild` tool with the hand-managed template lifecycle before choosing a DMG backend. Preserve custom Node/XPC signing, updater signature verification, private-source isolation and final-byte checks.

A new framework, general checkpoint system, or a second workflow abstraction is not justified. A tool is an improvement when it removes responsibilities we maintain, rather than wrapping them.

## Existing official options

| Option            | What it supplies                                                                     | Fit for Crystal                                                                                                                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tauri-action`    | Tauri build, artifact discovery, optional GitHub release upload and updater metadata | Useful default for a standard app. Wrapping our current packaging command leaves custom signing and packaging intact, while adding another publisher.                                                            |
| Tauri CLI bundler | App assembly, signing/notarization, DMG and updater generation                       | Not a drop-in packaging step for a finalized custom-signed `.app`: a new DMG invocation can recreate that app. Full adoption needs custom embedded signing moved before app assembly.                            |
| `create-dmg`      | DMG assembly and Finder layout                                                       | Still uses `hdiutil`; layout depends on Finder/AppleScript or is skipped in CI. Does not establish a fix for the observed detach failure.                                                                        |
| `dmgbuild`        | Declarative Finder metadata and complete DMG assembly without Finder                 | Already hash-pinned in this repository to generate the empty template. Can instead consume the signed app directly, potentially removing the binary template and its manual expansion/copy/compression sequence. |

Sources: [Tauri workflow guide](https://v2.tauri.app/distribute/pipelines/github/), [tauri-action v1.0.0](https://github.com/tauri-apps/tauri-action/blob/v1.0.0/action.yml), [pinned bundler dispatch](https://github.com/tauri-apps/tauri/blob/tauri-cli-v2.11.4/crates/tauri-bundler/src/bundle.rs), [app recreation](https://github.com/tauri-apps/tauri/blob/tauri-cli-v2.11.4/crates/tauri-bundler/src/bundle/macos/app.rs), [DMG backend](https://github.com/tauri-apps/tauri/blob/tauri-cli-v2.11.4/crates/tauri-bundler/src/bundle/macos/dmg/mod.rs), [dmgbuild documentation](https://dmgbuild.readthedocs.io/en/latest/).

## Why custom signing still has a purpose

The XPC service needs its sandbox entitlements. Node needs JIT entitlements, and its runtime manifest must hash the final signed bytes. The main app needs the matching provisioning profile and credential entitlements. A single generic entitlement file does not describe these separate requirements.

A possible future official-bundler route is to pre-sign the embedded payload, generate its manifest, and provide the profile/custom files through an overlay before one Tauri app/DMG/updater invocation. This is an architectural inference, not a proven replacement. It must first demonstrate preserved nested signatures, exact manifest bytes, profile authorization, credential behavior and runtime execution. [Pinned app assembly/signing](https://github.com/tauri-apps/tauri/blob/tauri-cli-v2.11.4/crates/tauri-bundler/src/bundle/macos/app.rs), [entitlement selection](https://github.com/tauri-apps/tauri/blob/tauri-cli-v2.11.4/crates/tauri-bundler/src/bundle/macos/sign.rs).

Keep the tested acknowledged-submission recovery and mandatory stapler validation. The pinned upstream notarization path is not equivalent merely because its invocation is shorter. [Pinned upstream implementation](https://github.com/tauri-apps/tauri/blob/tauri-cli-v2.11.4/crates/tauri-macos-sign/src/lib.rs), [Apple notarization workflow](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow).

## One Apple submission: real saving, different offline contract

Apple recommends submitting the outermost container and generates tickets for nested signed code. A possible sequence is sign app → build/sign DMG → notarize DMG → staple DMG and original app → create updater from the stapled app. This can remove the separate app ZIP submission. [Apple packaging guidance](https://developer.apple.com/documentation/xcode/packaging-mac-software-for-distribution).

The app already inside that sealed DMG would not have its own stapled ticket. Apple DTS explains that Finder/NSWorkspace ingests a stapled DMG ticket, covering normal offline installation; a direct `hdiutil attach` does not perform that Gatekeeper ingestion. Pre-stapling the app supports that additional installation route. Therefore one-submission packaging is deferred: do not silently weaken the current offline CLI installation and independently mounted-app checks. A clean VM test must avoid cached online evaluations before changing this contract. [DTS: DMG tickets](https://developer.apple.com/forums/thread/718583), [DTS: offline hdiutil installation](https://developer.apple.com/forums/thread/741219).

## Measured DMG failure

The short probe uses the exact signed app, helper and template from a known full run, without recompiling the application. The original helper sometimes passes but takes 69–104 seconds at detach on Intel. Failed runs take about 120 seconds. The same failure reproduced on both supported macOS 26 Intel and macOS 15 Intel runners, so downgrading the runner is not an established fix.

The decisive state probe found:

1. Before detach, the volume, root device and image were all present.
2. During detach, the volume disappeared but the image and root device remained attached.
3. Detach reported `timeout for DiskArbitration expired` and `drive not detached`.
4. Retrying by the former mountpoint returned `No such file or directory`, leaving the real image resource unresolved.

The resource to own is the attached image/device, rather than only the mountpoint. Experiments must verify the image is absent before deleting its staging directory. No broad device detach, process killing, or success-on-error behavior is acceptable. [Apple hdiutil manual](https://keith.github.io/xcode-man-pages/hdiutil.1.html), [upstream report of the same timeout](https://github.com/create-dmg/create-dmg/issues/133).

## DMG library prototype

`dmgbuild==1.6.7`, `ds-store==1.3.3`, and `mac-alias==2.2.3` are already wheel-hash pinned. Their downloaded wheels total approximately 71 kB; the relevant added cost is Python/tool installation and validation, rather than frontend bundle weight.

The first local complete-image experiment reused the existing layout script and supplied the signed app as its file. It passed image integrity, exact regular-file app hashes, strict deep signature verification, app ticket validation, signed Node JIT execution, and presence of Finder metadata, background and Applications link. Build operations took approximately 11 seconds on this Mac. This does not establish Intel runner reliability.

Pinned library caveats: file copying uses an unchecked `ditto` call; detach uses the mounted partition device, retry/backoff, and forced failure cleanup. A successful library return therefore cannot replace independent copied-app validation. The Intel experiment must check exact app bytes and signing, Finder background references and cleanup, not just whether a DMG exists. [Exact library source](https://github.com/dmgbuild/dmgbuild/blob/v1.6.7/src/dmgbuild/core.py).

## Selected backend and integration evidence

The Intel library comparison passed three complete builds in **16.460 s, 9.544 s and 8.734 s**. Every image passed exact app-file hashes, strict signatures, app ticket validation, Finder metadata/background alias, background bytes and Applications link checks. Detach completed in 3.587 s, 0.159 s and 0.148 s. [Controlled Intel library run](https://github.com/crystal-inc/crystal-releases/actions/runs/40867513981).

Changing only the old helper's detach target to the root device was insufficient: four of five first attempts still hit the 120-second DiskArbitration timeout. This experiment rules out calling the device-target change a complete fix. [Owned-device comparison](https://github.com/crystal-inc/crystal-releases/actions/runs/40866877933).

The chosen implementation uses the existing pinned library for the complete image. One Python file owns layout and verifies the copied application's strict signature in the library callback before conversion. The TypeScript adapter installs the three hash-pinned wheels in an isolated temporary virtual environment, calls the builder and verifies the final image. CI supplies Python 3.14, matching the proven Intel experiment. Updater and Apple notarization behavior is unchanged.

The actual production adapter also passed locally in 36.901 s including fresh dependency installation. Independent read-only image verification confirmed identical app bytes, signature, ticket, Node JIT, Finder metadata, background and Applications link, then clean detachment. Unit coverage additionally exercises an incomplete library copy using the real signature checker and requires a finite error without raw tool output. These are packaging proofs; final release acceptance still requires the complete signed dual-architecture workflow and actual published asset checks.

## Keep publication and credentials simple

The current public publisher validates both architectures, creates/reuses a draft, verifies the exact server asset digests, publishes, then updates the channel pointer. These are separate API operations, so the useful invariant is that a pointer never exposes unverified/unpublished assets. Keep matching-asset retries and reject conflicting replacements. [GitHub draft/immutable release guidance](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository), [CLI release semantics](https://cli.github.com/manual/gh_release_create).

The public-only caches and explicit artifact allowlist are privacy boundaries. General Rust/pnpm cache examples must not accidentally include private source or compiled application outputs. Artifact digest mismatch warnings alone are insufficient; retain hard checksum/signature failures. [GitHub artifact documentation](https://docs.github.com/en/actions/tutorials/store-and-share-data).

Certificate import and cleanup should have one owner, following GitHub's temporary-keychain pattern. A small local action or script can simplify the YAML if it includes unconditional cleanup; a generic credentials framework adds no value here. Do not expand to self-hosted runner state restoration without an actual platform requirement. [GitHub signing example](https://docs.github.com/en/actions/how-tos/deploy/deploy-to-third-party-platforms/sign-xcode-applications).

## Acceptance

Before declaring the release complete, require a successful dual-architecture workflow and independently check the actual published files: source/version, exact assets and hashes, expected app/Node/XPC architectures, strict code signatures, notarization tickets, Gatekeeper, Node JIT, canonical updater extraction and updater signature, mounted DMG contents, and final channel pointer. Temporary probes must not become a second production workflow.
