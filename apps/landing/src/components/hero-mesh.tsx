'use client';

import { SimplexNoise } from '@paper-design/shaders-react';
import { useEffect, useState, type JSX } from 'react';

// The shader draws one spot per color (10 max), so a full palette is what
// makes the mesh dense. Repeated saturated entries add extra spots.
const MESH_COLORS = [
  '#F0C7E0',
  '#FDA191',
  '#FFD1AD',
  '#F79D6B',
  '#FEECF1',
  '#FAFCFF',
  '#FDC4CC',
  '#FDA6B9',
  '#F0D6ED',
  '#FAFCFF',
];

const MESH_SPEED = 0.68;
const WEBGL_CONTEXT_ATTRIBUTES: WebGLContextAttributes = {
  preserveDrawingBuffer: true,
};

function canRenderShader(): boolean {
  return document.createElement('canvas').getContext('webgl2') !== null;
}

/**
 * The animated bottom band. Renders nothing until the browser proves WebGL2
 * support, so the container's static gradient image stays as the fallback.
 *
 * `maxPixelCount` is overridable for SECONDARY copies of the field (the
 * cursor's see-through fill) that can run at a fraction of the resolution —
 * soft noise upscaled is indistinguishable inside a 22px glyph.
 */
export function HeroMesh({
  maxPixelCount = 1_500_000,
}: {
  maxPixelCount?: number;
}): JSX.Element | null {
  const [speed, setSpeed] = useState<number | null>(null);

  useEffect(() => {
    if (!canRenderShader()) return;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const apply = () => setSpeed(query.matches ? 0 : MESH_SPEED);
    apply();
    query.addEventListener('change', apply);
    return () => query.removeEventListener('change', apply);
  }, []);

  if (speed === null) return null;

  return (
    <SimplexNoise
      className='absolute inset-0'
      colors={MESH_COLORS}
      // The canvas is fullscreen (the intro clips a window onto it), so on a
      // retina display the default resolution is 5M+ fragments per frame.
      // The gradient is soft noise — capped resolution is indistinguishable
      // and cuts the per-frame GPU work by ~70%.
      maxPixelCount={maxPixelCount}
      scale={3}
      softness={1}
      speed={speed}
      stepsPerColor={2}
      webGlContextAttributes={WEBGL_CONTEXT_ATTRIBUTES}
    />
  );
}
