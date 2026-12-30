import { defineConfig } from 'vite';
import { resolve } from 'path';

export default defineConfig({
  base: '/html5/',
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    target: 'es2022',
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        sw: resolve(__dirname, 'src/sw.ts'),
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js'),
        manualChunks: {
          engine: ['./src/engine/renderer/IsoRenderer.ts'],
          vendor: ['zustand'],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://127.0.0.1:8000', changeOrigin: true },
      '/ws': { target: 'ws://127.0.0.1:8000', ws: true },
      '/html5/assets/buildingthumbs': { target: 'http://127.0.0.1:8000', changeOrigin: true },
      '/html5/assets/music': { target: 'http://127.0.0.1:8000', changeOrigin: true },
    },
  },
  preview: {
    port: 4173,
    proxy: {
      '/api': { target: 'http://127.0.0.1:8000', changeOrigin: true },
      '/ws': { target: 'ws://127.0.0.1:8000', ws: true },
      '/html5/assets/buildingthumbs': { target: 'http://127.0.0.1:8000', changeOrigin: true },
      '/html5/assets/music': { target: 'http://127.0.0.1:8000', changeOrigin: true },
    },
  },
});
