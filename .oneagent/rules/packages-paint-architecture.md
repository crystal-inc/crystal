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
│   ├── syntax.ts           # list/word splitting, numbers and units, number printing
│   ├── exact.ts            # print-only-when-exact check shared by every printer
│   ├── color.ts            # parseCssColor, printCssColor
│   ├── stops.ts            # CSS stop resolution, premultiplied match, clipping
│   ├── gradient.ts         # linear/radial/conic/diamond gradients
│   ├── fill.ts             # fill layer lists with opacity/blend/hidden modifiers
│   └── effect.ts           # box-shadow, blur(), backdrop-blur()
├── shader/                 # reading a program's source
│   ├── glslSyntax.ts       # parses and prints GLSL ES 3.00 and SkSL
│   ├── shaderNames.ts      # what each name of a shader means and where it is used
│   └── stillInputs.ts      # stillInputs, holdsStill: which inputs stop the clock
├── program.ts              # reading, writing and validating program definitions and inputs
├── gradient.ts             # interpolateColor, sampleGradient
├── gradientAngle.ts        # cssDegreesFromModelAngle, modelAngleFromCssDegrees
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
  angle: number; // degrees: 0 = left to right, clockwise (90 = top to bottom)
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
  angle: number; // degrees: the sweep starts at 12 o'clock at 0, clockwise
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
  scaling?: ImageScaling; // drawn enlarged: 'smooth' (absent) or 'pixelated'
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

A number in the text means what the same number means in Crystal's
inspector, so an agent writing the text and a person reading the property
panel never disagree. Readers do not round: a value is the one the text
names, at full precision (`#121212` is 18/255, as the `.crystal` v1 hex
reader stores it; `7.01%` is the double nearest 0.0701). Rounding to a text
format's precision is that format's concern (`canonicalNumber` in
`@repo/crystal-format`). Printers write at most 4 decimals (2 in a
percentage), so a value with more precision that is not an 8-bit hex channel
prints `null`. Where the text and CSS differ:

- **Gamut.** A colour outside sRGB is clipped per channel, with a note.
- **Linear angles are CSS degrees, as the inspector shows them.**
  `linear-gradient(<angle>, …)` sets only the model `angle`, never a
  `transform`. The number is CSS's and the Angle field's: `0deg` toward the
  top, turning clockwise, so `90deg` is `to right` and `180deg` `to bottom`
  (also the default). The stored model angle runs from left to right
  instead, a quarter turn behind: model = CSS − 90, through
  `modelAngleFromCssDegrees` and `cssDegreesFromModelAngle`, the same
  helpers the inspector uses. `to <corner>` is the diagonal (`to top right`
  45, `to bottom right` 135, `to bottom left` 225, `to top left` 315). The
  printer writes those eight angles as keywords and others as `<n>deg`. The
  meaning is the renderer's untransformed path: a line through the centre at
  that angle in the element's box stretched to a unit square, axis lines edge
  to edge as in CSS. On a box that is not square the stretch turns an
  off-axis line toward the box's long side (`135deg` on a wide box runs along
  its diagonal, flatter than CSS's 45° line), and `to <corner>` runs along
  the diagonal where CSS runs perpendicular to the other diagonal; only the
  four axis angles match CSS on every box. A diagonal or oblique line is also
  shorter than CSS's corner-to-corner one, so its ramp is steeper. A linear
  gradient carrying a
  `transform` (from import or a free transform) prints `null`.
- **Conic `from` is CSS's.** `conic-gradient(from <angle>)` starts the sweep
  at 12 o'clock at 0 and turns clockwise, as the angular paint does, so the
  number equals the model `angle` and the inspector's Angle field with no
  shift.
- **Interpolation.** CSS interpolates premultiplied, the renderer straight.
  A fully transparent stop takes its visible neighbour's colour (a lone one
  between two colours becomes a hard pair), which makes the two identical;
  between partly transparent stops of different colours they still differ.
- **Stops outside 0–100%** are replaced by the ramp colour at the end
  (linear, conic). A radial or diamond stop past 100% grows the shape instead.
- **Circles and px sizes** need the element size (`options.box`); without
  it the reader asks for ellipse percentages.
- **Blur is the inspector's.** `blur(n)` and `backdrop-blur(n)` are the
  effect's Blur field (model `radius`) 1:1, not CSS `filter`'s standard
  deviation (the web importer's `convertEffects`, which reads real CSS, still
  doubles it). A shadow's x, y, blur and spread are its X, Y, Blur and Spread
  fields 1:1.
- **Not readable here:** images, programs, repeating gradients, interpolation
  hints, px stop positions, `currentColor`, tokens. Free-transformed
  gradients print `null`.

## Which inputs hold a program still (`shader/`)

A program that reads `time` is redrawn on every frame, which a use of it with
speed 0 has no need of. `stillInputs(source, inputs)` answers for which inputs at 0
the clock never reaches the picture, as sets of inputs (a bit each, in their
order): one is enough, so a shader with a speed and a switch has two. The canvas
and the video export both go by this answer, for the document's programs and for
imported shaders alike.

**Any doubt means live.** A canvas that redraws for nothing costs a little; a
moving shader that stands still is broken. The answer is empty for whatever the
reader does not know, so leave a form out rather than add a rule for it.

- Every read of `time` has to be multiplied by an input while it is still only
  multiplied, in the function that reads it. The product is then the same 0 at every
  time, and what is made of it does not matter. `input > 0.5 ? time : 0.` is as good,
  with a number on both sides that are not the clock's; no other condition is.
- A compiler multiplies in any order it likes, so `time * speed * 1e38` can be
  infinity times 0. The reader follows the clock through locals, helpers and loops
  and adds up how large everything it is multiplied by can be; more than a float
  holds means live. `sin`, `fract`, `min(1e6, …)` and the like end that: no factor
  moves past them.
- A declared function with a built-in one's name means live: a call can be either.
- `time * speed / speed` is the clock to a compiler. An input whose 0 can make any
  divisor 0 stops nothing.

`holdsStill(def, sets, inputs)` applies the sets to one use, with its values as the
32-bit numbers a shader is given. The sets are worked out for inputs that are 0 or
from 1e-6 to 1e6 in size; with any other the use is live. A program whose own numbers
overflow without the clock draws noise either way.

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

Everything comes from the top-level barrel but the shader parser,
`@repo/paint/glsl-syntax`, which only a converter of shaders needs.

## Who imports this

| Package               | What it uses                                                                                                                                                    |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@repo/engine`        | `Fill`, `Stroke`, `Effect` types on node components; `createDefaultFill`/`createDefaultStroke` for factory defaults                                             |
| `@repo/renderer`      | `cssToRgb24` for packed renderer colors; gradient types for fill/stroke rendering; `RGBA` + `BLACK`/`WHITE` for effects; `stillInputs` for registering programs |
| `@repo/client-ui-kit` | `Paint`, `RGBA`, `HSVA` for color picker components; `rgbaToHex`, `hexToRgba` for input fields                                                                  |
| `@repo/product`       | `Paint`, `RGBA` for property hooks; `BlendMode` for dropdowns; `holdsStill` for the video export; the shader parser for imports                                 |

## Conventions

- RGBA is the internal format. Convert to HSVA/HSLA only at picker/input boundaries.
- Use `cssToRgb24` at packed `0xRRGGBB` boundaries and `cssToRgba32` where straight alpha is carried in `0xRRGGBBAA`.
- CSS strings (`rgbaToCss`) are for CSS-driven UI, not for renderer.

## Testing

```bash
pnpm paint:test
pnpm --filter @repo/paint test:watch
```
