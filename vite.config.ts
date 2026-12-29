import { defineConfig } from 'vite';
import { rgcGameVitePlugin } from '@rgc/game-kit/vite';
import rgcConfig from './rgc.config';

export default defineConfig({
  base: './',
  plugins: [rgcGameVitePlugin(rgcConfig)],
  server: {
    host: '0.0.0.0',
    port: 5178,
    strictPort: true,
  },
  build: {
    target: ['es2018', 'chrome70', 'safari13'],
    cssTarget: 'chrome70',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.endsWith('/three/build/three.core.js')) return 'three-core';
          if (id.endsWith('/three/build/three.module.js')) return 'three-webgl';
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
