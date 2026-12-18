import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const directories = [
  'packages/core',
  'packages/providers/google',
  'packages/providers/microsoft',
  'packages/providers/caldav',
  'packages/providers/mock',
  'packages/auth',
];
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
const forbidden = [/\bfrom\s+['"]node:/, /\brequire\(\s*['"]node:/, /\bBuffer\s*\./];

function listJsFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listJsFiles(full));
    else if (entry.name.endsWith('.js')) files.push(full);
  }
  return files;
}

for (const directory of directories) {
  const packageDir = path.join(root, directory);
  const pkg = JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8'));
  console.log(`\n== ${pkg.name}@${pkg.version}`);

  for (const [subpath, target] of Object.entries(pkg.exports ?? {})) {
    for (const condition of ['types', 'import']) {
      if (!target[condition])
        throw new Error(`${pkg.name} ${subpath} is missing the ${condition} condition`);
      const file = path.join(packageDir, target[condition]);
      if (!existsSync(file))
        throw new Error(`${pkg.name} ${subpath} points at missing ${target[condition]}`);
    }
    const entry = path.join(packageDir, target.import);
    await build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      logLevel: 'silent',
    });
    await import(pathToFileURL(entry).href);
  }
  console.log('  esbuild browser bundle + Node ESM import ok');

  const distDir = path.join(packageDir, 'dist');
  for (const file of listJsFiles(distDir)) {
    const code = readFileSync(file, 'utf8');
    for (const pattern of forbidden) {
      if (pattern.test(code)) {
        throw new Error(`${path.relative(root, file)} contains Node-only API matching ${pattern}`);
      }
    }
  }
  console.log('  dist scan: no node: imports or Buffer usage');

  execFileSync(pnpm, ['exec', 'publint', '--strict', packageDir], { cwd: root, stdio: 'inherit' });
  console.log('  publint --strict ok');

  execFileSync(pnpm, ['exec', 'attw', '--profile', 'esm-only', '--pack', packageDir], {
    cwd: root,
    stdio: 'inherit',
  });
  console.log('  attw ok');
}

console.log('\nAll package checks passed.');
