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
├── types/                  — all type definitions (no runtime)
│   ├── rgba.ts             — RGBA, HSVA, HSLA (normalized 0-1) + isRGBA guard
│   ├── paint.ts            — ColorStop, SolidPaint, gradient paints, Paint
│   ├── blend.ts            — BlendMode (16 CSS blend modes)
│   ├── fill.ts             — Fill { paint, opacity, visible, blendMode?, referenceId? }
│   ├── stroke.ts           — Stroke { paint, width, opacity, position, visible, blendMode?, referenceId? }
│   └── effect.ts           — Effect + EffectType ('dropShadow' | 'innerShadow' | 'blur' | 'backgroundBlur')
├── constants/
│   └── colors.ts           — BLACK, WHITE (frozen RGBA)
├── styles/
│   └── defaults.ts         — createDefaultFill(), createDefaultStroke(), solidFill(color, opts?)
├── conversions/
│   ├── hex.ts              — rgbaToHex, rgbaToHex8, hexToRgba
│   ├── hsv.ts              — rgbaToHsva, hsvaToRgba
│   ├── hsl.ts              — rgbaToHsla, hslaToRgba
│   └── output.ts           — rgbaToCss, cssToRgb24, cssToRgba32
└── gradient.ts             — interpolateColor, sampleGradient
```

## Color spaces

| Format | Shape | Range | Used for |
|--------|-------|-------|----------|
| **RGBA** | `{ r, g, b, a }` | 0–1 | Primary internal format. Node components. Math. |
| **HSVA** | `{ h, s, v, a }` | h: 0–360, s/v/a: 0–1 | Color picker (primary color space) |
| **HSLA** | `{ h, s, l, a }` | h: 0–360, s/l/a: 0–1 | Color input fields |
| **Hex** | `#RRGGBB` / `#RRGGBBAA` | — | Display, legacy storage |
| **RGB24 int** | `0xRRGGBB` | — | Renderer fills/strokes and background colors |
| **CSS string** | `rgba(r, g, b, a)` (0–255) | — | CSS style attributes |

## Paint model

```ts
type Paint = SolidPaint | GradientPaint | ImagePaint;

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
  radius: { x: number; y: number };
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
  radius: { x: number; y: number };
}

interface ColorStop { position: number /* 0–1 */; color: RGBA; }

// Image fill — only a content-hash HANDLE lives on the paint; the bytes resolve
// against the document's image registry (`WorkspaceDoc.getImage`).
type ImageScaleMode = 'fill' | 'fit' | 'crop' | 'tile';

interface ImagePaint {
  type: 'image';
  imageHash: string;            // resolves bytes against the doc image registry
  scaleMode: ImageScaleMode;    // how the texture fits the node's box
}
```

`sampleGradient(stops, t)` returns the interpolated `RGBA` at `t ∈ [0, 1]`. Used by gradient previews and renderer fills.

## Style components (used by `@repo/engine` nodes)

```ts
interface Fill {
  paint: Paint;
  opacity: number;              // 0-1
  visible: boolean;
  blendMode?: BlendMode;
  referenceId?: string;         // lazy stable handle for variable binding etc.
}

interface Stroke {
  paint: Paint;
  width: number;
  opacity: number;
  position: 'inside' | 'outside' | 'center';
  visible: boolean;
  blendMode?: BlendMode;
  referenceId?: string;
}

interface Effect {
  type: EffectType;             // 'dropShadow' | 'innerShadow' | 'blur' | 'backgroundBlur'
  visible: boolean;
  color?: RGBA;                 // shadow types only
  offset?: { x: number; y: number };
  radius: number;               // blur amount
  spread?: number;              // shadow types
  referenceId?: string;
}

type BlendMode = 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten'
               | 'color-dodge' | 'color-burn' | 'hard-light' | 'soft-light'
               | 'difference' | 'exclusion' | 'hue' | 'saturation' | 'color' | 'luminosity';
```

`referenceId` is a lazy handle generated when an external system (variable binding, animation, component override) first needs to refer to this specific fill/stroke/effect inside its parent's array. It's not entity identity — moving the fill to a different node keeps the same handle.

## Usage

```ts
import { type RGBA, type Paint, type SolidPaint, BLACK, WHITE } from '@repo/paint';
import { type Fill, type Stroke, type Effect, type EffectType, type BlendMode } from '@repo/paint';
import { rgbaToHex, hexToRgba, cssToRgb24, cssToRgba32 } from '@repo/paint';
import { sampleGradient } from '@repo/paint';
import { createDefaultFill, createDefaultStroke } from '@repo/paint';
```

No subpath exports — everything comes from the top-level barrel.

## Who imports this

| Package | What it uses |
|---------|--------------|
| `@repo/engine` | `Fill`, `Stroke`, `Effect` types on node components; `createDefaultFill`/`createDefaultStroke` for factory defaults |
| `@repo/renderer` | `cssToRgb24` for packed renderer colors; gradient types for fill/stroke rendering; `RGBA` + `BLACK`/`WHITE` for effects |
| `@repo/ui-kit` | `Paint`, `RGBA`, `HSVA` for color picker components; `rgbaToHex`, `hexToRgba` for input fields |
| `apps/web` | `Paint`, `RGBA` for property hooks; `BlendMode` for dropdowns |

## Conventions

- RGBA is the internal format. Convert to HSVA/HSLA only at picker/input boundaries.
- Use `cssToRgb24` at packed `0xRRGGBB` boundaries and `cssToRgba32` where straight alpha is carried in `0xRRGGBBAA`.
- CSS strings (`rgbaToCss`) are for CSS-driven UI, not for renderer.

## Testing

```bash
pnpm paint:test
pnpm paint:test:watch
```
