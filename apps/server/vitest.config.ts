import { resolve } from 'path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    root: '.',
    environment: 'node',
    include: ['__tests__/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', '__tests__/**/*.types.test.ts'],
    typecheck: {
      enabled: true,
      include: ['__tests__/**/*.types.test.ts'],
    },
  },
  resolve: {
    alias: { '@': resolve(__dirname, 'src') },
  },
})
