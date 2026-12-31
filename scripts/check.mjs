/**
 * scripts/check.mjs
 * The project check: route types, then TypeScript, ESLint and the tests side by side.
 * Run with `node scripts/check.mjs` (or `npm run check`). Calls each tool's JS entry
 * point in node_modules, so it needs no npm, no .bin shims and no network.
 * Exits 1 if any step fails.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

function run(name, args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd: root,
      env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
    });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));

    const finish = (passed) => {
      console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}`);
      if (output.trim()) console.log(`${output.trim()}\n`);
      resolve(passed);
    };
    // 'close' still follows a failed start, with a non-zero code.
    child.on('error', (error) => (output += error.message));
    child.on('close', (code) => finish(code === 0));
  });
}

// TypeScript includes the generated route types, so they must be current first.
const typegen = await run('next typegen', ['node_modules/next/dist/bin/next', 'typegen']);
const rest = await Promise.all([
  run('typecheck', ['node_modules/typescript/lib/tsc.js', '--noEmit']),
  run('eslint', ['node_modules/eslint/bin/eslint.js', '.']),
  run('tests', ['--test', 'tests/opensign.test.mjs', 'tests/slack.test.mjs']),
]);

const passed = typegen && rest.every(Boolean);
console.log(passed ? 'Check passed.' : 'Check FAILED.');
process.exitCode = passed ? 0 : 1;
