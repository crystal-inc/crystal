/** Build-time flag replaced by the application bundler; no runtime environment probe. */
interface ImportMetaEnv {
  readonly DEV: boolean;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
