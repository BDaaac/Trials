import { builtinModules } from 'node:module';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'dist/main', emptyOutDir: true, target: 'node24', minify: false, ssr: true,
    rollupOptions: {
      input: { main: resolve('src/main/main.ts'), engine: resolve('src/main/engine.ts'), keeper: resolve('src/core/keeper.ts') },
      external: ['electron', ...builtinModules, ...builtinModules.map((m) => `node:${m}`)],
      output: { format: 'es', entryFileNames: '[name].js',
        // Общий код лежит рядом с keeper.js: attempt.ts ищет его в своей папке.
        chunkFileNames: '[name].js' },
    },
  },
});
