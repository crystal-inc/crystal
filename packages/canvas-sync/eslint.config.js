import { config } from '@repo/eslint-config/base';

// `generated/` is build output — the Figma artifact `build:client` emits.
export default [{ ignores: ['generated/**'] }, ...config];
