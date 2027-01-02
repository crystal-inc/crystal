import { expect, it } from 'vitest';
import * as library from '@paper-design/shaders-react';
import { PROGRAM_LIMITS } from '@repo/paint';
import { SKSL_WORDS } from '@/features/html-import/shaders/glslToSksl';
import { programMoves } from '@/features/editor/core/operations/export/video/programMoves';
import { drawPaperShader } from '@/features/html-import/paper/paperShaders';

const paperShaderProgram = (...shader: Parameters<typeof drawPaperShader>) =>
  drawPaperShader(...shader)?.definition ?? null;

/** Every shader of the package but those that draw over a picture. */
const DRAWN =
  `ColorPanels Dithering DotGrid DotOrbit GemSmoke GodRays GrainGradient LiquidMetal
  MeshGradient Metaballs NeuroNoise PaperTexture PerlinNoise PulsingBorder SimplexNoise SmokeRing
  Spiral StaticMeshGradient StaticRadialGradient Swirl Voronoi Warp Waves`.split(
    /\s+/,
  );
const PICTURE =
  'FlutedGlass HalftoneCmyk HalftoneDots Heatmap ImageDithering LensDistortion Water'.split(
    ' ',
  );

it('knows every shader of the package', () => {
  const shaders = Object.entries(library)
    .filter(([name, value]) => /^[A-Z]/.test(name) && 'type' in Object(value))
    .map(([name]) => name);
  expect(shaders.sort()).toEqual([...DRAWN, ...PICTURE].sort());
});

it.each(DRAWN)('converts %s with its settings', (name) => {
  const program = paperShaderProgram(name, name, {});
  expect(program?.inputs.length).toBeGreaterThan(0);
  expect(program!.inputs.length).toBeLessThanOrEqual(PROGRAM_LIMITS.inputs);
  for (const input of program!.inputs)
    expect(SKSL_WORDS.has(input.name), input.name).toBe(false);
  // Nothing of GLSL ES 3.00 that SkSL refuses is left.
  expect(program!.source).not.toMatch(
    /\bu_\w+|\btexture\w*\(|(?<!_)\b(?:fwidth|dFdx|dFdy)\(|%|#|sampler|\bswitch\b/,
  );
});

const image = 'https://a.b/c.png';
const prepared = { url: 'data:image/png;base64,', width: 1750, height: 1250 };

it.each(['PaperTexture', ...PICTURE.filter((name) => name !== 'Heatmap')])(
  'converts %s to an effect on the picture it draws over',
  (name) => {
    const program = paperShaderProgram(name, name, { image });
    expect(program?.role).toBe('effect');
    // As it is: both multiply a picture's colors by their alpha.
    expect(program!.source).toContain('return content.eval(');
    expect(program!.source).not.toMatch(/\bu_\w+|\btexture\w*\(|sampler|a\.b/);
  },
);

it.each(['Heatmap', 'LiquidMetal', 'GemSmoke'])(
  'draws %s over the picture it prepares, and never over the one it was given',
  (name) => {
    expect(paperShaderProgram(name, name, { image })).toBeNull();
    const program = paperShaderProgram(name, name, { image }, prepared);
    expect(program?.role).toBe('effect');
    expect(program!.source).toContain('content.eval(');
    // Its texels are the prepared picture's, whatever the layer's size.
    expect(program!.source).toContain('1750');
    expect(program!.source).not.toMatch(/\bu_\w+|\btexture\w*\(|sampler/);
  },
);

it('says where the picture of a shader stands, or gives the one it prepared', () => {
  expect(
    drawPaperShader('Water', 'Water', { image, fit: 'contain', originX: 0 }),
  ).toMatchObject({ placement: { size: 'contain', position: '0% 50%' } });
  const drawn = drawPaperShader('Heatmap', 'Heatmap', { image }, prepared);
  expect(drawn).toMatchObject({ picture: prepared.url });
  expect(drawn).not.toHaveProperty('placement');
  expect(drawPaperShader('Warp', 'Warp', {})).not.toHaveProperty('placement');
});

it('has nothing to draw for a picture shader without a picture', () => {
  for (const name of PICTURE)
    expect(paperShaderProgram(name, name, {})?.role, name).not.toBe('effect');
});

it.each([{ colors: [] }, { distortion: '0.5' }])(
  'draws nothing of a shader without a value it reads: %j',
  (props) => {
    expect(paperShaderProgram('MeshGradient', 'Sky', props)).toBeNull();
  },
);

it('takes the settings a layer has, and offers them for editing', () => {
  const program = paperShaderProgram('MeshGradient', 'Sky', {
    colors: ['#ff0000', '#0000ff80'],
    distortion: 0.3,
    speed: 0.5,
  });
  expect(program).toMatchObject({ name: 'Sky', role: 'fill' });
  expect(program!.inputs).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        name: 'colors1',
        label: 'Color 1',
        type: 'color',
        default: [1, 0, 0, 1],
      }),
      expect.objectContaining({ name: 'distortion', default: 0.3 }),
      expect.objectContaining({ name: 'speed', default: 0.5 }),
    ]),
  );
  expect(program!.source).toMatch(/\btime\b/);
});

it.each([
  ...DRAWN.map((name) => [name, 'drawn'] as const),
  ...PICTURE.concat('PaperTexture', 'LiquidMetal', 'GemSmoke').map(
    (name) => [name, 'over a picture'] as const,
  ),
])('holds %s, %s, still at speed 0, and lets it be started', (name, how) => {
  const props = how === 'drawn' ? { speed: 0 } : { speed: 0, image };
  const program =
    paperShaderProgram(name, name, props) ??
    paperShaderProgram(name, name, props, prepared);
  expect(program!.role).toBe(how === 'drawn' ? 'fill' : 'effect');
  expect(programMoves(program!)({})).toBe(false);
  const speed = program!.inputs.find((input) => input.name === 'speed');
  // Some never move, at any speed.
  expect(speed !== undefined).toBe(/\btime\b/.test(program!.source));
  if (!speed) return;
  expect(speed).toMatchObject({ default: 0, min: 0, max: 2, step: 0.01 });
  expect(programMoves(program!)({ speed: 1 })).toBe(true);
});

it('names the same shader the same, and answers null for what is none', () => {
  const id = (distortion: number) =>
    paperShaderProgram('Warp', 'A', { distortion })?.id;
  expect(id(0.2)).toBe(id(0.2));
  expect(id(0.2)).not.toBe(id(0.4));
  expect(paperShaderProgram('Card', 'Card', {})).toBeNull();
  expect(paperShaderProgram('toString', 'x', {})).toBeNull();
});
