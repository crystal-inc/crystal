import { describe, expect, it } from 'vitest';
import { holdsStill, stillInputs, type ProgramDefinition } from '../../src';

/** Statements and, after the last of them, the value drawn; `more` stands before `main`. */
function shader(code: string, more = ''): string {
  const end = Math.max(code.lastIndexOf(';'), code.lastIndexOf('}')) + 1;
  return `uniform float speed; uniform float other; ${more}
    half4 main(float2 p) { ${code.slice(0, end)} return half4(fract(${code.slice(end)})); }`;
}
type Code = string | readonly [code: string, more: string];
const read = (code: Code) =>
  stillInputs(shader(...([code].flat() as [string, string?])), [
    'speed',
    'other',
  ]);

const eachCallsTheLastTwice = (
  first: string,
  next: (f: string, last: string) => string,
) =>
  [
    first,
    ...Array.from({ length: 40 }, (_, i) => next(`f${i + 1}`, `f${i}`)),
  ].join('');

const SPEED = 0b01;
const OTHER = 0b10;

// Drawn on Metal with the inputs of a set at 0, nothing of the first table moves, and most of the
// second does.
describe('stillInputs', () => {
  it.each([
    [
      'a name a switch declares',
      'switch(0){default:float time=1.;break;} time',
    ],
    [
      'a switch that changes its value',
      'float x=0.;switch(int(x=time)){default:break;} x',
    ],
    [
      'a case left half way',
      'float x=0.;switch(1){case 1:if(p.x>0.)break;x=time;break;} x',
    ],
    [
      'a loop that starts from the clock',
      'float t=0.;for(float i=p.x>0.?time*speed:0.;i<3.;i++){t+=time*speed;} t',
    ],
  ])('keeps %s live, and always answers', (_name, code) => {
    expect(read(code)).toEqual([]);
  });

  it.each<[Code, ...number[]]>([
    ['time * speed', SPEED],
    ['speed / 100.0 * time', SPEED],
    ['sin(.1 * time /* s */ * speed) + p.x', SPEED],
    ['-time / 10. * (speed * .5)', SPEED],
    ['p.x * time * speed / size.x', SPEED],
    ['time * max(speed, 0.) * clamp(other, 0., 2.)', SPEED, OTHER],
    ['time * other * speed == 0. ? .8 : .2', OTHER, SPEED],
    ['sin(time * speed) + cos(time * other)', SPEED | OTHER],
    ['// time\n time * speed + 1.', SPEED],
    // Under another name, and as part of something.
    ['float t = time; t * speed', SPEED],
    [
      'float s = speed / 100.; float r = s; float t = time * r; fract(t)',
      SPEED,
    ],
    ['float t = time; t *= speed; t += 1.; fract(t)', SPEED],
    ['float2 v = float2(p.x, time * speed); v.y', SPEED],
    [['time * C * speed', 'const float C = .1;'], SPEED],
    [
      ['spin(speed / 10.)', 'float spin(float r) { return fract(time * r); }'],
      SPEED,
    ],
    [
      ['wave(time * speed)', 'float wave(float t) { return sin(t * 2.); }'],
      SPEED,
    ],
    [
      [
        'float t = 1.; put(t); t + time * speed',
        'void put(out float t) { t = 1.; }',
      ],
      SPEED,
    ],
    // A condition decided against the clock.
    ['speed > 0. ? time : 0.', SPEED],
    ['speed > .5 ? sin(time) * 3. : -1.', SPEED],
    ['other > .5 ? time * speed : 0.', SPEED, OTHER],
    ['speed == 0. ? 0. : time', SPEED],
    // Numbers as large as shaders have, and larger ones the clock is not multiplied by.
    ['fract(sin(time * speed) * 43758.5453) / 1e-6', SPEED],
    ['sin(time * speed) * 1e38', SPEED],
    ['float near = 1e9; min(near, 1e10) + time * speed', SPEED],
    ['min(1e6, time * speed) * 1e19 * 1e18', SPEED],
    [
      'float v = 0.; float t = time * speed; for (int i = 0; i < 6; i++) { v += sin(t); t *= 2.; } v',
      SPEED,
    ],
    // No clock at all.
    ['float timeline = 1.; timeline /* time */', 0],
    ['float time = 2.; time * other', 0],
  ])('%s holds still', (code, ...sets) => {
    expect(read(code)).toEqual(sets);
  });

  it.each<Code>([
    'time',
    'time * speed + time',
    'time * speed + sin(time)',
    'time * (speed + 1.)',
    'time * speed2',
    'time * p.x',
    'time /* * speed */',
    'time /** a **/ * speed /* b */',
    '\n#define speed 1.\n time * speed',
    ['phase(time * speed)', 'float phase(float t) { return t + time; }'],
    // The clock is made something else first.
    'float t = time; t += 1.; t * speed',
    '1. / time * speed',
    'exp(time * 3.) * speed',
    'sqrt(sin(time)) * speed',
    'log(sin(time)) * speed',
    'tan(time) * speed',
    'sin(time) - sin(time) * speed',
    'mix(0., sin(time), speed)',
    'mix(sin(time), 0., speed)',
    'normalize(float2(sin(time), 1.) * speed).x',
    // A 0 with a sign, which a division shows.
    '1. / (sin(time) * speed)',
    '1. / (other * -1. + sin(time) * speed)',
    'atan(sin(time) * speed, -1.)',
    'smoothstep(sin(time) * -speed, sin(time) * speed, p.x)',
    'mod(p.x, sin(time) * speed)',
    'pow(sin(time) * speed, -1.)',
    ['inv(sin(time) * speed)', 'float inv(float x) { return 1. / x; }'],
    [
      '1. / (n(p + time) * speed)',
      'float n(float2 q) { return fract(sin(q.x) * 43.) - .5; }',
    ],
    // Not 0 when the input is.
    'time * cos(speed)',
    'sin(time) * pow(speed, 0.)',
    'sin(time) * step(0., speed)',
    'time * max(speed, .1)',
    'time * clamp(speed, .5, 2.)',
    'float3 v = float2(speed).xy1; time * v.z',
    'float3x3 m = float3x3(float2x2(speed)); time * m[2][2]',
    'float4x4 m = float4x4(float2x2(speed)); time * m[3][3]',
    'float2x2 m = float2x2(1., -1., 1., 1.); 1. / ((float2(time, 5.) * m).x * speed)',
    'speed == 0. ? sin(time) : 0.',
    'float t = 0.; if (!(speed > 0.)) { t = sin(time); } t',
    // Divided by an input that is 0, in any form.
    'time / speed',
    'time / speed * other',
    'time * speed * (1. / speed)',
    '(1. / speed) * (time * speed)',
    '(time * speed) * (1. / (speed))',
    'float v = time * speed; v * (1. / speed)',
    'float v = 1. / speed; time * speed * v',
    'float v = speed; time * speed * (1. / v)',
    'float v = time * speed; v *= 1. / speed; v',
    ['f(time * speed)', 'float f(float q) { return q * (1. / speed); }'],
    'time * speed * pow(speed, -1.)',
    'smoothstep(0., speed, time * speed)',
    'mod(time * speed, speed) / speed',
    'time * min(speed / speed, 1.)',
    'speed / speed <= 0. ? 0. : sin(time)',
    'speed / speed != 0. ? sin(time) : 0.',
    'time * float(int(speed / speed))',
    'mod(time * speed, 7.) / mod(speed, 7.)',
    [
      'float d = 1.; put(d); time * speed / d',
      'void put(out float x) { x = speed; }',
    ],
    // So large that a compiler, which multiplies in any order, gets infinity times 0.
    'time * 1e38 * speed == 0. ? .8 : .2',
    'time * 3.e38 * speed == 0. ? .8 : .2',
    'time * time * 1.e36 * speed == 0. ? .8 : .2',
    'time * time * time * 1e20 * speed',
    'float2(time * 1.e38).x * speed == 0. ? .8 : .2',
    'time * speed * 1e38 == 0. ? .8 : .2',
    '(time + 2.) * 1e38 * speed == 0. ? .8 : .2',
    'float v = time * speed; v * 1e38 == 0. ? .8 : .2',
    [
      'f(time * speed) == 0. ? .8 : .2',
      'float f(float v) { return v * 1e38; }',
    ],
    'float v = time * 1e38; v * speed == 0. ? .8 : .2',
    'float v = time * speed; v *= 1e38; v == 0. ? .8 : .2',
    'time * speed / 2e-38 == 0. ? .8 : .2',
    'time / 2e-38 * speed == 0. ? .8 : .2',
    '(time * 1e19 * speed) * 1e19 == 0. ? .8 : .2',
    ['time * speed * huge == 0. ? .8 : .2', 'const float huge = 1e38;'],
    'float2(time * speed).x * 1e38 == 0. ? .8 : .2',
    'float v = time * speed; for (int i = 0; i < 18; i++) { v *= 100.; } v',
    'float k = 1.; for (int i = 0; i < 18; i++) { k *= other; } time * speed * k',
    'float k = 1.; for (int i = 0; i < 4; i++) { k *= 1e5; k *= 1e5; } time * speed * k',
    'float k = 0.; for (int i = 0; i < 200; i++) { k += 1e24; } time * speed * k',
    [
      'float k = 1.; put(k); time * speed * k',
      'void put(out float x) { x = 1e38; }',
    ],
    ['f(f(f(f(f(time * speed)))))', 'float f(float v) { return v * 1e8; }'],
    'time * speed / (speed + other)',
    'time * speed / max(p.x, 1e-30)',
    'time * speed * exp(80.)',
    '(fract(time * speed) + floor(time * speed)) * 1e19 * 1e19',
    '((time * speed + p.x) - p.x) * 1e19 * 1e19',
    // A name that may mean something else than the input.
    'float speed = 1.; time * speed',
    'float t = 0.; { float speed = 2.; t = sin(time * speed); } t',
    ['f(1.)', 'float f(float speed) { return time * speed; }'],
    [
      'f(1.)',
      'float f(float speed); float f(float v) { return time * speed; }',
    ],
    ['f(time)', 'float f(float speed); float f(float v) { return speed; }'],
    ['f(time)', 'float f(float speed); float f(float time) { return speed; }'],
    [
      'f(1.)',
      'float f(float speed); float f(float other) { return speed * time; }',
    ],
    [
      'g(1.)',
      'float f(float speed); float f(float v) { return time * speed; } float g(float x) { return f(x); }',
    ],
    [
      'f(1.)',
      'float f(float speed); float f(float v) { return time * speed; } float f(float2 q) { return q.x * speed; }',
    ],
    [
      'f(speed, 1.)',
      'float f(float x, float speed); float f(float speed, float x) { return time * speed; }',
    ],
    [
      'f(speed, 1.)',
      'float f(float x, float y); float f(float y, float x) { return time * y; }',
    ],
    [
      'time * k(p * speed)',
      'float k(float2 a) { return 1.; } float k(float a) { return a; }',
    ],
    [
      'mix(0., sin(time), speed)',
      'float mix(float a, float b, float c) { return a + b; }',
    ],
    ['time * saturate(speed)', 'float saturate(float a) { return a + 1.; }'],
    // A value that changes on the way.
    'float s = speed; s = 1.; time * s',
    'float s = speed; s++; time * s',
    'float s = speed; float t = 0.; for (int i = 0; i < 2; i++) { t = time * s; s = 1.; } t',
    'float x = 0.; float y = 0.; for (int i = 0; i < 3; i++) { y = x; x = time; } y',
    ['float x = speed; put(x); x', 'void put(out float x) { x = time; }'],
    [
      'float x = speed; put(x); time * x',
      'void put(inout float x) { x += 1.; }',
    ],
    ['tick(); g', 'float g = 0.; void tick() { g = sin(time); }'],
    'float2 a = float2(sin(time)); a.x *= speed; a.y',
    'float a[2]; a[0] = sin(time); a[1] = 0.; a[0]',
    [
      'S s; s.a = sin(time); s.b = speed; s.a',
      'struct S { float a; float b; };',
    ],
    // The clock decides which of two still things is drawn.
    'float x = size.x; if (time > 5.) { x = size.y; } x',
    'if (time > 5.) { return half4(1.); } time * speed',
    'float x = 0.; for (int i = 0; i < 6; i++) { if (time > float(i)) { break; } x += 1.; } x + time * speed',
    'float x = 0.; for (int i = 0; i < 6; i++) { if (time > float(i)) { continue; } x += 1.; } x',
    'float x = 0.; for (int i = 0; i < 3; i++) { x = time; if (p.x > 3.) { break; } x = 0.; } x',
    'float a[2]; a[0] = 0.; a[1] = 3.; a[int(step(5., time))]',
    [
      'g() + time * speed',
      'float g() { for (int i = 0; i < 4; i++) { if (time > 5.) { break; } if (i == 2) { return 1.; } } return 3.; }',
    ],
    // A condition that is not an input against a number.
    'speed < other ? sin(time) : 0.',
    'speed < p.x ? sin(time) : 0.',
    'float least = .2; if (speed < least) { return half4(sin(time)); } 0.',
    'float t = 0.; if (speed != other) { t = 1.; } else { t = sin(time); } t',
    'speed * (1. / other) != 0. ? sin(time) : 0.',
    'speed * normalize(float2(speed)).x != 0. ? sin(time) : 0.',
    'speed * (other * 1e38) != 0. ? sin(time) : 0.',
    'speed > 2. ? time : 1e38 * other * 1e10',
    'speed > 0. ? time : other / other',
    'float t = 0.; if (speed > 0.) { t = time; } t',
    // Another function of a built-in one's name.
    ['sin(time)', 'float sin(float x, float y) { return x * speed; }'],
    ['abs(time)', 'float abs(float2 q) { return q.x * speed; }'],
    [
      'time * speed * exp(80.)',
      'float exp(float x, float y) { return x * y; }',
    ],
    // The point drawn, made larger.
    'for (int i = 0; i < 18; i++) p *= 100.; time * p.x * speed == 0. ? .8 : .2',
    'p.x = 1e38; time * p.x * speed == 0. ? .8 : .2',
    [
      'grow(p.x); time * p.x * speed == 0. ? .8 : .2',
      'void grow(out float x) { x = 1e38; }',
    ],
    // The smaller of a thing and itself is no end to it.
    'float v = time * speed; min(v, v) * 1e38 == 0. ? .8 : .2',
    'float v = time * speed; clamp(v, v, v) * 1e38 == 0. ? .8 : .2',
    'min(3e38, time * speed) * 1e38 == 0. ? .8 : .2',
    'length(time * speed * 1e16) == 0. ? .8 : .2',
    // Forms it does not read.
    ['phase(time)', 'float phase(float t) { return t * speed; }'],
    'time * float(half(speed))',
    'half h = time * speed; h',
    'half3(time * speed).x',
    'mix(0., 2., speed / 100.) * time',
  ])('%s stays live', (code) => {
    expect(read(code)).toEqual([]);
  });

  it.each([
    ['float[3 v; time * speed', ''],
    ['time * speed + float[', ''],
    [
      'f40(time * speed)',
      eachCallsTheLastTwice(
        'float f0(float x) { for (int i = 0; i < 3; i++) { x = x + 1.; } return x; }',
        (f, last) => `float ${f}(float x) { return ${last}(x) + ${last}(x); }`,
      ),
    ],
    [
      'float v = time * speed; f40(v); v',
      eachCallsTheLastTwice(
        'void f0(inout float x) { for (int i = 0; i < 3; i++) { x = x + 1.; } }',
        (f, last) => `void ${f}(inout float x) { ${last}(x); ${last}(x); }`,
      ),
    ],
  ])('is done reading %s in no time', (code, more) => {
    expect(read([code, more])).toEqual([]);
  });

  it('counts only on an input that is one float of the shader', () => {
    const source =
      'uniform half speed; half4 main(float2 p) { return half4(time * speed); }';
    expect(stillInputs(source, ['speed'])).toEqual([]);
    expect(stillInputs(shader('time * speed'), ['other'])).toEqual([]);
  });
});

it('gives up at once on comments that never end', () => {
  const start = performance.now();
  expect(read(`${'/* '.repeat(200_000)} time * speed`)).toEqual([]);
  expect(performance.now() - start).toBeLessThan(2_000);
});

it('holds a use still by its values, unless one of them is out of all proportion', () => {
  const def: ProgramDefinition = {
    id: 'p',
    name: 'p',
    role: 'fill',
    source: '',
    inputs: [
      { name: 'at', label: 'at', type: 'point', default: [0, 1] },
      { name: 'speed', label: 'speed', type: 'number', default: 1 },
      { name: 'on', label: 'on', type: 'toggle', default: true },
    ],
  };
  const holds = (inputs: Parameters<typeof holdsStill>[2], ...sets: number[]) =>
    holdsStill(def, sets, inputs);
  expect(holds({ speed: 0 }, 0b010)).toBe(true);
  expect(holds({ on: false }, 0b010, 0b100)).toBe(true);
  expect(holds({ speed: 0 }, 0b110)).toBe(false);
  expect(holds({}, 0b010)).toBe(false);
  expect(holds({ speed: 0 })).toBe(false);
  // The shader is given 32-bit numbers, and this one is 0 there.
  expect(holds({ speed: 1e-50 }, 0b010)).toBe(true);
  for (const speed of [1e38, 2e6, -2e6, 1e-7])
    expect(holds({ speed, on: false }, 0b100), String(speed)).toBe(false);
});
