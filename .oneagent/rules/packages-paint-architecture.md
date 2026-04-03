---
name: "@repo/paint architecture"
description: "Architecture and API docs for @repo/paint"
globs: "packages/paint/**"
applyTo: "packages/paint/**"
---

# @repo/paint

Pure TypeScript color types, style definitions, and conversion utilities. Zero runtime dependencies.

## Purpose

Single source of truth for color and style types used across the entire monorepo — engine, renderer, ui-kit, and web app all import from `@repo/paint` directly. No re-exports.

## Structure

```
src/
  types/              — color type definitions
    rgba.ts           — RGBA, HSVA, HSLA (normalized 0-1 floats)
    paint.ts          — ColorStop, SolidPaint, LinearGradientPaint, RadialGradientPaint,
                        AngularGradientPaint, DiamondGradientPaint, GradientPaint, Paint
    style.ts          — ColorStyle (id + name + paint, for document color library)
    constants.ts      — BLACK, WHITE (frozen RGBA constants)

  styles/             — node style definitions
    blend.ts          — BlendMode (16 CSS blend modes)
    fill.ts           — Fill (paint + opacity + visibility + blendMode + styleId)
    stroke.ts         — Stroke (paint + width + opacity + position + visibility + blendMode)
    effect.ts         — Effect (dropShadow, innerShadow, blur, backgroundBlur)
    defaults.ts       — createDefaultFill(), createDefaultStroke()

  conversions/        — color space conversions
    hex.ts            — rgbaToHex, rgbaToHex8, hexToRgba
    hsv.ts            — rgbaToHsva, hsvaToRgba
    hsl.ts            — rgbaToHsla, hslaToRgba
    output.ts         — rgbaToPixi (0xRRGGBB), rgbaToCss (rgba string), cssToPixi (CSS → PixiJS int)

  gradient.ts         — interpolateColor, sampleGradient (gradient stop interpolation)
  migration.ts        — migrateFill, migrateStroke, migrateEffect (legacy hex → Paint/RGBA)
```

## Usage

```ts
import { RGBA, Paint, SolidPaint, BLACK, WHITE } from '@repo/paint'
import { Fill, Stroke, Effect, BlendMode } from '@repo/paint'
import { rgbaToHex, hexToRgba, rgbaToPixi, cssToPixi } from '@repo/paint'
import { sampleGradient } from '@repo/paint'
```

## Who imports this

| Package | What it uses |
|---------|-------------|
| `@repo/engine` | Fill, Stroke, Effect types in node components; ColorStyle in SceneGraph; migration on restore |
| `@repo/renderer` | rgbaToPixi, rgbaToCss for rendering; gradient types for fill/stroke drawing; RGBA for effects |
| `@repo/ui-kit` | Paint, RGBA, HSVA for color picker components; rgbaToHex, hexToRgba for inputs |
| `apps/web` | Paint, RGBA for property hooks; rgbaToHex for labels; ColorStyle for color library; BlendMode for dropdowns |

## Color Spaces

- **RGBA** — `{ r, g, b, a }` normalized 0-1. Primary internal format.
- **HSVA** — `{ h, s, v, a }` where h is 0-360, rest 0-1. Used by color picker.
- **HSLA** — `{ h, s, l, a }` same ranges. Used by color input fields.
- **Hex** — `#RRGGBB` or `#RRGGBBAA` strings. Used for display and legacy data.
- **PixiJS** — `0xRRGGBB` integer. Used by renderer for fill/stroke colors.
- **CSS** — `rgba(r, g, b, a)` string with 0-255 channels. Used for CSS style attributes.

## Paint Model

```
Paint = SolidPaint | GradientPaint

SolidPaint        = { type: 'solid', color: RGBA }
GradientPaint     = Linear | Radial | Angular | Diamond

LinearGradientPaint  = { type: 'linear-gradient', stops: ColorStop[], angle: number }
RadialGradientPaint  = { type: 'radial-gradient', stops: ColorStop[], center, radiusX, radiusY }
AngularGradientPaint = { type: 'angular-gradient', stops: ColorStop[], center, angle }
DiamondGradientPaint = { type: 'diamond-gradient', stops: ColorStop[], center, radiusX, radiusY }
```

## Testing

```bash
pnpm --filter=@repo/paint test        # 46 tests
pnpm --filter=@repo/paint test:watch  # watch mode
```
