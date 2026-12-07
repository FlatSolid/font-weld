#!/usr/bin/env node
/**
 * Automated commercial compliance, license & leak-prevention gate for @flatsolid/font-weld:
 *  1. Audits LICENSE (MIT, Copyright (c) 2026 FlatSolid)
 *  2. Audits package.json (MIT, zero three/jszip dependencies, strictly minimal runtime deps)
 *  3. Audits THIRD_PARTY_NOTICES.md (credits opentype.js MIT, clipper2-js BSL-1.0, earcut ISC, bundled OFL-1.1 font)
 *  4. Audits every package in package-lock.json against permissive-only licenses (0 copyleft / NC)
 *  5. Scans all repository files for zero private tokens, personal paths, internal brand names,
 *     hardcoded private domains, or competitor names (while allowing live demo links to
 *     https://svgtostl.org/text-to-stl and https://svgtostl.org/cake-topper-maker)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const errors = [];
function fail(msg) {
  errors.push(msg);
}

// 1. Audit LICENSE
const licensePath = path.join(rootDir, 'LICENSE');
if (!fs.existsSync(licensePath)) {
  fail('Missing LICENSE file.');
} else {
  const lic = fs.readFileSync(licensePath, 'utf8');
  if (
    !lic.includes('MIT License') ||
    !lic.includes('Copyright (c) 2026 FlatSolid') ||
    !lic.includes('Permission is hereby granted, free of charge')
  ) {
    fail('LICENSE must contain standard MIT License text for "Copyright (c) 2026 FlatSolid".');
  }
}

// 2. Audit package.json
const pkgPath = path.join(rootDir, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

if (pkg.license !== 'MIT') {
  fail(`package.json license must be "MIT", got "${pkg.license}".`);
}

const ALLOWED_RUNTIME_DEPS = new Set(['opentype.js', 'clipper2-js', 'earcut']);
for (const depName of Object.keys(pkg.dependencies ?? {})) {
  if (!ALLOWED_RUNTIME_DEPS.has(depName)) {
    fail(`Unexpected runtime dependency "${depName}" in package.json.`);
  }
}

for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
  const deps = pkg[field] ?? {};
  for (const forbidden of ['three', '@types/three', 'jszip', '@types/jszip']) {
    if (forbidden in deps) {
      fail(`Forbidden dependency "${forbidden}" found in package.json ${field}.`);
    }
  }
}

// 3. Audit THIRD_PARTY_NOTICES.md
const noticesPath = path.join(rootDir, 'THIRD_PARTY_NOTICES.md');
if (!fs.existsSync(noticesPath)) {
  fail('Missing THIRD_PARTY_NOTICES.md.');
} else {
  const notices = fs.readFileSync(noticesPath, 'utf8');
  for (const required of [
    'opentype.js',
    'MIT',
    'clipper2-js',
    'Boost Software License 1.0',
    'earcut',
    'ISC',
    'Fredoka',
    'OFL-1.1',
  ]) {
    if (!notices.includes(required)) {
      fail(`THIRD_PARTY_NOTICES.md missing required attribution: "${required}".`);
    }
  }
}

// 4. Audit package-lock.json (strict permissive allowlist; 0 copyleft / non-commercial)
const ALLOWED_LICENSES = new Set([
  'MIT',
  'MIT-0',
  'ISC',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'BSL-1.0',
  'Boost Software License',
  'Boost Software License 1.0',
  'OFL-1.1',
  '0BSD',
  'Unlicense',
  'CC0-1.0',
  'BlueOak-1.0.0',
  'Python-2.0',
  'Zlib',
  'WTFPL',
  'CC-BY-3.0',
  'CC-BY-4.0',
  'Artistic-2.0',
]);

const FORBIDDEN_LICENSE_RE =
  /\b(AGPL|GPL|LGPL|CC-BY-NC|SSPL|BUSL|EUPL|MPL|EPL|CPL|CDDL|OSL|CPAL|RPL|QPL|SLEEPYCAT|NON-?COMMERCIAL)\b/i;

function isPermissiveLicenseExpr(expr) {
  if (!expr || typeof expr !== 'string') return false;
  const trimmed = expr.trim().replace(/^\(+|\)+$/g, '').trim();
  const orBranches = trimmed.split(/\s+OR\s+/i);
  for (const branch of orBranches) {
    const cleanBranch = branch.trim().replace(/^\(+|\)+$/g, '').trim();
    if (FORBIDDEN_LICENSE_RE.test(cleanBranch)) continue;
    const andParts = cleanBranch
      .split(/\s+AND\s+/i)
      .map((p) => p.trim().replace(/^\(+|\)+$/g, ''));
    if (andParts.length > 0 && andParts.every((p) => ALLOWED_LICENSES.has(p))) {
      return true;
    }
  }
  return false;
}

const lockPath = path.join(rootDir, 'package-lock.json');
let auditedPackages = 0;
if (!fs.existsSync(lockPath)) {
  fail('Missing package-lock.json (run npm install first).');
} else {
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  const packages = lock.packages ?? {};
  for (const [pkgKey, meta] of Object.entries(packages)) {
    if (pkgKey === '') continue;
    auditedPackages++;
    let lic = typeof meta.license === 'string' ? meta.license : '';
    if (!lic) {
      const diskPkgPath = path.join(rootDir, pkgKey, 'package.json');
      if (fs.existsSync(diskPkgPath)) {
        const diskPkg = JSON.parse(fs.readFileSync(diskPkgPath, 'utf8'));
        lic =
          typeof diskPkg.license === 'string'
            ? diskPkg.license
            : typeof diskPkg.license?.type === 'string'
              ? diskPkg.license.type
              : '';
      }
    }
    if (!lic || !isPermissiveLicenseExpr(lic)) {
      fail(`Disallowed or missing license for "${pkgKey}": "${lic || 'UNKNOWN'}"`);
    }
  }
}

// 5. Scan repository source, docs, config & dist files for leaks & competitor names
//    Case-sensitive SvgToSTL permits lowercase live demo links:
//      https://svgtostl.org/text-to-stl
//      https://svgtostl.org/cake-topper-maker
const LEAK_RULES = [
  { label: 'gefeisites', re: /gefeisites/i },
  { label: 'pvuv', re: /pvuv/i },
  { label: 'adblock', re: /adblock/i },
  { label: 'bllli', re: /bllli/i },
  { label: '/Users/', re: /\/Users\// },
  { label: 'SvgToSTL', re: /SvgToSTL/ },
  { label: '@svgtostl', re: /@svgtostl/i },
  { label: '@svg-stl', re: /@svg-stl/i },
  { label: 'svg-stl-studio', re: /svg-stl-studio/i },
  { label: 'ai.svgtostl.org', re: /ai\.svgtostl\.org/i },
  { label: 'bakecad', re: /bakecad/i },
  { label: 'cuttermint', re: /cuttermint/i },
  { label: 'orca', re: /\borca\b/i },
  { label: 'vextrude', re: /vextrude/i },
  { label: 'flip3d', re: /flip3d/i },
  { label: 'imagetostl', re: /imagetostl/i },
  { label: 'convert3d', re: /convert3d/i },
  { label: 'meshcast', re: /meshcast/i },
  { label: 'cookiecad', re: /cookiecad/i },
  { label: 'svg2stl', re: /svg2stl/i },
  { label: 'cuttle', re: /cuttle/i },
  { label: 'meshy', re: /meshy/i },
  { label: 'tripo', re: /tripo/i },
];

// Also ensure no unauthorized svgtostl.org paths (like private font paths) slip in
const ALLOWED_DEMO_URLS = new Set([
  'https://svgtostl.org/text-to-stl',
  'https://svgtostl.org/cake-topper-maker',
]);
const SVGTOSTL_URL_RE = /https?:\/\/[^\s"'`)>]*svgtostl\.org[^\s"'`)>]*/gi;

const IGNORE_DIRS = new Set(['node_modules', '.git', 'coverage']);
const IGNORE_FILES = new Set(['package-lock.json', 'scripts/verify-licenses.mjs']);
const TEXT_EXTS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.cjs',
  '.json',
  '.md',
  '.html',
  '.css',
  '.yml',
  '.yaml',
  '.txt',
  '',
]);

let scannedFiles = 0;

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(rootDir, full).split(path.sep).join('/');
    if (entry.isDirectory()) {
      walk(full);
      continue;
    }
    if (IGNORE_FILES.has(rel)) continue;
    if (entry.name.endsWith('.map')) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!TEXT_EXTS.has(ext) && entry.name !== 'LICENSE') continue;

    scannedFiles++;
    const content = fs.readFileSync(full, 'utf8');
    for (const rule of LEAK_RULES) {
      const m = rule.re.exec(content);
      if (m) {
        fail(`Leak pattern "${rule.label}" ("${m[0]}") found in ${rel}`);
      }
    }

    // Verify any svgtostl.org reference is strictly one of the two approved live demo links
    SVGTOSTL_URL_RE.lastIndex = 0;
    let urlMatch;
    while ((urlMatch = SVGTOSTL_URL_RE.exec(content)) !== null) {
      const cleanUrl = urlMatch[0].replace(/[.,;:]+$/, '');
      if (!ALLOWED_DEMO_URLS.has(cleanUrl)) {
        fail(`Unauthorized svgtostl.org URL "${cleanUrl}" found in ${rel}`);
      }
    }
  }
}

walk(rootDir);

if (errors.length > 0) {
  console.error(`verify:licenses FAILED (${errors.length} issue${errors.length === 1 ? '' : 's'}):`);
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(
  `[PASS] verify:licenses — MIT verified, ${Object.keys(pkg.dependencies ?? {}).length} minimal permissive runtime deps (${Object.keys(pkg.dependencies ?? {}).join(', ')}), ${auditedPackages} lockfile packages audited (0 copyleft / 0 NC), ${scannedFiles} files scanned (0 leaks, 0 competitor names).`
);
