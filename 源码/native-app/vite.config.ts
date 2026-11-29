import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import fs from 'node:fs';
const here = import.meta.dirname;
const reader = path.resolve(here, '..');
const shim = (name: string) => path.resolve(here, `src/shims/${name}.tsx`);
export default defineConfig(({mode}) => ({
  plugins: [react(), {
    name: 'zhidu-starter-library',
    transformIndexHtml: html => html.replace('<title>大观阅读器</title>', '<title>大观智读</title>'),
    apply: (_config, env) => env.command === 'build' && (env.mode === 'zhidu' || env.mode === 'zhidu-public'),
    buildStart() {
      const publicEdition = mode === 'zhidu-public';
      const variable = publicEdition ? 'DAGUAN_PUBLIC_STARTER_ARCHIVE' : 'DAGUAN_STARTER_ARCHIVE';
      const folder = publicEdition ? 'zhidu-public' : 'zhidu-content';
      const archive = process.env[variable] || path.resolve(reader, '../.build-cache', folder, 'library.zip');
      if (!fs.existsSync(archive)) throw new Error('智读版缺少内置资料包，请配置 ' + variable + '。');
      this.emitFile({type: 'asset', fileName: 'starter/library.zip', source: fs.readFileSync(archive)});
    },
  }, {
    name: 'bundle-offline-pdf-resources',
    buildStart() {
      if (this.meta.watchMode) return;
      const pdf = path.join(reader,'node_modules/pdfjs-dist');
      for (const folder of ['cmaps','standard_fonts','wasm','iccs']) {
        for (const entry of fs.readdirSync(path.join(pdf,folder),{withFileTypes:true})) {
          if (entry.isFile()) this.emitFile({type:'asset',fileName:'vendor/pdfjs/'+folder+'/'+entry.name,source:fs.readFileSync(path.join(pdf,folder,entry.name))});
        }
      }
      this.emitFile({type:'asset',fileName:'vendor/pdfjs/LICENSE',source:fs.readFileSync(path.join(pdf,'LICENSE'))});
    },
  }, {
    name: 'native-public-assets',
    apply: 'build',
    writeBundle({dir}) {
      if (!dir) throw new Error('Missing native bundle directory');
      const publicDir = path.join(reader, 'public');
      for (const entry of ['audio','skin-previews','skins','vendor','favicon.svg','transight-icon.png','transight-icon.svg','file.svg','globe.svg','window.svg']) {
        fs.cpSync(path.join(publicDir,entry),path.join(dir,entry),{recursive:true});
      }
    },
  }],
  clearScreen: false,
  publicDir: path.join(reader, 'public'),
  cacheDir: path.join(here, 'node_modules/.vite'),
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: [
      {find: /^@\/lib\/local-data\/offline$/, replacement: path.resolve(here, 'src/adapters/offline.ts')},
      {find: /^(?:@\/components\/|\.\/)reading-mode-nav$/, replacement: shim('reading-mode-nav')},
      {find: /^next\/navigation$/, replacement: shim('navigation')},
      {find: /^next\/link$/, replacement: shim('link')},
      {find: /^next\/image$/, replacement: shim('image')},
      {find: '@reader', replacement: reader},
      {find: '@', replacement: reader},
    ],
  },
  server: {host: '127.0.0.1', port: 1420, strictPort: true, fs: {allow: [here, reader]}},
  build: {copyPublicDir: false, target: ['es2022', 'chrome105'], sourcemap: false, outDir: 'dist', chunkSizeWarningLimit: 1800},
}));
