/**
 * GLSL ES 3.00 shader for text glyph rendering.
 *
 * Per-vertex attributes:
 *   aPosition  vec2  — world-space position (in node-local coordinates;
 *                       PixiJS multiplies by world + projection matrix)
 *   aUV        vec2  — atlas texture UV
 *   aColor     vec4  — straight RGB + alpha; the fragment stage premultiplies
 *                       before output so PixiJS's default Mesh blend funcs
 *                       (ONE, ONE_MINUS_SRC_ALPHA) produce halo-free edges.
 *   aFieldType float — 0.0 = R8 alpha glyph (mono), 1.0 = RGBA8 color glyph
 *
 * Uniforms:
 *   uWorldTransform   mat3 — PixiJS sets this each draw
 *   uProjectionMatrix mat3 — PixiJS sets this each draw
 *   uAtlas            sampler2D — the atlas texture (R8 OR RGBA8 — fragment
 *                       shader branches on aFieldType to pick channel mode)
 *
 * Output is PREMULTIPLIED — the colour channels are pre-scaled by alpha so
 * the standard premul blend func produces correct edges without dark halos.
 *
 * Locked to WebGL2 (no WGSL counterpart yet — WebGPU is an additive future PR).
 */
export const VERTEX_SHADER = `#version 300 es
in vec2 aPosition;
in vec2 aUV;
in vec4 aColor;
in float aFieldType;

uniform mat3 uWorldTransform;
uniform mat3 uProjectionMatrix;

out vec2 vUV;
out vec4 vColor;
out float vFieldType;

void main() {
  vec3 p = uProjectionMatrix * uWorldTransform * vec3(aPosition, 1.0);
  gl_Position = vec4(p.xy, 0.0, 1.0);
  vUV = aUV;
  vColor = aColor;
  vFieldType = aFieldType;
}
`;

export const FRAGMENT_SHADER = `#version 300 es
precision mediump float;

in vec2 vUV;
in vec4 vColor;
in float vFieldType;

uniform sampler2D uAtlas;

out vec4 outColor;

void main() {
  vec4 tex = texture(uAtlas, vUV);
  if (vFieldType < 0.5) {
    // R8 path: alpha-only glyph tinted by vColor. Output is premultiplied
    // so the default Mesh blend funcs (ONE, ONE_MINUS_SRC_ALPHA) render
    // glyph edges without dark halos.
    float a = vColor.a * tex.r;
    outColor = vec4(vColor.rgb * a, a);
  } else {
    // RGBA8 path: color glyph (COLRv1 emoji). Texture is straight RGBA;
    // multiply by vColor.a alpha and premultiply RGB before output.
    float a = tex.a * vColor.a;
    outColor = vec4(tex.rgb * a, a);
  }
}
`;
