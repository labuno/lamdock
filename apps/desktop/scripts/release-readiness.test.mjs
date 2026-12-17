import assert from 'node:assert/strict';
import { copyFile, mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { verifyReleaseVersion } from './verify-release-version.mjs';

async function fixture(t) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'lam-release-check-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'src-tauri'), { recursive: true });
  const files = {
    'package.json': JSON.stringify({ version: '0.4.4' }),
    'package-lock.json': JSON.stringify({
      version: '0.4.4',
      packages: { '': { version: '0.4.4' } },
    }),
    'src-tauri/tauri.conf.json': JSON.stringify({ version: '0.4.4' }),
    'src-tauri/Cargo.toml': '[package]\nname = "localagentmanager-core"\nversion = "0.4.4"\n',
    'src-tauri/Cargo.lock': '[[package]]\nname = "localagentmanager-core"\nversion = "0.4.4"\n',
  };
  for (const [name, body] of Object.entries(files)) await writeFile(path.join(root, name), body);
  return { root, files };
}

test('release version validation accepts matching source, tag and input without rewriting files', async (t) => {
  const { root, files } = await fixture(t);
  assert.equal(await verifyReleaseVersion(root, { tag: 'v0.4.4', version: '0.4.4' }), '0.4.4');
  assert.equal(await verifyReleaseVersion(root), '0.4.4');
  for (const [name, body] of Object.entries(files))
    assert.equal(await readFile(path.join(root, name), 'utf8'), body);
});

test('rejects tag and input conflicts and invalid package versions', async (t) => {
  const { root } = await fixture(t);
  await assert.rejects(verifyReleaseVersion(root, { tag: 'v0.4.3' }), /tag.*mismatch/);
  await assert.rejects(verifyReleaseVersion(root, { tag: '0.4.4' }), /tag.*mismatch/);
  await assert.rejects(verifyReleaseVersion(root, { version: '0.4.5' }), /input.*mismatch/);
  await writeFile(path.join(root, 'package.json'), '{}');
  await assert.rejects(verifyReleaseVersion(root), /invalid.*version/);
});

for (const file of [
  'package-lock.json',
  'src-tauri/tauri.conf.json',
  'src-tauri/Cargo.toml',
  'src-tauri/Cargo.lock',
]) {
  test(`rejects inconsistent ${file}`, async (t) => {
    const { root, files } = await fixture(t);
    await writeFile(path.join(root, file), files[file].replaceAll('0.4.4', '0.4.3'));
    await assert.rejects(verifyReleaseVersion(root), /version mismatch/);
  });
}

test('propagates missing source file errors', async (t) => {
  const { root } = await fixture(t);
  await rm(path.join(root, 'src-tauri/Cargo.toml'));
  await assert.rejects(verifyReleaseVersion(root), { code: 'ENOENT' });
});

async function runCheck(t, fail = '') {
  const { root } = await fixture(t);
  await mkdir(path.join(root, 'apps/desktop/node_modules'), { recursive: true });
  await mkdir(path.join(root, 'apps/desktop/src-tauri'), { recursive: true });
  await writeFile(
    path.join(root, 'Makefile'),
    await readFile(new URL('../../../Makefile', import.meta.url)),
  );
  for (const tool of ['npm', 'cargo']) {
    await writeFile(
      path.join(root, tool),
      `#!/bin/sh\nprintf '%s\\n' '${tool} '"$*" >> "$CHECK_LOG"\n[ '${tool} '"$*" != "$FAIL_CHECK" ]\n`,
      { mode: 0o755 },
    );
  }
  const log = path.join(root, 'commands.log');
  const result = spawnSync('make', ['check', `NPM=${root}/npm`, `CARGO=${root}/cargo`], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, CHECK_LOG: log, FAIL_CHECK: fail },
  });
  return { result, commands: (await readFile(log, 'utf8')).trim().split('\n') };
}

test('shared check covers frontend behavior, lint, build, scripts, UI smoke and Rust gates', async (t) => {
  const { result, commands } = await runCheck(t);
  assert.equal(result.status, 0, result.stderr);
  for (const command of [
    'npm run build',
    'npm test -- --maxWorkers=2',
    'npm run lint',
    'npm run test:scripts',
    'npm run test:ui',
    'cargo fmt -- --check',
    'cargo clippy -- -D warnings',
    'cargo test -j 2',
  ]) {
    assert.ok(commands.includes(command), `missing check: ${command}\n${commands.join('\n')}`);
  }
});

test('a failed behavior check stops subsequent checks', async (t) => {
  const { result, commands } = await runCheck(t, 'npm test -- --maxWorkers=2');
  assert.notEqual(result.status, 0);
  assert.equal(commands.at(-1), 'npm test -- --maxWorkers=2');
  assert.ok(!commands.some((command) => command.startsWith('cargo test')));
});

test('CI and Release use shared checks; only matching tags can publish', async () => {
  const readWorkflow = (name) =>
    readFile(new URL(`../../../.github/workflows/${name}.yml`, import.meta.url), 'utf8');
  const ci = await readWorkflow('ci');
  const release = await readWorkflow('release');
  assert.match(ci, /run: make check/);
  assert.match(release, /run: make check/);
  assert.ok(release.indexOf('run: make check') < release.indexOf('run: make dmg'));
  assert.doesNotMatch(release, /make dmg VERSION=/);
  assert.match(release, /verify-release-version\.mjs/);
  assert.match(release, /if: startsWith\(github.ref, 'refs\/tags\/v'\)/);
  assert.match(release, /tags:\s*\n\s*- 'v\*'/);
  assert.doesNotMatch(release, /branches:|workflow_dispatch:/);
  assert.match(release, /needs: verify-release-source/);
  assert.match(release, /runs-on: macos-15\b/);
  assert.doesNotMatch(release, /macos-14/);
  assert.match(release, /prerelease: \$\{\{ needs\.build-dmg\.outputs\.prerelease == 'true' \}\}/);
});

test('release source gate accepts main history and rejects an unmerged feature tag', async (t) => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'lam-release-source-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const origin = path.join(root, 'origin');
  const checkout = path.join(root, 'checkout');
  await mkdir(origin);
  function git(cwd, ...args) {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  }
  git(origin, 'init', '-b', 'main');
  git(origin, 'config', 'user.name', 'Release Test');
  git(origin, 'config', 'user.email', 'release@example.test');
  git(origin, 'commit', '--allow-empty', '-m', 'base');
  const base = git(origin, 'rev-parse', 'HEAD');
  git(origin, 'tag', '-a', 'v0.4.4', '-m', 'release');
  git(origin, 'checkout', '-b', 'feature');
  git(origin, 'commit', '--allow-empty', '-m', 'unmerged feature');
  const feature = git(origin, 'rev-parse', 'HEAD');
  git(origin, 'checkout', 'main');
  git(origin, 'commit', '--allow-empty', '-m', 'advance main');
  const main = git(origin, 'rev-parse', 'HEAD');
  git(root, 'clone', '--no-hardlinks', origin, checkout);

  const release = await readFile(
    new URL('../../../.github/workflows/release.yml', import.meta.url),
    'utf8',
  );
  const block = release.match(
    /- name: Verify tag commit belongs to main\n\s+run: \|\n((?: {10}[^\n]*\n)+)/,
  )?.[1];
  assert.ok(block, 'source gate shell script is present');
  const script = block
    .split('\n')
    .map((line) => line.slice(10))
    .join('\n');
  function check(ref) {
    git(checkout, 'checkout', '--detach', ref);
    return spawnSync('bash', ['-e', '-c', script], { cwd: checkout, encoding: 'utf8' });
  }
  for (const ref of [base, main, 'v0.4.4']) {
    const result = check(ref);
    assert.equal(result.status, 0, result.stderr);
  }
  const rejected = check(feature);
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stdout, /release tag must point to a commit in main/);
  git(origin, 'merge', '--no-ff', 'feature', '-m', 'merge feature');
  const merged = check(feature);
  assert.equal(merged.status, 0, merged.stderr);
});

for (const [version, prerelease] of [
  ['0.4.4', false],
  ['0.4.4-rc2', true],
  ['0.4.4-beta.1+build.7', true],
  ['0.4.4+build-with-dashes', false],
]) {
  test(`release CLI emits the correct publication flag for ${version}`, async (t) => {
    const { root, files } = await fixture(t);
    for (const [name, body] of Object.entries(files)) {
      await writeFile(path.join(root, name), body.replaceAll('0.4.4', version));
    }
    await mkdir(path.join(root, 'scripts'));
    const script = path.join(root, 'scripts/verify-release-version.mjs');
    await copyFile(new URL('./verify-release-version.mjs', import.meta.url), script);
    const output = path.join(root, 'github-output');
    const result = spawnSync(process.execPath, [script], {
      encoding: 'utf8',
      env: {
        ...process.env,
        GITHUB_REF: `refs/tags/v${version}`,
        GITHUB_REF_NAME: `v${version}`,
        RELEASE_VERSION: '',
        GITHUB_OUTPUT: output,
      },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(await readFile(output, 'utf8'), `version=${version}\nprerelease=${prerelease}\n`);
  });
}
