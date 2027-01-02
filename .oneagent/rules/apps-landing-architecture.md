---
name: "landing architecture"
description: "Architecture and API docs for landing"
globs: "apps/landing/**"
applyTo: "apps/landing/**"
paths:
  - "apps/landing/**"
---

# Crystal Landing

## Run locally

From the repository root:

```bash
pnpm web:landing
```

The app runs at `http://localhost:3002`.

## Verify search readiness

With the dev server running (or a production bundle served locally):

```bash
pnpm --filter landing verify:seo http://localhost:3002
```

The check requests real HTML and checks canonical URLs, social metadata,
initial product content, structured data, robots.txt, sitemap.xml, llms.txt,
excluded editor snapshots, and a real 404. Pass the production origin after
deployment as well.

Search engines and AI answer engines read the landing through two outputs,
both built from `landingCopy` so they cannot drift from the page:

- `src/lib/structured-data.ts`: one schema.org graph (Organization, WebSite,
  SoftwareApplication, FAQPage). Its FAQ must be the questions the page shows.
- `src/lib/llms-txt.ts`, served at `/llms.txt` and, the same, at
  `/docs/llms.txt`: the site in Markdown for language models (llmstxt.org), and
  the list of every page's Markdown.

Never send form email addresses to analytics.

## Markdown for agents

Every page that exists in all languages also exists as Markdown: the home
page, pricing, contact, the blog and the docs. `src/content/site-pages.ts` is
their one list, which the sitemap reads too. A page's Markdown is at its
address with `.md` after it (`/docs/editor/vectors.md`, `/ja/pricing.md`,
`/index.md`), and at the address itself for a request that asks for it
(`Accept: text/markdown`, as coding agents send). `src/proxy.ts` sends both to
`src/app/markdown/`. Browsers and search engines get HTML, which names its
Markdown in `<link rel="alternate" type="text/markdown">`. The legal pages and
`/download` are HTML only.

The docs' and the blog's Markdown writes itself; the other pages' follows their
copy, and needs a hand when a page or a section is new:

- A docs page or a post is its MDX file. The build exports the file's own text
  beside the component (`src/lib/mdx/remark-markdown-export.mjs`), with the
  site's components written as Markdown. A new component fails the build until
  it is written there.
- Any other page is its copy (`src/lib/markdown/copy-pages.ts`), in each
  language. Changed words change in both.
- **A new section** on one of those pages is added to its entry in
  `copy-pages.ts` too. Nothing reports one left out.
- **A new page** in every language is added to `COPY_PAGES` in `site-pages.ts`,
  without which it is missing from the sitemap as well; then it does not
  compile until `copy-pages.ts` has it. `/llms.txt` links it from
  `src/lib/llms-txt.ts`.
- Links between pages lead to the other page's Markdown, and each page opens
  with the address of `/llms.txt`.

## Analytics

The Worker forwards page views (`/api/page-views`), download views and clicks
(`/api/download-events`) and clicks on download, waitlist, GitHub and X links
(`/api/click-events`) to PostHog, and counts waitlist signups and failures
itself. A click carries the page it happened on in the properties a page view
uses (`$pathname`), so the header's and footer's links count for the page they
were followed from. `src/lib/visitor-client.ts` names the visitor's system and
browser on every event. `VisitAttributionProvider` reads the referring domain
and approved UTM tags on entry and keeps them in the root layout for
client-side navigation. A new document starts a new visit.
The browser writes no analytics cookies or persistent storage.

`src/lib/visit-attribution.ts` validates those fields and names the
`acquisition_source`. With `ANALYTICS_VISITOR_SALT`, the Worker groups events
by a visitor ID that changes at UTC midnight: a keyed hash of the date, address
and browser, of which only the result leaves the Worker. Events never carry an
IP address, a full user agent, a query string, an email or an invitation
receipt. Without `ANALYTICS_POSTHOG_HOST` and `ANALYTICS_POSTHOG_TOKEN` nothing
is sent to PostHog.

Both PostHog and Umami exclude invitation pages and honor Do Not Track and
Global Privacy Control. The Worker checks privacy headers before redirecting
`/api/umami` to the tracker. Umami's before-send filter checks each navigation.
Verifying an invitation receipt on download works independently of analytics.

## Waitlist

`/download` is one page with two views (`src/lib/download-view.ts`): the Mac
installers, or, on Windows and Linux, the waitlist. The server picks the view
from the user agent; `?for=waitlist` and `?for=mac` override it for the links
between the two. Only the words and the action differ.

`POST /api/waitlist` saves the email, the visitor's system, processor and
language to D1, one row per email, and has Crystal's server email a new signup a
confirmation (`LANDING_API_KEY`; without it none is sent). To run it locally, create the tables once:

```bash
pnpm --filter=landing exec cf d1 migrations apply 7f2105cc-0f34-4748-a38e-1e192d7cfa55 --dir db/migrations --local
```

The schema is `db/migrations`. Never edit an applied file; add a new one. It
must work with the Worker already deployed, because a deploy migrates first.

## Build and deploy

`cloudflare.config.ts` configures the Worker, and the Cloudflare Vite plugin
builds it into `.cloudflare/output/`. To check a production build without
publishing it:

```bash
pnpm verify:landing-deploy
pnpm --filter=landing build:vinext
pnpm --filter=landing verify:cloudflare:built
pnpm --filter=landing exec cf deploy --prebuilt --dry-run
```

A push to `main` that touches the landing deploys development; production is a
manual run of **Landing CI and deployment**. Pull requests only validate.

## Languages

The site is in English, Simplified Chinese, Hindi, Japanese, Spanish and
Brazilian Portuguese (`src/i18n/locales.ts`). Every page lives under
`src/app/[locale]/`; English has no prefix (`/pricing`), every other language
has its own (`/ja/pricing`).

`src/proxy.ts` picks the language of an unprefixed address: the one the reader
chose in the footer (the `crystal-locale` cookie), else the first of ours their
browser asks for (`Accept-Language`, `localeForLanguages`), else English.
Another language redirects (307, never cached); English is served from `/en` by
a rewrite, and `/en/…` redirects to the unprefixed address. The reader's
country does not count. Traditional Chinese is not ours, so a browser set to it
gets the next language it lists.

The redirect to the browser's language also sets the `crystal-auto-locale`
cookie for the visit, and the page offers the way back to English in a card in
the bottom right corner (`language-prompt.tsx`), its words English in every
language and so not in the dictionaries. **Switch to English** is a choice, as
in the footer; closing the card only keeps it closed for that language
(`crystal-language-prompt-closed`). A visit that no redirect has moved shows no
card, nor does an invitation, which another language would load anew and lose.

The words are dictionaries in `src/content/i18n/<locale>.ts`, each the full
shape of `landingCopy` (`src/content/landing-copy.ts`, English, the source).
Server components take `locale` and read `getCopy(locale)`; client components
read `useCopy()`, which holds only the page's language. Internal links go
through `LocaleLink` or `localizePath`, so data keeps plain paths.
`__tests__/i18n/` checks every dictionary has English's shape and keeps its
links and ids, and that every page has a body in every language.

The legal pages (`/terms`, `/privacy`) are English only: every language links
to them unprefixed. Each page's `alternates` name all its languages for
search engines, and the sitemap lists each with its translations.

## Shader canvases

`connectShaderCanvas` (`src/components/shader-canvas.ts`) runs every WebGL
surface on the landing. It draws only on screen, caps the backing store, and
draws at the program's `frameRate` (30 by default), not the display's: the
brand's programs drift slowly, and a 120 Hz display would otherwise draw each
canvas four times over. A program that follows the pointer asks for 60.

## Blog

`/blog` lists the posts in `src/content/blog/posts.ts`, newest first. A post
is that entry (slug, date, draft) plus its words in every language's
dictionary (`blogPosts.<slug>`: title, description, author) and
its body in each language at `src/content/blog/<locale>/<slug>.mdx`.

A post's cover (`src/components/blog/post-cover.tsx`) is the editor's top
left corner (`public/editor-canvas.webp`) rising out of the brand's cobalt
fog, the mark above it.

A post with `draft: true` is listed and served in development only, marked
Draft and never indexed; the sitemap and `/blog/rss.xml` never include drafts
in any environment. Publish by removing `draft`.

## Docs

`/docs` is the product's documentation. `src/content/docs/pages.ts` registers
its sections and pages in sidebar order; the navigation's Product menu, the
sidebar, the pager, search and the sitemap all read that registry. A page is
that entry, its title and description in each dictionary (`docPages`), and
its body in each language at `src/content/docs/<locale>/<section>/<slug>.mdx`.
Its H2s and H3s get anchors at build time, in the heading's own script, and
make the page's "On this page" list. The MDX components (`Steps`, `Callout`,
`Kbd`, `Figure`, `Related`) are in `src/components/docs/mdx.tsx`; bodies
import nothing, the page passes them in.

"Copy page" across from a page's trail (`src/components/docs/copy-page.tsx`) is
for readers who take the page to their own AI chat: it copies the page's
Markdown, and its menu opens that Markdown or a Claude or ChatGPT conversation
that asks for it by its public address.

Every statement about the product is checked against the editor's code, with
UI labels written exactly as the editor shows them. The editor is in English,
so its labels stay in English in every language's docs.

### Figures

A docs figure is a capture of the real editor, never a mock-up.
`scripts/docs-figures/` signs in to a running Crystal, imports
`example.crystal.txt` as a new file, and runs each figure in `figures.mjs`:
it opens a page of the example, selects a layer by its id or opens a menu, and
returns the box to crop. The crop is saved at 2× to
`public/docs/figures/<id>.webp`, and its size to `src/content/docs/figures.json`.
A page shows it with `<Figure id='<id>' alt='…' />`.

```bash
pnpm web:dev   # the editor at http://localhost:5173
CRYSTAL_DOCS_EMAIL=… CRYSTAL_DOCS_PASSWORD=… \
  pnpm --filter landing docs:figures [--file <editor URL>] [id…]
```

The account is any account on that editor. Each run imports a new copy of the
example; `--file` reuses one imported before. Name ids to capture only those.
A figure that fails does not stop the others: the run lists it, saves a
screenshot of what the browser saw, and exits non-zero.

## Download page

`/download` (`src/components/download-page.tsx`) is a sky page, as pricing and
contact are: the title, then a Mac's Dock with Crystal among other apps over
the installers of the current stable release. It recommends the installer for the
visitor's chip and keeps the other under **Other version**. The Dock's icons
in `public/download/dock/` are each app's own icon as macOS renders it.

The page reads the uncached Stable manifest from the Crystal API in
`src/server/downloads/current-stable-release.ts`. Both updater URLs must name
the same Stable tag, version and expected architectures. A pause, malformed
manifest or unavailable API hides both installers. A pinned fallback could
offer an installer after its withdrawal.

## Toolkit

The toolkit section (`src/components/toolkit-tiles.tsx`) shows what Crystal
does, never how other tools compare. Each of `landingCopy.toolkit.rows` is a
capability in the editor's words and one sentence on what it gives you
(`detail`): the capability in ink, the sentence muted. Every capability is a
card of one frame in one grid. The rows named in `TILES` show the editor at
work: the agent building a page in the editor, its layers listed as they
land and a card's properties once selected (the `agent-build` scene), and
the same turn over MCP as Claude Code prints it (`mcp-transcript.tsx`), in a
terminal drawn as the editor's own window, light, never a terminal's black.
A tile may name a row told in a card under it (`under`: the plan you already
pay for, under MCP, its ground the providers' marks on a field of keys);
every other row is a card of text under the editor's own icon. The two cards
beside the agent stand still until pointed at: the MCP turn then goes on
from where it stands, a line at a time, holding wherever it has got to when
the pointer leaves, and the providers' field turns a little towards the
pointer as one plane (`pointer-depth.ts`). Every sentence is a claim about the product: check it
against the editor before it ships.

## Scenes

The landing's product animations are scenes: static pages under
`public/scenes/<id>.html`, built from the real product components and embedded
in the page by `SceneFrame` as inert iframes. One scene clock drives each page,
so any moment can be shown exactly, previewed, captured as video and checked.

```
scenes/
  kit/
    build.mjs        author-time helpers: render product components, compile the
                     product stylesheet, bundle the page script, write the page
    runtime/         the page script: clock, timeline helpers, host bridge, preview
    chrome/          editor pieces scenes share: the window (sidebar,
                     titlebar, canvas card) and the agent's canvas presence
  <id>/
    build.mjs        builds the scene with the kit
    scene.ts         the page script's entry
    sources/         product renders and exported images the scene uses
```

**Writing a scene.** A scene is a `SceneDefinition` whose `render(t)` sets
the page's whole discrete state at scene time `t` (stage shown, typed text,
elements present). Motion is Web Animations: `track` and `keyframesAt` for the
scene's own, and CSS keyframes from the product, which the clock positions from
the moment their element appeared (`markStart`, `presence`). Never use
`setTimeout`, `setInterval`, `Date.now()` or unseeded randomness in a scene:
time comes only from the clock, which is what makes seeking, capture and
reduced motion exact. Canvas content is per-layer images exported from Crystal
at 2×.

**Fonts** are the product's own files, copied to `public/fonts/`: the kit points
a scene's font faces there, for Latin text only (`serveFonts`).

**Editor panels** are the editor's own, never rebuilt: `kit.renderInEditor`
runs a scene's `*.capture.tsx` inside the product's `dom` test project, which
opens the scene's `.crystal` design in a real in-memory document, renders the
panels (Layers, Properties) and returns their markup. `agent-build` writes its
design one edit at a time and takes the tree after each, then selects a card
as a canvas click does and takes its properties. Frames the agent writes grow
and reveal as the editor's do (`chrome/insert-reveal.ts`: 300 ms growth,
150 ms fade per inserted band).

A scene may name **segments** (`segments: { chat: [from, to], … }`), stretches
of its timeline the page can play and loop on their own: `SceneFrame` posts
`play` with the segment in the box's `data-scene-segment`, and holds the scene
at the moment shown while the box has `data-scene-hold` or is off screen,
going on from there when it is let go or comes back; a scene starts from its
segment's start only when first played or switched to another segment. Both are attributes, so a scroll or
hover handler steers a scene without a render. `?view=<name>` marks the page
(`<html data-view>`) so one scene can be shown as two frames of one timeline,
each drawing part of it.

```bash
pnpm --filter landing scenes:build [id…]   # write public/scenes/
```

With the dev server running:

- `http://localhost:3002/scenes/<id>.html?preview` adds a scrubber with play,
  speed and a marker per labelled moment.
- `?t=<ms>` shows one moment; reduced motion shows the scene's `still`.
- `pnpm --filter landing scenes:capture <id> [--fps 60] [--scale 2] [--from ms] [--to ms]`
  writes PNG frames and, with ffmpeg installed, an MP4 to `scenes-out/`
  (ignored by git).
- `pnpm --filter landing scenes:check` loads every scene twice and seeks it
  backwards, and fails if any labelled moment or the reduced-motion still
  differs. Pixels may differ by 2/255, or by up to 8/255 when the page's state
  (every element's attributes and text, every animation's time) is exactly the
  same: Chromium repaints a moved anti-aliased edge a little differently.

Every scene stands in the same window, `renderWindow` in
`scenes/kit/chrome/window.jsx`: the product's own sidebar, titlebar, chat and
page tabs rendered with made-up files, and the white canvas card 6px off the
window's right and bottom edges. When the app shell changes, change it there
and rebuild every scene. Layers fading with `opacity` are promoted from the
start (`will-change: opacity`), or Chromium rasters them differently after the
fade. In WebKit the kit turns every promotion off (`chrome/window.css`): Safari
draws a layer at the scene's full size times the pinch zoom, however small the
page shows it, and iOS closes a page whose layers outgrow its memory.
The window is 16:10 at every size, and the sky behind it (`hero-stage.tsx`) is
measured from the window's foot in window heights, so the two scale as one.
Phones get the same window, scaled down whole.

Scrolled to, the hero's window settles on its way up the screen
(`hero-merge.ts`, on screens 900px and wider, not under reduced motion), by
the scroll position alone and the same both ways, holding only where the
screen is too low to settle on the way, and only while it settles. Reached
on the way down, the page is caught there for a moment (`catchScroll` in
`landing-motion.tsx`: at least 350ms, until the wheel is quiet, at most
600ms), so a quick scroll does not carry past it. The copy goes, and the
window becomes the `agent-turn` scene, with Claude Code's
terminal (`agent-turn.html?view=terminal`) behind its lower left, and the
section's intro comes in above with a switch: **Build in chat** or **MCP**
brings its window to the front and plays its segment, `chat` for the editor,
whose agent panel drives the canvas, `mcp` for the terminal. Clicking the
window behind does the same.
