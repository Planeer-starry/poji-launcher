import { build } from 'esbuild';
import fs from 'node:fs';

const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  sourcemap: false,
  minify: false,
  logLevel: 'info',
};
await build({
  ...common,
  entryPoints: ['src/main/main.ts'],
  outfile: 'dist/main/main.js',
  external: ['electron', 'better-sqlite3'],
});
await build({
  ...common,
  entryPoints: ['src/main/preload.ts'],
  outfile: 'dist/main/preload.js',
  external: ['electron'],
});
await build({
  ...common,
  entryPoints: ['src/main/web-main.ts'],
  outfile: 'dist/main/web-main.js',
  external: ['better-sqlite3'],
});
fs.writeFileSync('dist/main/package.json', JSON.stringify({ type: 'commonjs' }, null, 2));
