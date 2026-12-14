import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';

/** Unpacked worker has no parent package.json; without this Node treats .js as CJS and crashes. */
function writeWorkerPackageJson(): Plugin {
  return {
    name: 'forge-worker-package-json',
    closeBundle() {
      const dir = resolve('out/main');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ type: 'module' }, null, 2));
    },
  };
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: ['@forge/core'] }), writeWorkerPackageJson()],
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/main/index.ts'),
          worker: resolve('src/main/worker.ts'),
        },
      },
    },
  },
  preload: {
    // Sandboxed preload cannot load ESM (`import` → white screen in packaged builds).
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/preload/index.ts'),
        },
        output: {
          format: 'cjs',
          entryFileNames: '[name].cjs',
        },
      },
    },
  },
  renderer: {
    root: resolve('src/renderer'),
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/renderer/index.html'),
        },
      },
    },
    plugins: [react()],
  },
});
