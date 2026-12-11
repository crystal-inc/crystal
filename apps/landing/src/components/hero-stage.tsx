'use client';

import { useCallback, type JSX } from 'react';
import { BRAND_NOISE, connectShaderCanvas } from './shader-canvas';

/**
 * Light from below, behind the editor window: the page stays white behind the
 * navigation, the copy and the top of the window, then the sky opens downwards
 * into our blue: a fan of light in the middle, widest and palest behind the
 * window, opening as it falls, and the sides sinking through cobalt into night
 * navy. Below the window the light rises back into white before the next
 * section. Inside the blue lies the brand's fog (`field-grain-fog`,
 * grain-fog.tsx): drifting fog, dark pockets and film grain, which thin out as
 * the light turns pale.
 *
 * The sky hangs on the window's foot: every height is a share of the window's
 * height, measured up or down from there, so window and sky are one picture at
 * any size. Only its widths follow the page, as the band runs edge to edge.
 *
 * Designed in Crystal as "Hero sky F" (program `hero-sky`, shape "Fan from
 * below", turned upside down).
 */
const SKY = {
  // Heights, in window heights.
  /** Above the window's foot, where the white opens into the sky. */
  dawn: 0.82,
  /** From there down to where the sky is darkest. */
  depth: 0.88,
  /** How far the fan falls before it has faded to a third. */
  reach: 0.66,
  /** Above the foot, where the light starts rising back into white. */
  footFrom: 0.24,
  /** Below the foot, where it is white again: the hero's end (--hero-sky-foot). */
  footTo: 0.22,
  /** The fog's size. */
  fog: 0.36,

  /** Share of the depth, from the white down, over which the sky is still brightening. */
  lightFor: 0.55,
  /** The fan's half-width where it starts, in page widths, and its opening in degrees. */
  halfWidth: 0.73,
  spread: 32,
  /** A page this many window heights wide has fog of the size above; a wider one, larger. */
  fogPage: 1.9,
  /** How much fog over the sky, and its dark pockets (`depth`). */
  fogAmount: 0.6,
  pockets: 0.65,
  grain: 0.55,
  /**
   * How far the edges where the sky meets the white (above it and below the
   * window) rise and fall along the page, and the length of one swell.
   */
  swell: 0.12,
  swellLength: 1.1,
} as const;

const SOURCE = `
uniform float whiteLine;
uniform float depth;
uniform float halfWidth;
uniform float spreadTan;
uniform float reach;
uniform float lightFor;
uniform float footFrom;
uniform float footTo;
uniform float fogAmount;
uniform float fogScale;
uniform float pockets;
uniform float grain;
uniform float swellHeight;
uniform float swellLength;

const vec3 nightColor = vec3(0.03, 0.05, 0.13);
const vec3 baseColor = vec3(0.0745, 0.2118, 0.7686);
const vec3 deepColor = vec3(0.0392, 0.1216, 0.4784);
const vec3 hazeColor = vec3(0.7882, 0.8314, 0.9686);
const vec3 pale = vec3(0.86, 0.9, 0.98);
// The brand fog's softness (65%).
const float softness = 0.2055;
${BRAND_NOISE}
float fbm(vec2 q) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    v += a * noise(q);
    q = vec2(1.6 * q.x + 1.2 * q.y, -1.2 * q.x + 1.6 * q.y) + vec2(3.1, 1.7);
    a *= 0.5;
  }
  return v;
}

/** The brand fog at p, without its grain. */
vec3 cardField(vec2 p) {
  float t = time * 18.0 / fogScale;
  vec2 uv = p / fogScale;
  vec2 warp = vec2(fbm(uv + vec2(t, 0.3 * t)), fbm(uv + vec2(5.2, 1.3) - vec2(0.2 * t, 0.5 * t)));
  float f = fbm(uv + 1.7 * warp + vec2(0.4 * t, -0.2 * t));
  float d = smoothstep(0.48 - softness, 0.62 + softness, f) * fogAmount;
  float core = smoothstep(0.6 - softness * 0.5, 0.78 + softness * 0.5, f) * fogAmount;
  float shade = (1.0 - smoothstep(0.25, 0.55, f)) * pockets;
  vec3 col = mix(baseColor, deepColor, shade);
  col = mix(col, hazeColor, d * 0.75);
  return mix(col, vec3(1.0), core * 0.85);
}

void main() {
  vec2 p = fragPoint();
  // The white's edge swells slowly up and down along the page, drifting
  // sideways, so the sky opens on a soft wave rather than a ruled line.
  float swell = (fbm(vec2(p.x / swellLength + time * 0.025, time * 0.04)) - 0.5) * 2.0 * swellHeight;
  float down = max(p.y - whiteLine - swell, 0.0);
  // 1 on the white, 0 where the sky is darkest.
  float y = 1.0 - clamp(down / max(depth, 1.0), 0.0, 1.0);

  // The fan, opening as it falls.
  float halfW = halfWidth + down * spreadTan;
  float x = abs(p.x - 0.5 * size.x) / max(halfW, 1.0);
  float fan = exp(-x * x * 1.8) * exp(-down / reach);

  float lift = pow(clamp((y - (1.0 - lightFor)) / lightFor, 0.0, 1.0), 1.6);
  float light = clamp(fan + lift - fan * lift, 0.0, 1.0);
  // From beside the window's foot the light rises back into white by the
  // hero's foot, over a stretch long enough to stay smooth.
  // Its edge swells too, on a wave of its own, only ever upwards: the
  // canvas ends where the sky is white again, so a swell below that would
  // leave the white unreached and the canvas's edge showing.
  float footSwell = (fbm(vec2(p.x / swellLength - time * 0.02 + 7.3, time * 0.035 + 3.1)) - 0.8) * 2.0 * swellHeight;
  footSwell = min(footSwell, 0.0);
  float foot = clamp((p.y - footSwell - footFrom) / max(footTo - footFrom, 1.0), 0.0, 1.0);
  light = max(light, smoothstep(0.15, 1.0, foot));

  // The brand fog inside the blue, sinking into night at the sides'
  // foot and opening into white with the light. The night lifts back to
  // cobalt first, so the foot rises through blue, never through grey.
  float night = (1.0 - smoothstep(0.0, 0.8, y)) * 0.6 * (1.0 - light);
  night *= 1.0 - smoothstep(0.0, 0.45, foot);
  vec3 col = mix(cardField(p), nightColor, night);
  // The fog settles into plain cobalt there too, so no strand of it reaches
  // the white as a grey band.
  col = mix(col, baseColor, smoothstep(0.0, 0.4, foot) * 0.85);
  col = mix(col, pale, smoothstep(0.35, 0.85, light));
  col = mix(col, vec3(1.0), smoothstep(0.8, 1.0, light));

  // The fog's grain lives on the blue and thins out as the light turns pale.
  float ink = 1.0 - smoothstep(0.25, 0.8, light);
  vec2 cell = floor(p * pixelScale / 1.5);
  float n = hash(cell + floor(time * 12.0) * vec2(17.0, 31.0)) - 0.5;
  float n2 = hash(cell * 1.37 + 7.0) - 0.5;
  col += (n * 0.8 + n2 * 0.4) * grain * 0.32 * ink;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

/**
 * The editor window's foot and height in canvas pixels, or a stand-in without
 * one. Read from layout, not from the screen: the window rises into place
 * (entrance.css) and the sky must not travel with it.
 */
function windowFor(canvas: HTMLCanvasElement, height: number) {
  const scene = canvas.closest<HTMLElement>('[data-hero-scene]');
  const editor = scene?.querySelector<HTMLElement>('[data-product-screen]');
  if (!scene || !editor) return { foot: height * 0.9, height: height * 0.6 };
  let top = 0;
  for (
    let box: HTMLElement | null = editor;
    box && box !== scene;
    box = box.offsetParent as HTMLElement | null
  )
    top += box.offsetTop;
  return { foot: top + editor.offsetHeight, height: editor.offsetHeight };
}

function connectHorizon(canvas: HTMLCanvasElement) {
  return connectShaderCanvas(canvas, {
    source: SOURCE,
    update: ({ gl, width, height, uniform }) => {
      const win = windowFor(canvas, height);
      const set = (name: string, value: number) =>
        gl.uniform1f(uniform(name), value);
      set('whiteLine', win.foot - SKY.dawn * win.height);
      set('depth', SKY.depth * win.height);
      set('reach', SKY.reach * win.height);
      set('lightFor', SKY.lightFor);
      set('footFrom', win.foot - SKY.footFrom * win.height);
      set('footTo', win.foot + SKY.footTo * win.height);
      set('halfWidth', SKY.halfWidth * width);
      set('spreadTan', Math.tan((SKY.spread * Math.PI) / 180));
      const wide = Math.max(width / (SKY.fogPage * win.height), 1);
      set('fogScale', SKY.fog * win.height * wide);
      set('fogAmount', SKY.fogAmount);
      set('pockets', SKY.pockets);
      set('grain', SKY.grain);
      set('swellHeight', SKY.swell * win.height);
      set('swellLength', SKY.swellLength * win.height);
    },
  });
}

export function HeroStage(): JSX.Element {
  const connect = useCallback((canvas: HTMLCanvasElement | null) => {
    if (!canvas) return;
    return connectHorizon(canvas);
  }, []);

  return (
    <div aria-hidden className='hero-stage' data-hero-field>
      <canvas className='hero-stage-sky' ref={connect} />
    </div>
  );
}
