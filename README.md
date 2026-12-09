<p align="center">
  <a href="https://crystal.design">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/crystal-mark-dark.svg" />
      <img src=".github/assets/crystal-mark-light.svg" width="72" alt="Crystal" />
    </picture>
  </a>
</p>

<h1 align="center">Crystal</h1>

<p align="center">
  <b>Less repetition. More imagination.</b><br />
  A design editor for user interfaces, with AI agents that work on the canvas next to you.
</p>

<p align="center">
  <a href="https://crystal.design">Website</a> ·
  <a href="https://github.com/crystal-inc/crystal/issues/new/choose">Report a bug</a> ·
  <a href="https://github.com/crystal-inc/crystal/issues/new/choose">Share an idea</a> ·
  <a href=".github/CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-blue" /></a>
  <img alt="macOS" src="https://img.shields.io/badge/macOS-native-black?logo=apple" />
  <img alt="Status: early access" src="https://img.shields.io/badge/status-early%20access-7c5bf5" />
</p>

<br />

## Why Crystal

Most of designing a product is not the idea. It is the tenth button, the third
variant of a card, the spacing you fix on every screen. Crystal is built to take
that work off your hands, so more of your time goes into the part only you can
do.

You get a full design canvas, and an agent that reads and edits the same
document you do. You see every change it makes as it makes it, and you can keep
working while it does.

## What's inside

### A canvas for real product work

Frames, shapes, polygons and stars, text, the pen and the pencil, on a fast
canvas drawn by Crystal's own rendering engine. **Components** with variants
and instances, **design tokens** with themes, and **auto layout**, so a design
behaves like the interface it describes.

### Agents on your canvas

Describe what you need and an agent designs it on the canvas, live: a screen,
three directions for a landing page, a component set built on your tokens.
For bigger tasks it splits the work between several agents, each in its own
frame. The agent runs on **Claude Code or Codex on your Mac**, signed in with
your own account.

### Visuals you can't draw by hand

Ask the agent for an animated gradient, a glow or a texture, and it writes a
**program**: a small shader used as a fill or an effect. Tune it with the knobs
it adds to the properties panel, and play its animation right on the canvas.

### Comments

Pin a comment to any element, and hand the thread to an agent when you want it
to make the change.

### Bring in what you already have

- **Any web page**: paste a URL and get editable layers, with the page's fonts
  and images.
- **Figma files**: open a `.fig` file as a new Crystal file.

### Works with your tools

- **Export** to PNG, JPG, SVG and PDF, or record an MP4 of an animated layer.
- **Claude Code, Codex and Cursor** connect to Crystal over MCP and can read
  and edit the file you have open. The app sets this up for you.
- **`.crystal` files** are plain text that people and agents can both read.

## Get Crystal

Crystal runs as a native app for macOS and is in early access. Visit
[crystal.design](https://crystal.design) to join.

## Contributing

Crystal is in active development. Bug reports, ideas and bug fixes are welcome:
start with an issue, and read [CONTRIBUTING.md](.github/CONTRIBUTING.md)
before you open a pull request. We design new features ourselves, so we do not
take feature pull requests. Please follow the
[Code of Conduct](.github/CODE_OF_CONDUCT.md), and report security issues as
described in [SECURITY.md](.github/SECURITY.md).

To build from source, see [docs/development.md](docs/development.md). Running
the full app currently needs a server that is not yet public.

## License

Crystal is licensed under [AGPL-3.0](LICENSE). A package with a `LICENSE` file
of its own is licensed under that file instead. The Crystal name and logo are
covered by [TRADEMARKS.md](.github/TRADEMARKS.md). Third-party names and logos
in this repository belong to their owners and are not licensed under AGPL-3.0.
