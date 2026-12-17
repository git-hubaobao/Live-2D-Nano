import { defineConfig } from 'vite';
import { build as bundle } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import brand from './desktop/brand/theme.json';

export default defineConfig({
  plugins: [react(), tailwindcss(), {
    name: 'standalone-holo-player',
    async buildStart() {
      await bundle({entryPoints:['src/holo/player/index.ts'],bundle:true,minify:true,format:'iife',
        platform:'browser',target:'es2022',outfile:'public/holo-player.js'});
      await writeFile('public/holo-license.txt', (await readFile('NOTICE.md','utf8')) + '\n' + await readFile('LICENSE','utf8'));
    },
  }, {
    name: 'studio-brand',
    transformIndexHtml(html) {
      return html.replace('%PRODUCT_TITLE%', brand.title).replace('</head>',
        `<script>const route = new URLSearchParams(location.search); if (route.get('overlay') !== '1' && route.get('desktop') !== '1') document.documentElement.style.backgroundColor = '${brand.themes.light.window}';</script></head>`);
    },
  }],
  server: {
    port: 5173,
    host: '0.0.0.0',
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
