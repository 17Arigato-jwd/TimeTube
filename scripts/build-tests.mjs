import { readdir } from 'node:fs/promises';
import { build } from 'esbuild';

await build({
  entryPoints: (await readdir('tests')).filter((name) => name.endsWith('.test.ts')).map((name) => `tests/${name}`),
  outdir: 'dist-tests',
  outExtension: { '.js': '.cjs' },
  bundle: true,
  external: ['jsdom'],
  platform: 'node',
  format: 'cjs',
  target: 'node18',
});
