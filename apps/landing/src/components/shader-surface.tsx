'use client';

import { useCallback, type JSX } from 'react';
import { connectShaderCanvas, type ShaderProgram } from './shader-canvas';

/**
 * A canvas that runs one shader program while it is on screen. `program` is
 * a factory, so a program that keeps state between frames (an eased pointer)
 * gets a fresh copy for every canvas it draws on.
 */
export function ShaderSurface({
  className,
  program,
}: {
  className?: string;
  program: () => ShaderProgram;
}): JSX.Element {
  const connect = useCallback(
    (canvas: HTMLCanvasElement | null) => {
      if (!canvas) return;
      return connectShaderCanvas(canvas, program());
    },
    [program],
  );

  return <canvas aria-hidden='true' className={className} ref={connect} />;
}
