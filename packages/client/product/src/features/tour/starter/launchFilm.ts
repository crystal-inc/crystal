import { NOISE, fillProgram, knobColor } from './programKit';

export const LAUNCH_FILM_ID = 'launch-film';

/** One cycle of the film, in seconds at 100% speed. */
const LOOP = 8;

/**
 * A short launch film for Lumen's pricing, drawn by one program so it exports as video: three
 * plan cards rise over a moving cobalt field, Pro lifts under a passing light while the yearly
 * switch flips, the cards fold into the Crystal mark, and the mark fades back into the field.
 */
export const LAUNCH_FILM_PROGRAM = fillProgram({
  id: LAUNCH_FILM_ID,
  name: 'Launch film',
  inputs: [
    {
      name: 'deep',
      label: 'Shadow',
      type: 'color',
      default: knobColor('#0A1F7A'),
      group: 'Colours',
    },
    {
      name: 'field',
      label: 'Field',
      type: 'color',
      default: knobColor('#1336C4'),
      group: 'Colours',
    },
    {
      name: 'speed',
      label: 'Speed',
      type: 'number',
      min: 25,
      max: 200,
      step: 1,
      unit: '%',
      default: 100,
    },
  ],
  source: `uniform half4 deep;
uniform half4 field;
uniform float speed;

${NOISE}

float ease(float x) {
  x = clamp(x, 0.0, 1.0);
  return 1.0 - pow(1.0 - x, 3.0);
}

float easeBack(float x) {
  x = clamp(x, 0.0, 1.0);
  float c = 1.4;
  return 1.0 + (c + 1.0) * pow(x - 1.0, 3.0) + c * pow(x - 1.0, 2.0);
}

float span(float t, float a, float b) {
  return clamp((t - a) / (b - a), 0.0, 1.0);
}

float box(float2 p, float2 hs, float r) {
  float2 q = abs(p) - hs + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

float fill(float d, float aa) {
  return 1.0 - smoothstep(-aa, aa, d);
}

// One plan card in its own frame (centred, unit = card height): title, price, lines, button.
half4 card(float2 q, float2 hs, float pro, float aa, float3 paper, float3 ink, float3 accent) {
  float body = fill(box(q, hs, hs.y * 0.09), aa);
  if (body <= 0.0) return half4(0.0);
  float3 col = paper;
  float2 top = float2(-hs.x * 0.7, -hs.y * 0.72);
  float title = fill(box(q - (top + float2(hs.x * 0.18, 0.0)), float2(hs.x * 0.18, hs.y * 0.035), hs.y * 0.03), aa);
  float price = fill(box(q - (top + float2(hs.x * 0.3, hs.y * 0.2)), float2(hs.x * 0.3, hs.y * 0.075), hs.y * 0.04), aa);
  float lines = 0.0;
  for (int i = 0; i < 3; i++) {
    float y = top.y + hs.y * (0.55 + float(i) * 0.17);
    float len = hs.x * (0.62 - float(i) * 0.09);
    lines = max(lines, fill(box(q - float2(top.x + len, y), float2(len, hs.y * 0.022), hs.y * 0.02), aa));
  }
  float button = fill(box(q - float2(0.0, hs.y * 0.7), float2(hs.x * 0.72, hs.y * 0.1), hs.y * 0.1), aa);
  col = mix(col, ink, title * 0.85);
  col = mix(col, ink, price);
  col = mix(col, ink, lines * 0.16);
  float3 buttonCol = mix(ink, accent, pro);
  col = mix(col, buttonCol, button);
  return half4(half3(col), half(body));
}

half4 main(float2 p) {
  float aa = 0.8 / pixelScale;
  float2 c = size * 0.5;
  float u = size.y;
  float t = mod(time * speed / 100.0, ${LOOP}.0);

  // The field: cobalt lit by slow bands, as the cover is.
  float2 uv = p / u;
  float drift = time * 0.12;
  float2 q = uv * 1.6 + 0.4 * float2(noise(uv * 1.4 + float2(drift, 0.0)), noise(uv * 1.4 - float2(0.0, drift)));
  float band = pow(sin(q.x * 2.4 + q.y * 1.7 + drift * 2.0) * 0.5 + 0.5, 6.0);
  float3 col = mix(float3(deep.rgb), float3(field.rgb), smoothstep(0.0, 1.0, uv.y * 0.8 + 0.2));
  col = mix(col, float3(0.62, 0.72, 1.0), band * 0.35);

  float3 paper = float3(1.0);
  float3 ink = float3(0.04, 0.04, 0.05);
  float3 accent = float3(field.rgb);

  // Cards: rise in (0 to 2.4 s), hold, fold into the centre (5.2 to 6.2 s).
  float fold = ease(span(t, 5.2, 6.2));
  float lift = ease(span(t, 3.0, 3.7)) * (1.0 - fold);
  float sweep = span(t, 3.2, 4.6);
  float2 hs = float2(u * 0.17, u * 0.27);
  for (int i = 0; i < 3; i++) {
    float k = float(i) - 1.0;
    float rise = easeBack(span(t, 0.25 + float(i) * 0.35, 1.25 + float(i) * 0.35));
    float pro = i == 1 ? 1.0 : 0.0;
    float2 at = c + float2(k * hs.x * 2.25, u * 0.06);
    at.y += (1.0 - rise) * u * 0.9;
    at.y -= pro * lift * u * 0.05;
    at = mix(at, c, fold);
    float scale = mix(1.0 + pro * lift * 0.06, 0.25, fold);
    float2 local = (p - at) / scale;
    half4 cc = card(local, hs, pro, aa / scale, paper, ink, accent);
    float shade = 1.0 - (1.0 - pro) * 0.06;
    // The light passing over Pro.
    float beam = smoothstep(0.12, 0.0, abs((local.x + local.y * 0.5) / (hs.x * 2.0) - (sweep * 2.6 - 1.3)));
    float3 lit = float3(cc.rgb) * shade + beam * pro * 0.18;
    float alpha = float(cc.a) * (1.0 - smoothstep(0.75, 1.0, fold));
    col = mix(col, lit, alpha);
  }

  // The yearly switch above the cards: in with them, flipped as Pro lifts.
  float switchIn = ease(span(t, 1.2, 1.8)) * (1.0 - fold);
  float flip = ease(span(t, 3.0, 3.5));
  float2 sw = p - float2(c.x, c.y - hs.y - u * 0.12);
  float track = fill(box(sw, float2(u * 0.05, u * 0.026), u * 0.026), aa);
  float3 trackCol = mix(float3(1.0, 1.0, 1.0) * 0.35, paper, flip);
  col = mix(col, trackCol, track * switchIn * 0.9);
  float knob = fill(length(sw - float2(mix(-u * 0.024, u * 0.024, flip), 0.0)) - u * 0.02, aa);
  col = mix(col, mix(paper, accent, flip), knob * switchIn);

  // The Crystal mark: an open arc and a dot, grown from where the cards folded.
  float markIn = ease(span(t, 5.7, 6.5)) * (1.0 - ease(span(t, 7.2, 7.9)));
  float r = u * 0.16 * mix(0.6, 1.0, markIn);
  float2 m = p - c + float2(r * 0.25, 0.0);
  float angle = atan(m.y, m.x);
  float open = smoothstep(0.55, 0.75, abs(angle));
  float arc = fill(abs(length(m) - r * 0.72) - r * 0.28, aa) * open;
  float markDot = fill(length(m - float2(r * 1.05, 0.0)) - r * 0.3, aa);
  col = mix(col, paper, max(arc, markDot) * markIn);

  float2 grainCell = floor(p * pixelScale / 1.5);
  col += (hash(grainCell + floor(time * 12.0) * float2(17.0, 31.0)) - 0.5) * 0.035;
  return half4(half3(clamp(col, 0.0, 1.0)), 1.0);
}`,
});
