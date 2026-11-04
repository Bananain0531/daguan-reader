// Existing backup browser tests need a TS module origin, not a live account
// service. Serve only an empty test page and original client modules.
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const snapshot = path.resolve(app, '../reader-source');
const reader = process.env.TRANSIGHT_READER_ROOT || (fs.existsSync(path.join(snapshot, 'components')) ? snapshot : path.resolve(app, '..'));
const out = path.join(app, 'test-results/original-project-b');
fs.mkdirSync(out, {recursive: true});
const log = fs.createWriteStream(path.join(out, 'regression.log'));
let server;
let exitCode = 1;
try {
  server = await createServer({
    configFile: false, root: reader, appType: 'custom', publicDir: false,
    cacheDir: path.join(out, '.vite'),
    resolve: {alias: {'@': reader}},
    optimizeDeps: {include: ['jszip', 'fflate', 'zod', '@noble/hashes/sha2.js']},
    server: {host: '127.0.0.1', port: 0, strictPort: false, fs: {allow: [reader, app]}},
    plugins: [{name: 'synthetic-backup-test-page', configureServer(host) {
      host.middlewares.use((request, response, next) => {
        if (request.url?.split('?')[0] === '/login') {
          response.setHeader('Content-Type', 'text/html; charset=utf-8');
          response.setHeader('Cache-Control', 'no-store');
          response.end('<!doctype html><html><head><title>Synthetic backup tests</title></head><body></body></html>');return;
        }
        if (request.url?.startsWith('/api/')) {response.statusCode = 503;response.end('No account service exists in this test fixture.');return;}
        next();
      });
    }}],
  });
  await server.listen();
  const address = server.httpServer.address();
  if (!address || typeof address === 'string') throw new Error('Fixture has no loopback port');
  const origin = `http://127.0.0.1:${address.port}`;
  const npm = path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
  exitCode = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [npm, 'run', 'test:project-b'], {cwd: reader, env: {...process.env, TRANSIGHT_TEST_ORIGIN: origin}, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']});
    child.stdout.pipe(log, {end: false});child.stderr.pipe(log, {end: false});
    child.once('error', reject);child.once('exit', code => resolve(code ?? 1));
  });
} catch (error) {
  log.write(String(error instanceof Error ? error.stack : error) + '\n');
} finally {
  await server?.close();
  await new Promise(resolve => log.end(resolve));
  const result = {status: exitCode === 0 ? 'PASS' : 'FAIL', exitCode, command: 'original npm run test:project-b', scope: 'Empty loopback module fixture, temporary browser profiles, synthetic data only; no account service or real database'};
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));process.exitCode = exitCode;
}
