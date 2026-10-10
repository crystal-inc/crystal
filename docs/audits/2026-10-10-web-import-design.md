# Editable web import

The import produces independently editable text, frames, SVG vectors, image elements, paints and hierarchy. Browser screenshots are diagnostic references only; earlier bitmap captures are rejected verification evidence.

## Research and decisions

Preserve the original viewport throughout preparation and extraction. Changing its height changes responsive layout and viewport units. See [Playwright browser contexts](https://playwright.dev/docs/api/class-browser#browser-new-context). Horizontal and nested scroll positions produce additional editable frames, with aggregate node/resource limits and restoration of scrolling and temporary styles.

Read the responses already loaded by the browser through [CDP Network.getResponseBody](https://chromedevtools.github.io/devtools-protocol/tot/Network/#method-getResponseBody). Images, stylesheets and fonts remain behind the existing capture egress proxy. Decode WOFF2 with the pinned [wawoff2](https://github.com/fontello/wawoff2) library, checking compressed, advertised decoded, output and aggregate sizes.

Preserve the actual font bytes and variation settings. CSS [font-optical-sizing](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/font-optical-sizing) defaults to automatic optical sizing; explicit [font-variation-settings](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/font-variation-settings) can override higher-level settings. Optical size uses the original CSS font size before a container transform scales it. Crystal's Inter heading uses its opsz axis at 32, while the default font instance uses 14. That difference caused a visibly wider imported heading.

Pin non-weight axes with [HarfBuzz subset instancing](https://harfbuzz.github.io/harfbuzz-hb-subset.html#hb-subset-input-pin-axis-location), retaining every glyph and the editable weight axis. A disposable worker bounds synchronous instancing time. Stable resource identities isolate source versions and optical instances from catalogue fonts. Source IR validation and atomic resource staging preserve exact document fonts and restore prior resources on failure. The editor uses document bytes first, including weights introduced by edits.

Preserve fractional geometry, CSS line-box leading, explicit ancestry and supported uniform 2D transforms. Individual translate, rotate and scale properties use the same editable path. SVG/image content boxes and borders remain separate layers.

Native QA exposed alias reuse between documents: Skia's provider appended a replacement face and continued resolving the old one. A red regression demonstrated Inter resolving after an Arabic replacement. FontStore now rebuilds the provider from the latest typeface for each alias. The full native library suite passed: 1194 tests, 14 ignored.

## Verification

Browser fixtures cover source fonts/optical instances, transformed and nested geometry, SVG/image paints, virtual horizontal content, original 100vh dimensions, restoration, budgets and atomic rollback. Native UI QA changed the Vercel Agentic layer to Editable design and its size from 64 to 68. The edit and original font survived a full application restart.

The latest native comparison of converted, finalized editable workspaces at 1440x900 measured mean absolute RGB error 0.804 for crystal.design (52 text nodes, 7 stored font tuples) and 0.833 for vercel.com (171 text nodes, 5 stored font tuples), on a 0-255 scale. These differences are measured evidence, not a claim of pixel identity. Diagnostic artifacts are kept locally under docs/superpowers/web-import-pixel-qa.

## Limits and integration

Canvas/video/iframe content, complex SVG effects, perspective/nonuniform transforms and unsupported masks or filters can remain isolated image layers with warnings. The change does not promise universal browser-renderer parity or responsive CSS reconstruction.

Public and private changes belong to crystal#229 and crystal-server#151. Repository CI owns the outer server gitlink and lockfile bump; unrelated worktree rule/lockfile changes remain untouched.

The rebuilt native app also passed warm switching from a fresh editable Crystal import to the saved Vercel edit. Preview collection preserves inline image bodies and uses document font bytes when edits introduce a new weight. Focused verification passed 197 capture/agent tests, 105 product tests, 104 workspace tests, 22 source-IR tests and 12 contract tests. Type checking and TypeScript lint passed. Rust clippy reports three pre-existing diagnostics in unchanged Metal gaussian/frame-commit files; the new font module produces none.

## Pinned sections driven by document scroll

A full-page DOM snapshot at scroll zero cannot show content mounted or replaced later in a pinned stage. On crystal.design, a sticky 100vh stage stays in place while document scrolling replaces its absolute panel with three different scenes. The importer now traverses document vertical scrolling in addition to horizontal and nested containers, without identifying pages by URL, class name or animation library. Each state is extracted through the editable DOM pipeline and placed in its own clipped viewport frame beside the full-page overview.

The document samples inside consecutive viewport intervals (50vh, 150vh, 250vh), plus the final reachable offset. Sampling the boundary alone missed Crystal's first scene because its scroll-zero state is a collapsed hero. The viewport dimensions remain fixed; ordinary document sections and newly mounted pinned content are both preserved. The existing 24-state, node, asset and whole-capture deadlines bound traversal and warn when truncated. This is a static design collection; it does not reconstruct scroll interactions or guarantee coverage of scenes shorter than a viewport.

Newly mounted finite entrance animations finish before extraction, so text is not saved almost transparent. Scroll/view timelines keep responding to their scroll position; perpetual animation remains paused. This follows the finite-animation treatment documented by [Playwright](https://playwright.dev/docs/api/class-page#page-screenshot). The distinction between sticky ancestors and their absolutely positioned children follows [CSS positioning](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/position).

Live native comparison found two additional issues in the third scene. CSS normal whitespace collapses the title's source newline, so the editable text now follows computed whitespace instead of inserting a second line. Capturing an isolated visible icon through a full-page screenshot changed Chrome's document scroll from 2250 to 1817, causing the tour to switch scenes. Visible isolated fallback paint now uses viewport coordinates and retains the current viewport. Whole scenes remain editable; this fallback applies only to their unsupported individual paint/content regions.

Fresh validation: 203 capture/agent tests, server types and changed-file ESLint passed. The original missing-scene test and the almost-transparent entrance-animation assertion were observed failing before their fixes. Capturing crystal.design under the normal 30-second deadline takes about six seconds. All three real scenes were converted, finalized with stored source fonts and rendered by native RenderCore at 1440x900. Mean absolute RGB error was 0.39, 0.69 and 0.67 out of 255; all source images resolved. These are diagnostic differences, not a claim of pixel identity. Vercel also completed within the default deadline in 10.3 seconds, producing seven viewport states and 1837 nodes without truncation. Native UI import created workspace S28Z92lq6WY354VCOfEv0 and confirmed the three scene frames at scroll offsets 450, 1350 and 2250, each 1440x900. Local reproducible harness and paired PNGs are under docs/superpowers/web-import-pixel-qa/verify-pinned-scroll.mts and pinned-scroll/.
