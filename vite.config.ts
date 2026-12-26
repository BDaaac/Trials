import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'src/ui',
  // Приложение открывается с диска, поэтому пути относительные.
  base: './',
  publicDir: resolve('assets'),
  plugins: [react(), {
    // Адрес сервера разработки в готовом приложении не нужен.
    name: 'csp', apply: 'build', transformIndexHtml: (html) => html.replace(' ws://localhost:5183', ''),
  }],
  build: { outDir: resolve('dist/ui'), emptyOutDir: true, target: 'chrome140', chunkSizeWarningLimit: 1500 },
  server: { port: 5183, strictPort: true },
});
