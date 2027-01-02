<p align="center">
  <a href="https://crystal.design">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/crystal-banner-dark.webp" />
      <img src=".github/assets/crystal-banner.webp" alt="Crystal: an open source agentic design editor" />
    </picture>
  </a>
</p>

<p align="center">
  <a href="https://crystal.design/download?utm_source=github&amp;utm_medium=readme&amp;utm_campaign=readme_hero"><picture><source media="(prefers-color-scheme: dark)" srcset=".github/assets/buttons/download-dark.svg" /><img src=".github/assets/buttons/download-light.svg" height="40" alt="Download for Mac" /></picture></a>
  <a href="https://github.com/crystal-inc/crystal"><picture><source media="(prefers-color-scheme: dark)" srcset=".github/assets/buttons/star-dark.svg" /><img src=".github/assets/buttons/star-light.svg" height="40" alt="Star on GitHub" /></picture></a>
  <a href="https://crystal.design"><picture><source media="(prefers-color-scheme: dark)" srcset=".github/assets/buttons/website-dark.svg" /><img src=".github/assets/buttons/website-light.svg" height="40" alt="Website" /></picture></a>
  <a href="https://x.com/crystal_dsgn"><picture><source media="(prefers-color-scheme: dark)" srcset=".github/assets/buttons/x-dark.svg" /><img src=".github/assets/buttons/x-light.svg" height="40" alt="Follow us on X" /></picture></a>
</p>

## Crystal × Blood

We wrote 13,500 lines of [Blood](https://github.com/anomalyco/blood) to see
if we could make Crystal’s canvas faster. We ported scene traversal, tile
management and parts of the drawing pipeline. Rust still owns the native
bindings. Both versions use Skia, Metal and the full Crystal editor.

**Pan latency barely changed.** Switching renderers changed median latency
by less than 0.6 ms. Letting AppKit preview a gesture while the editor
processed it saved 2–3 ms with either renderer.

| Renderer     | Gesture handling |   Median |      p95 |
| ------------ | ---------------- | -------: | -------: |
| Rust         | Standard         | 33.62 ms | 39.29 ms |
| Blood + Rust | Standard         | 34.18 ms | 39.92 ms |
| Rust         | AppKit preview   | 31.54 ms | 37.88 ms |
| Blood + Rust | AppKit preview   | 31.28 ms | 37.90 ms |

Each row covers 2,160 pan inputs on a 10,000-object document on an Apple M1.
We timed each input until Metal displayed a frame that reached or passed
the requested position.

**Rust won 47 of 48 paired runs** when we measured the renderer alone with
matching work per frame. The biggest gap came from zooming.

[See the renderer results and run the benchmarks](packages/render-core/BLOOD.md#benchmark-results) ·
[Browse the Blood code](packages/render-core/src/blood)

This branch is a macOS experiment. The download links install the regular
release of Crystal.

## Meet Crystal

As code gets faster to write, designers can try more ideas before committing
to one. Crystal makes it easy to explore those ideas with agents and refine
them by hand on the same native canvas.

Your agent can lay out several versions of a screen side by side while you
keep working on the original. Every frame, text layer and vector path stays
editable.

## Download

[![Download for macOS](.github/assets/badges/macos.svg)](https://crystal.design/download?utm_source=github&utm_medium=readme&utm_campaign=readme_download)
[![Join the Windows waitlist](.github/assets/badges/windows.svg)](https://crystal.design/download?for=waitlist&utm_source=github&utm_medium=readme&utm_campaign=readme_waitlist)
[![Join the Linux waitlist](.github/assets/badges/linux.svg)](https://crystal.design/download?for=waitlist&utm_source=github&utm_medium=readme&utm_campaign=readme_waitlist)

Crystal is free to
[download](https://crystal.design/download?utm_source=github&utm_medium=readme&utm_campaign=readme_download)
for Mac. Open the `.dmg`, drag Crystal to your Applications folder and start
designing. On Windows or Linux,
[join the waitlist](https://crystal.design/download?for=waitlist&utm_source=github&utm_medium=readme&utm_campaign=readme_waitlist)
and we’ll email you when it’s ready.

## Inside Crystal

### Design with your agent of choice

Crystal’s [built-in chat](https://crystal.design/docs/agents/built-in-agent) supports
**Claude Code, Codex, Gemini CLI, OpenCode, GitHub Copilot and 35 more**.
Use your existing subscription or API key. There are no Crystal credits to buy.

Your agent can work from a selection or pick up feedback from a comment
thread. You’ll see the changes on the canvas as they happen, and you can
keep designing alongside it.

<details>
<summary>See all 40 agent integrations</summary>

<table>
  <tr>
    <td width="164">Amp</td>
    <td width="164">Cortex Code</td>
    <td width="164">Gemini CLI</td>
    <td width="164">Junie</td>
    <td width="164">Nova</td>
  </tr>
  <tr>
    <td width="164">Auggie CLI</td>
    <td width="164">Corust Agent</td>
    <td width="164">GitHub Copilot</td>
    <td width="164">Kilo</td>
    <td width="164">OpenCode</td>
  </tr>
  <tr>
    <td width="164">Autohand Code</td>
    <td width="164">crow-cli</td>
    <td width="164">GitLab Duo</td>
    <td width="164">Kimchi</td>
    <td width="164">pi ACP</td>
  </tr>
  <tr>
    <td width="164">Bob</td>
    <td width="164">Cursor</td>
    <td width="164">GLM Agent</td>
    <td width="164">Kimi Code</td>
    <td width="164">Poolside</td>
  </tr>
  <tr>
    <td width="164">Claude Code</td>
    <td width="164">Devin</td>
    <td width="164">Google Antigravity</td>
    <td width="164">Kiro CLI</td>
    <td width="164">Qoder CLI</td>
  </tr>
  <tr>
    <td width="164">Cline</td>
    <td width="164">DimCode</td>
    <td width="164">goose</td>
    <td width="164">MiniMax Code</td>
    <td width="164">Qwen Code</td>
  </tr>
  <tr>
    <td width="164">Codebuddy Code</td>
    <td width="164">Dirac</td>
    <td width="164">Grok Build</td>
    <td width="164">Mistral Vibe</td>
    <td width="164">siGit Code</td>
  </tr>
  <tr>
    <td width="164">Codex</td>
    <td width="164">Factory Droid</td>
    <td width="164">Harn</td>
    <td width="164">Muse Code</td>
    <td width="164">Stakpak</td>
  </tr>
</table>

</details>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/crystal-lumen-dark.webp" />
  <img src=".github/assets/crystal-lumen.webp" alt="Lumen’s pricing page in Crystal, with the prompt and the agent’s reply in the chat beside the canvas" />
</picture>

### Bring your own agent with MCP

Don’t see your agent in Crystal? [Connect it through MCP](https://crystal.design/docs/agents/connect-your-agent).
Any agent on the same Mac that supports local MCP servers can use the same
design tools as Crystal’s built-in chat. Work from your terminal or code editor
and watch the design take shape on the canvas.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/crystal-local-dark.webp" />
  <img src=".github/assets/crystal-local.webp" alt="Claude Code reading, editing and checking a pricing page in Crystal over MCP" />
</picture>

### Designs that read like code

Every design is also text, in the [`.crystal` format](https://crystal.design/docs/agents/crystal-format).
It looks like JSX, which agents know as well as HTML, if not better.

That makes it easier to turn a design into code. Your agent reads the exact
layout, spacing and components instead of guessing them from a screenshot. And
you are not limited to what HTML can do: variants, vector paths and GPU programs
are built in.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/crystal-format-dark.webp" />
  <img src=".github/assets/crystal-format.webp" alt="A short .crystal file open in an editor: a card with a photo, a title and a button" />
</picture>

### Custom GPU programs

Describe a visual effect and your agent writes a [GPU program](https://crystal.design/docs/editor/programs)
that runs live in Crystal’s native renderer. It can draw a custom fill, transform
an image or make a layer respond to the pointer.

Your agent can add controls to the properties panel so you can fine-tune the
effect by hand. Reuse the program across layers or export an animation as MP4.

[![Three red image effects: a tulip in halftone dots, a horse drawn in lines and an octopus in bitmap dots](.github/assets/crystal-effects.webp)](https://crystal.design/#effects)

### Performance on large canvases

Keep entire flows, mobile layouts and dozens of variations on one canvas.
Crystal’s native renderer is built to keep panning, zooming and editing
responsive as your file grows. One of our performance tests selects and drags
**10,005 objects at once**.

![More than a hundred red artworks on one canvas, a tulip and the tiles around it selected](.github/assets/crystal-canvas.webp)

### Hands-on editing

Design by hand with frames, [auto layout](https://crystal.design/docs/editor/frames-and-auto-layout),
typography and [vector tools](https://crystal.design/docs/editor/vectors) for freehand
drawing and precise Bézier curves. [Import Figma files and web pages](https://crystal.design/docs/files/import)
as editable layers, then [export](https://crystal.design/docs/files/export) at multiple
sizes as PNG, JPG, SVG or PDF.

![A row of five pictures in an auto layout frame, a swan, a lemon slice, a leopard, a cactus and a jellyfish, with the 34 px gap between them being adjusted](.github/assets/crystal-editing.webp)

### Design variations

Your agent can use your existing [components](https://crystal.design/docs/editor/components)
and [design tokens](https://crystal.design/docs/editor/design-tokens) to explore new
directions within your design system. Compare variations side by side and
see how each one looks across themes.

![Ten Start free buttons with variations in shape, fill, icon and focus treatment](.github/assets/crystal-buttons.webp)

## Contributing

[![Report a bug](.github/assets/badges/bug.svg)](https://github.com/crystal-inc/crystal/issues/new?template=bug_report.yml)
[![Share an idea](.github/assets/badges/idea.svg)](https://github.com/crystal-inc/crystal/issues/new?template=feature_request.yml)

Found a bug you can fix? Open an issue first, then send a pull request.
Tests and documentation improvements are welcome too. We design new features
ourselves, so share those as ideas instead of pull requests.

The [development guide](docs/development.md) shows how to build and test the
core packages.

[Contributing guide](.github/CONTRIBUTING.md) · [Code of conduct](.github/CODE_OF_CONDUCT.md) · [Security](.github/SECURITY.md) · [Trademarks](.github/TRADEMARKS.md)
