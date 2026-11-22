/** Build-time flag replaced by the application bundler; no runtime environment probe. */
interface ImportMetaEnv {
  readonly DEV: boolean;
  readonly VITE_E2E?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module '*.svg?raw' {
  const svg: string;
  export default svg;
}
