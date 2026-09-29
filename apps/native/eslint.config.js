import { config } from '@repo/eslint-config/react-internal';

export default [{ ignores: ['src-tauri/target/**', 'src-tauri/resources/local-ai/**'] }, ...config];
