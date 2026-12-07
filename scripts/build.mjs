#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const entry = path.join(rootDir, 'src', 'index.ts');

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

// 1. Emit TypeScript declarations (.d.ts) with explicit NodeNext-compatible .js specifiers
const tscBin = path.join(
  rootDir,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'tsc.cmd' : 'tsc'
);
execFileSync(tscBin, ['-p', 'tsconfig.build.json', '--emitDeclarationOnly'], {
  cwd: rootDir,
  stdio: 'inherit',
});

const banner = {
  js: '/* @flatsolid/font-weld | MIT License | https://github.com/FlatSolid/font-weld */',
};

// 2. Build ESM bundle (keeps opentype.js, clipper2-js, earcut external for bundler/Node deduplication)
await esbuild.build({
  entryPoints: [entry],
  outfile: path.join(distDir, 'index.mjs'),
  bundle: true,
  minify: true,
  sourcemap: true,
  format: 'esm',
  platform: 'neutral',
  mainFields: ['module', 'main'],
  target: ['es2022'],
  legalComments: 'none',
  banner,
  external: ['opentype.js', 'clipper2-js', 'earcut'],
});

// 3. Build CJS bundle:
//    - Keeps opentype.js external (ships standard CJS ./dist/opentype.js)
//    - Bundles ESM-only earcut (ISC) and ESM-only clipper2-js (BSL-1.0) so Node 18/20/22 CJS
//      require('@flatsolid/font-weld') never hits ERR_REQUIRE_ESM!
await esbuild.build({
  entryPoints: [entry],
  outfile: path.join(distDir, 'index.cjs'),
  bundle: true,
  minify: true,
  sourcemap: true,
  format: 'cjs',
  platform: 'node',
  target: ['node18'],
  legalComments: 'none',
  banner,
  external: ['opentype.js'],
});

const dtsFiles = [];
function collectDts(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) collectDts(full);
    else if (ent.name.endsWith('.d.ts')) dtsFiles.push(path.relative(distDir, full));
  }
}
collectDts(distDir);

if (!fs.existsSync(path.join(distDir, 'index.d.ts'))) {
  throw new Error('Missing dist/index.d.ts after tsc declaration emit.');
}

console.log('\n=== @flatsolid/font-weld Bundle Size Report ===');
for (const file of ['index.mjs', 'index.cjs']) {
  const full = path.join(distDir, file);
  const raw = fs.readFileSync(full);
  const gz = zlib.gzipSync(raw, { level: 9 });
  console.log(
    `  dist/${file.padEnd(12)} raw=${(raw.length / 1024).toFixed(2).padStart(6)} KB (${raw.length.toLocaleString()} B) | gzip=${(gz.length / 1024).toFixed(2).padStart(6)} KB (${gz.length.toLocaleString()} B)`
  );
}
console.log(`  declarations   ${dtsFiles.length} .d.ts files (including dist/index.d.ts)`);
