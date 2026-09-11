# Editable modern scene

Open `/bench/modern-1k`, `/bench/modern-10k`, or `/bench/modern-100k` in the web app. In a development build on either web or macOS, press **Cmd+Shift+P → Performance → Modern** to open the same scenes. Use the native app to exercise the Metal renderer; opening its Vite URL in a browser exercises the web host instead.

These routes mount the real editor and a local, persistent `WorkspaceDoc`. The fixture generator is shared by both hosts. Changes are saved separately for each size under `bench-v1-modern-*`; **Reset scene** rebuilds the original fixture and clears setup from undo history. Reset only affects that benchmark workspace. An interrupted construction rolls back the document and staged resources. A persisted completion marker distinguishes saved edits from a process stopped mid-build; incomplete fixtures rebuild on the next visit.

## Contents

| Profile     | Authored nodes | Boards | Cards / images | Component instances |
| ----------- | -------------: | -----: | -------------: | ------------------: |
| modern-1k   |          1,000 |      9 |            126 |                 144 |
| modern-10k  |         10,000 |     99 |          1,386 |               1,404 |
| modern-100k |        100,000 |    999 |         13,986 |              14,004 |

Every profile starts with the same 100-node component library: ten sets, two density variants each, stable layer identities, and eighteen nested instances. The remaining nodes are boards of fourteen cards. Each card has auto-layout, two text nodes, an image, a gradient with a stroke, an instance, and a vector path. Cards also carry shadows, rounded corners, and alternating clipping. Some instances override their title opacity.

The counts describe stored nodes. Resolved instance descendants add render work without becoming additional stored nodes. The two bundled image assets are real JPEG/PNG bytes, reused across cards, and the font is bundled Inter. This tests reuse and caching; it does not simulate thousands of unique image decodes or font families.

## Repeatable manual interactions

1. Start with 1k and reset. Wait until the editor is visible, images/text have settled, and the loading indicator is gone. The HUD's setup timer ends before renderer readiness; it is not frame latency.
2. Record an idle interval, then pan and zoom around the first board. Repeat at **Middle** and **Last board**, and zoom out to expose many boards.
3. Drag a card, resize its auto-layout frame, edit text, drag a board, and undo/redo each action. Use the same objects and viewport on both hosts.
4. In Tokens, change `size.base` from `260px` to `300px`. The alias `card.width` updates every card. Undo, then test `space.card` and `shadow.blur` separately.
5. Switch **Benchmark scheme** between Light and Dark to change every card surface. Reset before comparing runs.
6. Use **Components** to reach the masters. Edit a title's opacity and inspect an inheriting instance and one with a local override. Change the density variant and test a nested badge.
7. Repeat the same interaction at 10k, then 100k. Collapse the benchmark HUD during traces. Record opening/reset as separate setup scenarios, away from steady-state interaction measurements.

For each trace, retain the commit, host, build mode, scene version/size, viewport scale, display pixel ratio, cache state, enabled instrumentation, exact interaction and resulting document state. Use repeated comparable runs and inspect latency distributions and work counters. A 100k stress case helps expose scaling; it does not replace the smaller cases used to locate a cause. Validate the final improvement on macOS in an optimized build, with web as a regression check for shared code.

The modern scenes do not run the legacy scripted sampler automatically. In development builds, capture manual interactions with the existing editor profiler. Optimized builds need the host's appropriate profiling workflow; the development profiler UI is intentionally absent there.
