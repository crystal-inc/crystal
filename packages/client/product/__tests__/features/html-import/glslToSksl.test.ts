import { expect, it } from 'vitest';
import { glslToSksl } from '@/features/html-import/shaders/glslToSksl';

const vertex = `#version 300 es
layout(location = 0) in vec4 a_position;
out vec2 v_uv;
void main() { gl_Position = a_position; v_uv = gl_Position.xy * .5; }`;

const convert = (
  body: string,
  { before = '', uniforms = {} as Record<string, string | string[]> } = {},
) =>
  glslToSksl({
    vertex,
    fragment: `#version 300 es
precision mediump float;
uniform vec2 u_resolution;
in vec2 v_uv;
out vec4 fragColor;
${before}
void main() { ${body} }`,
    uniforms: { u_resolution: 'size', ...uniforms },
    hostNames: ['size', 'tint', 'pixelScale'],
    noiseSamplers: ['u_noise'],
  });

it('answers what the shader wrote, also where it returns early', () => {
  const source = convert(
    'fragColor = vec4(v_uv, 0., 1.); if (v_uv.x > .1) return; fragColor.b = 1.;',
  );
  expect(source).toMatch(/^vec4 main\(vec2 _p\)\{/);
  expect(source).toMatch(
    /if\(\w\.x>\.1\)\{return (\w);\}\1\.b=1\.;return \1;\}$/,
  );
});

it('leaves out the branches, names and functions a settled value rules out', () => {
  const source = convert(
    `float unused = heavy(v_uv.x);
     bool on = u_on; int kind = int(u_kind);
     if (on == true) { fragColor = texture(u_picture, v_uv); }
     else if (kind == 2) fragColor = vec4(.25); else fragColor = vec4(heavy(2.));`,
    {
      before:
        'uniform bool u_on; uniform float u_kind; uniform sampler2D u_picture; float heavy(float x) { return sin(x); }',
      uniforms: { u_on: 'false', u_kind: '2.' },
    },
  );
  expect(source).toContain('vec4(.25)');
  expect(source).not.toMatch(/sin|if|texture/);
});

it('evaluates the shader beside the pixel for a derivative', () => {
  const source = convert(
    'float d = length(v_uv); fragColor = vec4(fwidth(d * 2.));',
  );
  expect(source).toContain('vec4 mainp(vec2');
  expect(source).toMatch(/if\(_s==1\)\{return _pack\(\w\*2\.\);\}/);
  expect(source).toMatch(
    /_fwidth\(\w\*2\.,mainp\(.*vec2\(1\.,0\.\),1,0\.\),mainp\(/,
  );
});

it('reads tables and arrays at a computed index through a function', () => {
  const source = convert(
    'int i = int(v_uv.x); fragColor = u_colors[i] * float(T[i % 2]) + u_colors[1];',
    {
      before: 'uniform vec4 u_colors[3]; const int T[2] = int[2](7, 9);',
      uniforms: { u_colors: ['tint', 'vec4(0.,1.,0.,1.)'] },
    },
  );
  expect(source).toMatch(
    /if\(\w==0\)\{return tint;\}return vec4\(0\.,1\.,0\.,1\.\);/,
  );
  expect(source).toContain('_mod(');
  expect(source).toMatch(/return 7;\}return 9;/);
});

it('fills an array after declaring it, as SkSL takes no values there', () => {
  const source = convert(
    'const float a[3] = float[3](1., 2., 1.); float s = 0.; for (int i = -1; i <= 1; ++i) s += a[i + 1]; fragColor = vec4(s);',
  );
  expect(source).toMatch(
    /float (\w+)\[3\];\1\[0\]=1\.;\1\[1\]=2\.;\1\[2\]=1\.;/,
  );
});

it('counts a loop whose end is computed, and keeps one whose end is not', () => {
  const source = convert(
    `float a = 0.;
     for (int i = 0; i < 3; i++) a += 1.;
     for (float k = 1.; k <= v_uv.x; k += 2.) a += k;
     fragColor = vec4(a);`,
  );
  expect(source).toMatch(/for\(int \w+=0;\w+<3;\w+\+\+\)/);
  expect(source).toMatch(
    /for\(int \w+=0;\w+<64;\w+\+\+\)\{float (\w+)=1\.\+float\(\w+\)\*float\(2\.\);if\(!\(\1<=/,
  );
});

it('keeps the order of operations', () => {
  const source = convert(
    'float a = v_uv.x; float b = v_uv.y; fragColor = vec4(a - (b - a), a / (b * a), -(-a), (a + b) * a);',
  );
  expect(source).toMatch(
    /vec4\((\w)-\((\w)-\1\),\1\/\(\2\*\1\),- -\1,\(\1\+\2\)\*\1\)/,
  );
});

it('refuses what it cannot carry over', () => {
  for (const body of [
    'fragColor = texture(u_picture, v_uv);',
    'while (true) {}',
    'discard;',
  ])
    expect(() =>
      convert(body, { before: 'uniform sampler2D u_picture;' }),
    ).toThrow();
});
