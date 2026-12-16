/** `<viewer>/<file>.wasm?preview-runtime`: see `documentPreviewRuntimes` in `scripts/`. */
declare module '*.wasm?preview-runtime' {
  const runtime: import('@/platform/ClientHost').PreviewRuntime;
  export default runtime;
}
