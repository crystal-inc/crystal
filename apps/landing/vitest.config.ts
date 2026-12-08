import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { testTimeouts } from '@repo/vitest-config';

export default defineConfig({
  plugins: [react()],
  resolve: { dedupe: ['react', 'react-dom'] },
  test: {
    ...testTimeouts,
    environment: 'jsdom',
    include: ['__tests__/**/*.test.{ts,tsx}'],
  },
});
