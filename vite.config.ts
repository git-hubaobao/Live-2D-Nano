import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import brand from './desktop/brand/theme.json';

export default defineConfig({
  plugins: [react(), tailwindcss(), {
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
