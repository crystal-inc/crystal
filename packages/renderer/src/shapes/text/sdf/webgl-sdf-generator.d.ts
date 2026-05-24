// Minimal ambient stub for webgl-sdf-generator — extend as new methods are consumed.
// The package's only export is the factory function; calling it returns an
// object with `generate`, `generateIntoCanvas`, plus `webgl` / `javascript`
// sub-objects exposing the same shape for direct implementation selection.
// See node_modules/webgl-sdf-generator/README.md.
declare module 'webgl-sdf-generator' {
  export interface SdfImplementation {
    generate(
      width: number,
      height: number,
      path: string,
      viewBox: readonly [number, number, number, number],
      maxDistance: number,
      exponent?: number,
    ): Uint8Array;
    isSupported?: () => boolean;
  }

  export interface SdfGenerator extends SdfImplementation {
    webgl: SdfImplementation;
    javascript: SdfImplementation;
  }

  const initSDFGenerator: () => SdfGenerator;
  export default initSDFGenerator;
}
