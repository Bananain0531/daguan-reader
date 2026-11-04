import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import fs from 'node:fs';
const here = import.meta.dirname;
const reader = process.env.TRANSIGHT_READER_ROOT || (fs.existsSync(path.resolve(here, '../reader-source/components')) ? path.resolve(here, '../reader-source') : path.resolve(here, '..'));
const shim = (name: string) => path.resolve(here, `src/shims/${name}.tsx`);
export default defineConfig({
  plugins: [react(), {
    name: 'omit-retired-recharge-asset',
    apply: 'build',
    writeBundle(output) {
      if (output.dir) fs.rmSync(path.resolve(here, output.dir, 'payment-qr-a84373c7d7055e0c.jpg'), {force: true});
    },
  }],
  clearScreen: false,
  publicDir: path.join(reader, 'public'),
  cacheDir: path.join(here, 'node_modules/.vite'),
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: [
      {find: /^@\/lib\/local-data\/offline$/, replacement: path.resolve(here, 'src/adapters/offline.ts')},
      {find: /^(?:@\/components\/|\.\/)account-menu$/, replacement: path.resolve(here, 'src/adapters/account-menu.tsx')},
      {find: /^(?:@\/components\/|\.\/)reading-mode-nav$/, replacement: shim('reading-mode-nav')},
      {find: /^next\/navigation$/, replacement: shim('navigation')},
      {find: /^next\/link$/, replacement: shim('link')},
      {find: /^next\/image$/, replacement: shim('image')},
      {find: '@reader', replacement: reader},
      {find: '@', replacement: reader},
    ],
  },
  server: {host: '127.0.0.1', port: 1420, strictPort: true, fs: {allow: [here, reader]}},
  build: {target: ['es2022', 'chrome105'], sourcemap: false, outDir: 'dist', chunkSizeWarningLimit: 1800},
});
