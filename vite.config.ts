import { defineConfig } from 'vite';
import { rgcGameVitePlugin, VIRTUAL_SDK_ID } from '@rgc/game-kit/vite';
import rgcConfig from './rgc.config';

export default defineConfig({
  base: './',
  plugins: [rgcGameVitePlugin(rgcConfig), {
    // Game Kit 0.1.1 passes remote defaults to the SDK, but not to the TapTap adapter.
    name: 'taptap-reward-policy',
    transform(code, id) {
      if (id !== `\0${VIRTUAL_SDK_ID}` || !code.includes('createTapTapAdapter')) return;
      const guarded = code.replace('createTapTapAdapter({})',
        'createTapTapAdapter({ allowWebMockFallback: targetMeta.defaultRemoteConfig.allowWebMockFallback })');
      if (guarded === code) this.error('Check TapTap adapter mock reward policy after Game Kit upgrade');
      return guarded;
    },
  }],
  server: {
    host: '0.0.0.0',
    port: 5178,
    strictPort: true,
  },
  build: {
    target: 'es2022',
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
