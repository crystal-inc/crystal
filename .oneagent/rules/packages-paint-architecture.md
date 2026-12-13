---
name: "@repo/paint architecture"
description: "Architecture and API docs for @repo/paint"
globs: "packages/paint/**"
applyTo: "packages/paint/**"
paths:
  - "packages/paint/**"
---

# @repo/paint

Color, paint, stroke, effect, blend, and conversion primitives. The package is pure TypeScript and depends only on `@repo/shared` for shared value helpers and `culori` for OKLCH conversion. Engine, renderer, ui-kit, and the web app import these values directly.

## Folder layout

```
src/
├── types/                  # all type definitions (no runtime)
│   ├── rgba.ts             # RGBA, HSVA, HSLA, OKLCHA + isRGBA guard
│   ├── paint.ts            # solid/gradient/image paints + gradient transforms
│   ├── blend.ts            # BlendMode (16 CSS blend modes)
│   ├── fill.ts             # Fill { paint, opacity, visible, blendMode?, referenceId? }
│   ├── stroke.ts           # Stroke + uniform/per-side StrokeWeight
│   ├── imageAdjustments.ts # image tone controls, clamping, wire order
│   └── effect.ts           # Effect + EffectType
├── constants/
│   └── colors.ts           # BLACK, WHITE (frozen RGBA)
├── styles/
│   ├── defaults.ts         # createDefaultFill(), createDefaultStroke(), solidFill()
│   └── strokeWeight.ts     # scalar reduction, collapse, validation, parsing
├── conversions/
│   ├── hex.ts              # rgbaToHex, rgbaToHex8, hexToRgba
│   ├── hsv.ts              # rgbaToHsva, hsvaToRgba
│   ├── hsl.ts              # rgbaToHsla, hslaToRgba
│   ├── oklch.ts            # rgbaToOklch, oklchToRgba
│   ├── output.ts           # rgbaToCss, cssToRgb24, cssToRgba32
│   └── parse.ts            # parseColorString: the one total CSS-string reader
├── css/                    # CSS value codecs: read and print CSS syntax exactly
│   ├── result.ts           # CssParseResult, CssDiagnostic (expected/got/at/hint), CssNote
│   ├── syntax.ts           # list/word splitting, numbers and units, model precision
│   ├── exact.ts            # print-only-when-exact check shared by every printer
│   ├── color.ts            # parseCssColor, printCssColor
│   ├── stops.ts            # CSS stop resolution, premultiplied match, clipping
│   ├── gradient.ts         # linear/radial/conic/diamond gradients
│   ├── fill.ts             # fill layer lists with opacity/blend/hidden modifiers
│   └── effect.ts           # box-shadow, blur(), backdrop-blur()
├── gradient.ts             # interpolateColor, sampleGradient
├── colorStop.ts            # stable-id color-stop construction
└── equality.ts             # structural paint/fill/stroke equality
```

## Color spaces

| Format         | Shape                      | Range                      | Used for                                        |
| -------------- | -------------------------- | -------------------------- | ----------------------------------------------- |
| **RGBA**       | `{ r, g, b, a }`           | 0–1                        | Primary internal format. Node components. Math. |
| **HSVA**       | `{ h, s, v, a }`           | h: 0–360, s/v/a: 0–1       | Color picker (primary color space)              |
| **HSLA**       | `{ h, s, l, a }`           | h: 0–360, s/l/a: 0–1       | Color input fields                              |
| **OKLCHA**     | `{ l, c, h, a }`           | normalized lightness/alpha | Perceptual color conversion                     |
| **Hex**        | `#RRGGBB` / `#RRGGBBAA`    | -                          | Display, legacy storage                         |
| **RGB24 int**  | `0xRRGGBB`                 | -                          | Renderer fills/strokes and background colors    |
| **CSS string** | `rgba(r, g, b, a)` (0–255) | -                          | CSS style attributes                            |

## Paint model

```ts
type Paint = SolidPaint | GradientPaint | ImagePaint;

interface SolidPaint {
  type: 'solid';
  color: RGBA;
}

type GradientPaint =
  | LinearGradientPaint
  | RadialGradientPaint
  | AngularGradientPaint
  | DiamondGradientPaint;

interface LinearGradientPaint {
  type: 'linear-gradient';
  stops: ColorStop[];
  angle: number; // degrees
  transform?: GradientTransform;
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

interface ColorStop {
  position: number /* 0–1 */;
  color: RGBA;
}

// Image fill: only a content-hash HANDLE lives on the paint; the bytes resolve
// against the document's image registry (`WorkspaceDoc.getImage`).
type ImageScaleMode = 'fill' | 'fit' | 'crop' | 'tile';

interface ImagePaint {
  type: 'image';
  imageHash: string; // resolves bytes against the doc image registry
  scaleMode: ImageScaleMode; // how the texture fits the node's box
  adjustments?: ImageAdjustments;
  cropTransform?: GradientTransform;
  tileScale?: number;
}
```

`sampleGradient(stops, t)` returns the interpolated `RGBA` at `t ∈ [0, 1]`. Used by gradient previews and renderer fills.

## Style components (used by `@repo/engine` nodes)

```ts
interface Fill {
  paint: Paint;
  opacity: number; // 0-1
  visible: boolean;
  blendMode?: BlendMode;
  referenceId?: string; // lazy stable handle for Token binding etc.
}

interface Stroke {
  paint: Paint;
  weight: StrokeWeight; // SideValue<number>
  opacity: number;
  position: 'inside' | 'outside' | 'center';
  visible: boolean;
  blendMode?: BlendMode;
  referenceId?: string;
}

interface Effect {
  type: EffectType; // 'dropShadow' | 'innerShadow' | 'blur' | 'backgroundBlur'
  visible: boolean;
  color?: RGBA; // shadow types only
  offset?: { x: number; y: number };
  radius: number; // blur amount
  spread?: number; // shadow types
  referenceId?: string;
}

type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion'
  | 'hue'
  | 'saturation'
  | 'color'
  | 'luminosity';
```

`StrokeWeight` is the paint-domain alias for `SideValue<number>`. Generic
uniform/per-side operations come from `@repo/shared`; `strokeWeight.ts` contains
only stroke-specific semantics.

`referenceId` is a lazy handle generated when an external system (Token binding, animation, component override) first needs to refer to this specific fill/stroke/effect inside its parent's array. It's not entity identity: moving the fill to a different node keeps the same handle.

## CSS value codecs (`css/`)

Pure functions between CSS value syntax and the paint model, for readers and
writers of text (the `.crystal` agent dialect). Every reader returns a
`CssParseResult`: the value plus `notes` for things read inexactly, or **all**
diagnostics as `{ expected, got, at?, hint? }`, never an exception. The caller
adds its own context (op, node, attribute). Every printer returns `null` unless
reading its text back gives exactly the same model value (stop `id`s and
`referenceId`s aside, which the caller carries over), so a caller falls back to
its JSON form rather than print something lossy.

| Reader / printer                        | Syntax                                                                                |
| --------------------------------------- | ------------------------------------------------------------------------------------- |
| `parseCssColor` / `printCssColor`       | any CSS Color 4 colour in; hex out when exact, else `color(srgb r g b / a)`           |
| `parseCssGradient` / `printCssGradient` | `linear-`, `radial-`, `conic-gradient()` and Crystal's `diamond-gradient()`           |
| `parseCssFills` / `printCssFills`       | layer list, **first on top**, each `<paint> [<n>%] [<blend>] [hidden]`; `none`        |
| `parseCssEffects` / `printCssEffects`   | `[inset] x y [blur [spread]] <color> [<blend>] [hidden]`, `blur()`, `backdrop-blur()` |

Numbers are lowered to 4 decimals, the `.crystal` canonical precision.
Where CSS and the paint model differ:

- **Gamut.** A colour outside sRGB is clipped per channel, with a note.
- **Linear angles** are read in the element's normalised box, as CSS lays them
  out on a square. Axis angles and `to <corner>` are exact on any element; an
  oblique angle on a non-square element is stretched with it. The model's
  untransformed linear line is unit length, which only matches CSS on axis
  angles, so an oblique angle is stored with the `transform` CSS implies
  (`cssLinearTransform`). An untransformed oblique gradient prints `null`.
- **Interpolation.** CSS interpolates premultiplied, the renderer straight.
  A fully transparent stop takes its visible neighbour's colour (a lone one
  between two colours becomes a hard pair), which makes the two identical;
  between partly transparent stops of different colours they still differ.
- **Stops outside 0–100%** are replaced by the ramp colour at the end
  (linear, conic). A radial or diamond stop past 100% grows the shape instead.
- **Circles and px sizes** need the element size (`options.box`); without
  it the reader asks for ellipse percentages.
- **Blur.** `blur(n)` is the standard deviation, as in CSS `filter`; the
  model radius is `2n`. Shadow blur is 1:1, as in `convertEffects`.
- **Not readable here:** images, programs, repeating gradients, interpolation
  hints, px stop positions, `currentColor`, tokens. Free-transformed
  gradients print `null`.

## Usage

```ts
import {
  type RGBA,
  type Paint,
  type SolidPaint,
  BLACK,
  WHITE,
} from '@repo/paint';
import {
  type Fill,
  type Stroke,
  type Effect,
  type EffectType,
  type BlendMode,
} from '@repo/paint';
import { rgbaToHex, hexToRgba, cssToRgb24, cssToRgba32 } from '@repo/paint';
import { rgbaToOklch, oklchToRgba } from '@repo/paint';
import { sampleGradient } from '@repo/paint';
import { createDefaultFill, createDefaultStroke } from '@repo/paint';
import { uniformValue, perSideValue } from '@repo/shared';
```

No subpath exports: everything comes from the top-level barrel.

## Who imports this

| Package               | What it uses                                                                                                            |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `@repo/engine`        | `Fill`, `Stroke`, `Effect` types on node components; `createDefaultFill`/`createDefaultStroke` for factory defaults     |
| `@repo/renderer`      | `cssToRgb24` for packed renderer colors; gradient types for fill/stroke rendering; `RGBA` + `BLACK`/`WHITE` for effects |
| `@repo/client-ui-kit` | `Paint`, `RGBA`, `HSVA` for color picker components; `rgbaToHex`, `hexToRgba` for input fields                          |
| `@repo/product`       | `Paint`, `RGBA` for property hooks; `BlendMode` for dropdowns                                                           |

## Conventions

- RGBA is the internal format. Convert to HSVA/HSLA only at picker/input boundaries.
- Use `cssToRgb24` at packed `0xRRGGBB` boundaries and `cssToRgba32` where straight alpha is carried in `0xRRGGBBAA`.
- CSS strings (`rgbaToCss`) are for CSS-driven UI, not for renderer.

## Testing

```bash
pnpm paint:test
pnpm --filter @repo/paint test:watch
```
