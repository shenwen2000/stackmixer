import { defineConfig } from 'vite'

export default defineConfig({
  root: 'studio',
  build: { outDir: '../dist/studio', emptyOutDir: true, target: 'es2022' },
  server: { host: '127.0.0.1' }
})
