import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstat, mkdtemp, realpath, rename, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Arch, Platform, build } from 'electron-builder';
import { verifyEmbeddedIcon } from './verify-win-icon.mjs';

const root = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const release = path.join(root, 'release');
const entry = 'Live 2D Nano.exe';
const portable = 'Live 2D Nano-1.0.0-win-x64-portable.exe';

function assertAppNotRunning() {
  // The portable version itself may live in release while Electron runs in Temp.
  const processes = execFileSync('tasklist.exe', ['/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true });
  assert(!processes.split(/\r?\n/).some((row) => [entry, portable].some((name) => row.toLowerCase().startsWith(`"${name.toLowerCase()}"`))),
    'Close Live 2D Nano before replacing the release directory.');
}

async function existingDirectory(dir) {
  const st = await lstat(dir).catch((err) => { if (err.code !== 'ENOENT') throw err; });
  if (!st) return false;
  const actual = await realpath(dir);
  assert(st.isDirectory() && !st.isSymbolicLink() && path.relative(dir, actual) === '' && !path.relative(root, actual).startsWith('..'),
    `Not a regular build directory inside the project: ${dir}`);
  return true;
}

assert.equal(process.platform, 'win32', 'The Windows release is built on Windows.');
const stage = await mkdtemp(path.join(root, '.win-build-'));
try {
  await build({
    projectDir: root,
    targets: Platform.WINDOWS.createTarget('dir', Arch.x64),
    publish: 'never',
    config: {
      directories: { output: stage },
      ...(process.env.NANOLIVE2D_ELECTRON_DIST && { electronDist: process.env.NANOLIVE2D_ELECTRON_DIST }),
    },
  });
  const ready = path.join(stage, 'win-unpacked');
  assert(await existingDirectory(ready), 'Unpacked Windows runtime was not generated.');
  const exes = (await readdir(ready)).filter((name) => /\.exe$/i.test(name));
  assert.deepEqual(exes, [entry], 'The release folder must contain exactly one top-level EXE.');
  assert((await lstat(path.join(ready, 'resources', 'app.asar'))).isFile(), 'Missing the packaged application.');
  await verifyEmbeddedIcon(path.join(ready, entry));
  assertAppNotRunning();
  const previous = path.join(stage, 'previous-release');
  const hadPrevious = await existingDirectory(release);
  if (hadPrevious) await rename(release, previous);
  try { await rename(ready, release); }
  catch (error) { if (hadPrevious) await rename(previous, release); throw error; }
  console.log('Windows entry: ' + path.join(release, entry));
  if (hadPrevious) console.log('Previous release kept outside release/: ' + previous);
} catch (error) {
  console.error('Windows staging directory: ' + stage);
  throw error;
}
