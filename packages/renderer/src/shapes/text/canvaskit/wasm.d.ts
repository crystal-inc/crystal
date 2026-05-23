// Ambient module declarations for Vite asset imports.
declare module '*.wasm?url' {
  const url: string;
  export default url;
}

declare module 'canvaskit-wasm/bin/canvaskit.wasm?url' {
  const url: string;
  export default url;
}
