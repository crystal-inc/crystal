# Editable web import

The import produces independently editable text, frames, SVG vectors, image elements, paints and hierarchy. Browser screenshots are diagnostic references only; earlier bitmap captures are rejected verification evidence.

## Research and decisions

Preserve the original viewport throughout preparation and extraction. Changing its height changes responsive layout and viewport units. See [Playwright browser contexts](https://playwright.dev/docs/api/class-browser#browser-new-context). Pinned, horizontal and nested scroll positions unfold into the main page as editable sections, with aggregate node/resource limits and restoration of scrolling and temporary styles.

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

A full-page DOM snapshot at scroll zero cannot show content mounted or replaced later in a pinned stage. On crystal.design, a sticky 100vh stage stays in place while document scrolling replaces its absolute panel with three different scenes. The importer now traverses document vertical scrolling in addition to horizontal and nested containers, without identifying pages by URL, class name or animation library. Each state is extracted through the editable DOM pipeline and inserted into the main page in document order. The result is one page-width root containing the hero, pinned scenes and subsequent ordinary sections. Reserved scroll space is replaced rather than left as a blank overview beside another column.

The document samples inside consecutive viewport intervals (50vh, 150vh, 250vh) within large sticky/fixed story ranges. Small navigation bars, invisible menus, decorative aria-hidden backdrops, global confetti/cursor overlays and ordinary vertical sections do not produce additional document states. Sampling the boundary alone missed Crystal's first scene because its scroll-zero state is a collapsed hero. The viewport dimensions remain fixed. Composition keeps the first visible scene from the source and inserts later captured scenes, then resumes original content at the next normal-flow section. That section’s measured position accounts for negative outgoing margins. Ordinary sections occur once; clipped source bands preserve editable ancestry and local geometry. The existing 24-state, node, asset and whole-capture deadlines bound traversal and warn when truncated. This is a static design collection; it does not reconstruct scroll interactions or guarantee coverage of scenes shorter than a viewport.

Newly mounted finite entrance animations finish before extraction, so text is not saved almost transparent. Scroll/view timelines keep responding to their scroll position; perpetual animation remains paused. This follows the finite-animation treatment documented by [Playwright](https://playwright.dev/docs/api/class-page#page-screenshot). The distinction between sticky ancestors and their absolutely positioned children follows [CSS positioning](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/position).

Live native comparison found two additional issues in the third scene. CSS normal whitespace collapses the title's source newline, so the editable text now follows computed whitespace instead of inserting a second line. Capturing an isolated visible icon through a full-page screenshot changed Chrome's document scroll from 2250 to 1817, causing the tour to switch scenes. Visible isolated fallback paint now uses viewport coordinates and retains the current viewport. Whole scenes remain editable; this fallback applies only to their unsupported individual paint/content regions.

Fresh validation: 209 capture/agent tests, server types and changed-file ESLint passed. Browser regressions cover one page-width column, consecutive section positions, each title appearing exactly once, ordinary pages and their absolute text positions staying unchanged (including fixed decorative backdrops, opacity-zero menus and global canvas overlays), negative outgoing margins and restored scroll state. An additional red/green paint fixture preserves a scaled child inside an unsupported rasterized container; this fixes Crystal's undersized Figma logo by retaining descendant transforms inside its individual fallback pixels.

The complete crystal.design import was converted, finalized with stored source fonts and rendered by native RenderCore as a continuous page. Its design root is 1440x5610.1875: hero at y=0, tour scenes at y=900/1800/2700, original continuation at y=3600. There are 286 editable layer nodes and no unresolved images. Native rendering enforces its output pixel budget and scales the diagnostic full-page PNG; the design geometry retains the original CSS width. The scene comparisons still have browser/native differences (RGB MAE about 1.62/0.69/0.52 out of 255), so this is not a pixel-identity claim. Reproducible diagnostic harness and paired PNGs are under docs/superpowers/web-import-pixel-qa/verify-pinned-scroll.mts and pinned-scroll/; continuous-page-import.png shows the assembled result.

The final sequential Vercel verification completed in 4.85 seconds with a single 1440x5930 source root and 632 nodes. Invisible navigation backdrops and the global empty fixed canvas overlay do not trigger story unfolding. The 30-second production capture deadline remains unchanged.
