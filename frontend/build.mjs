import { build } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';

await mkdir('../agent_arena/web/assets', { recursive: true });
await build({
  entryPoints: ['src/main.jsx'],
  outfile: '../agent_arena/web/assets/arena.js',
  bundle: true,
  minify: true,
  jsx: 'automatic',
  legalComments: 'eof',
});
await copyFile('index.html', '../agent_arena/web/index.html');
