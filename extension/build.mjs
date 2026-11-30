/**
 * Extension build via esbuild (IIFE bundles, no framework, minimal parse time).
 * Usage:
 *   node extension/build.mjs          # one-shot build
 *   node extension/build.mjs --watch  # rebuild on change
 */
import * as esbuild from 'esbuild';
import { cpSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const extDir = join(root, 'extension');
const srcDir = join(extDir, 'src');
const distDir = join(extDir, 'dist');

const entries = [
  { entry: join(srcDir, 'content.ts'), out: join(distDir, 'content.js') },
  { entry: join(srcDir, 'background.ts'), out: join(distDir, 'background.js') },
  { entry: join(srcDir, 'offscreen.ts'), out: join(distDir, 'offscreen.js') },
  { entry: join(srcDir, 'popup.ts'), out: join(distDir, 'popup.js') },
];

const common = {
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['chrome120'],
  minify: true,
  sourcemap: false,
  logLevel: 'info',
  define: { 'process.env.NODE_ENV': '"production"' },
};

function copyStatic() {
  mkdirSync(distDir, { recursive: true });
  cpSync(join(srcDir, 'popup.html'), join(distDir, 'popup.html'));
  cpSync(join(srcDir, 'popup.css'), join(distDir, 'popup.css'));
  cpSync(join(srcDir, 'offscreen.html'), join(distDir, 'offscreen.html'));
  console.log('copied popup.html, popup.css, offscreen.html -> dist/');
}

const watch = process.argv.includes('--watch');

if (watch) {
  const contexts = [];
  for (const { entry, out } of entries) {
    contexts.push(
      await esbuild.context({ ...common, entryPoints: [entry], outfile: out }),
    );
  }
  for (const ctx of contexts) await ctx.watch();
  copyStatic();
  console.log('watching extension sources...');
} else {
  for (const { entry, out } of entries) {
    await esbuild.build({ ...common, entryPoints: [entry], outfile: out });
  }
  copyStatic();
  console.log('extension build complete -> extension/dist/');
}
