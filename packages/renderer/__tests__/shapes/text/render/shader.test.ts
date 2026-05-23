import { describe, it, expect } from 'vitest';
import { VERTEX_SHADER, FRAGMENT_SHADER } from '../../../../src/shapes/text/render/shader';

describe('Text shaders', () => {
  it('vertex shader is GLSL ES 3.00 and uses the expected attribute names', () => {
    expect(VERTEX_SHADER).toMatch(/^#version 300 es/);
    expect(VERTEX_SHADER).toContain('in vec2 aPosition');
    expect(VERTEX_SHADER).toContain('in vec2 aUV');
    expect(VERTEX_SHADER).toContain('in vec4 aColor');
    expect(VERTEX_SHADER).toContain('in float aFieldType');
  });

  it('vertex shader declares the matrix uniforms PixiJS supplies', () => {
    expect(VERTEX_SHADER).toContain('uniform mat3 uWorldTransform');
    expect(VERTEX_SHADER).toContain('uniform mat3 uProjectionMatrix');
  });

  it('vertex shader passes varyings through to the fragment stage', () => {
    expect(VERTEX_SHADER).toContain('out vec2 vUV');
    expect(VERTEX_SHADER).toContain('out vec4 vColor');
    expect(VERTEX_SHADER).toContain('out float vFieldType');
  });

  it('fragment shader is GLSL ES 3.00 with mediump default precision', () => {
    expect(FRAGMENT_SHADER).toMatch(/^#version 300 es/);
    expect(FRAGMENT_SHADER).toContain('precision mediump float');
  });

  it('fragment shader branches on aFieldType to pick R8 vs RGBA8 sampling', () => {
    // R8 path: alpha-only glyph tinted by vColor, premultiplied output.
    expect(FRAGMENT_SHADER).toContain('vColor.a * tex.r');
    expect(FRAGMENT_SHADER).toContain('vColor.rgb * a');
    // RGBA8 path: keep texture color, modulate alpha, premultiply.
    expect(FRAGMENT_SHADER).toContain('tex.a * vColor.a');
    expect(FRAGMENT_SHADER).toContain('tex.rgb * a');
  });

  it('fragment shader declares the atlas sampler', () => {
    expect(FRAGMENT_SHADER).toContain('uniform sampler2D uAtlas');
  });

  it('fragment shader outputs to a named outColor (GLSL ES 3.00 explicit out)', () => {
    expect(FRAGMENT_SHADER).toContain('out vec4 outColor');
  });
});
