---
name: "@repo/paint architecture"
description: "Architecture and API docs for @repo/paint"
globs: "packages/paint/**"
applyTo: "packages/paint/**"
---

# @repo/paint

Color types, style definitions, and conversions. Pure TypeScript, zero runtime dependencies. Single source of truth for everything color-related across the monorepo — engine, renderer, ui-kit, and web app all import directly.

## Folder layout

```
src/
├── types/                  — color + paint + style type definitions
│   ├── rgba.ts             — RGBA, HSVA, HSLA (normalized 0-1)
│   ├── paint.ts            — ColorStop, SolidPaint, gradient paints, Paint
│   ├── style.ts            — ColorStyle (id + name + paint, for color library)
│   └── constants.ts        — BLACK, WHITE (frozen RGBA)
├── styles/                 — node-level style types
│   ├── blend.ts            — BlendMode (16 CSS blend modes)
│   ├── fill.ts             — Fill { paint, opacity, visible, blendMode, styleId? }
│   ├── stroke.ts           — Stroke { paint, width, opacity, position, visible, blendMode }
│   ├── effect.ts           — Effect (dropShadow, innerShadow, blur, backgroundBlur)
│   └── defaults.ts         — createDefaultFill(), createDefaultStroke()
├── conversions/
│   ├── hex.ts              — rgbaToHex, rgbaToHex8, hexToRgba
│   ├── hsv.ts              — rgbaToHsva, hsvaToRgba
│   ├── hsl.ts              — rgbaToHsla, hslaToRgba
│   └── output.ts           — rgbaToPixi (0xRRGGBB), rgbaToCss, cssToPixi
├── gradient.ts             — interpolateColor, sampleGradient
└── migration.ts            — migrateFill, migrateStroke, migrateEffect (legacy → Paint)
```

## Color spaces

| Format | Shape | Range | Used for |
|--------|-------|-------|----------|
| **RGBA** | `{ r, g, b, a }` | 0–1 | Primary internal format. Node components. Math. |
| **HSVA** | `{ h, s, v, a }` | h: 0–360, s/v/a: 0–1 | Color picker (primary color space) |
| **HSLA** | `{ h, s, l, a }` | h: 0–360, s/l/a: 0–1 | Color input fields |
| **Hex** | `#RRGGBB` / `#RRGGBBAA` | — | Display, legacy storage |
| **PixiJS int** | `0xRRGGBB` | — | Renderer fills/strokes |
| **CSS string** | `rgba(r, g, b, a)` (0–255) | — | CSS style attributes |

## Paint model

```ts
type Paint = SolidPaint | GradientPaint;

interface SolidPaint          { type: 'solid'; color: RGBA; }

type GradientPaint = LinearGradientPaint | RadialGradientPaint
                  | AngularGradientPaint | DiamondGradientPaint;

interface LinearGradientPaint {
  type: 'linear-gradient';
  stops: ColorStop[];
  angle: number;               // degrees
}

interface RadialGradientPaint {
  type: 'radial-gradient';
  stops: ColorStop[];
  center: Point;
  radiusX: number;
  radiusY: number;
}

interface AngularGradientPaint {
  type: 'angular-gradient';
  stops: ColorStop[];
  center: Point;
  angle: number;
}

interface DiamondGradientPaint {
  type: 'diamond-gradient';
  stops: ColorStop[];
  center: Point;
  radiusX: number;
  radiusY: number;
}

interface ColorStop { position: number /* 0–1 */; color: RGBA; }
```

`sampleGradient(stops, t)` returns the interpolated `RGBA` at `t ∈ [0, 1]`. Used by gradient previews and renderer fills.

## Style components (used by `@repo/engine` nodes)

```ts
interface Fill {
  paint: Paint;
  opacity: number;              // 0-1
  visible: boolean;
  blendMode: BlendMode;
  styleId?: string;             // reference to a named ColorStyle
}

interface Stroke {
  paint: Paint;
  width: number;
  opacity: number;
  position: 'center' | 'inside' | 'outside';
  visible: boolean;
  blendMode: BlendMode;
  styleId?: string;
}

interface Effect {
  type: 'drop-shadow' | 'inner-shadow' | 'layer-blur' | 'background-blur';
  color?: RGBA;                 // shadow types only
  offset?: Point;               // shadow types
  blur: number;
  spread?: number;              // shadow types
  visible: boolean;
}

type BlendMode = 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten'
               | 'color-dodge' | 'color-burn' | 'hard-light' | 'soft-light'
               | 'difference' | 'exclusion' | 'hue' | 'saturation' | 'color' | 'luminosity';
```

`ColorStyle` is a named paint — used by the document-level color library (`{ id, name, paint }`). Fills/strokes reference a style via `styleId`.

## Usage

```ts
import { RGBA, Paint, SolidPaint, BLACK, WHITE } from '@repo/paint';
import { Fill, Stroke, Effect, BlendMode } from '@repo/paint';
import { rgbaToHex, hexToRgba, rgbaToPixi, cssToPixi } from '@repo/paint';
import { sampleGradient } from '@repo/paint';
```

No subpath exports — everything comes from the top-level barrel.

## Who imports this

| Package | What it uses |
|---------|--------------|
| `@repo/engine` | `Fill`, `Stroke`, `Effect` types on node components; `ColorStyle` for the document color library; migration helpers on restore |
| `@repo/renderer` | `rgbaToPixi`, `rgbaToCss` for drawing; gradient types for fill/stroke rendering; `RGBA` for effects |
| `@repo/ui-kit` | `Paint`, `RGBA`, `HSVA` for color picker components; `rgbaToHex`, `hexToRgba` for input fields |
| `apps/web` | `Paint`, `RGBA` for property hooks; `BlendMode` for dropdowns; `ColorStyle` for the color library UI |

## Conventions

- RGBA is the internal format. Convert to HSVA/HSLA only at picker/input boundaries.
- Anything writing to a PixiJS shape uses `rgbaToPixi` (24-bit int) and a separate alpha channel.
- CSS strings (`rgbaToCss`) are for CSS-driven UI, not for renderer.
- Legacy hex-string storage is migrated to `Paint` via `migration.ts` on restore.

## Testing

```bash
pnpm paint:test
pnpm paint:test:watch
```
