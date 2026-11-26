import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const { version } = require('../package.json');
const { expo } = require('../app.json');
const publicKey = process.env.YUMMY_UPDATER_PUBLIC_KEY?.trim();
const arch = { x64: 'x86_64', arm64: 'aarch64', ia32: 'i686' }[process.arch];
const notesPath = process.argv[2];
const notes = notesPath ? readFileSync(notesPath, 'utf8').trim() : undefined;
const installerArch = { x64: 'x64', arm64: 'arm64', ia32: 'x86' }[process.arch];
const releases = 'https://github.com/kunalkcube/yummy/releases';

if (process.platform !== 'win32' || !arch) throw new Error('Run this on the Windows build machine.');
if (!publicKey || !process.env.TAURI_SIGNING_PRIVATE_KEY) {
  throw new Error('Set YUMMY_UPDATER_PUBLIC_KEY and TAURI_SIGNING_PRIVATE_KEY before building.');
}
if (!/^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/.test(version) || expo.version !== version) {
  throw new Error('package.json and app.json must use the same stable version.');
}

const config = {
  bundle: { createUpdaterArtifacts: true },
  plugins: {
    updater: {
      pubkey: publicKey,
      endpoints: [`${releases}/latest/download/latest.json`],
      requireSignedVersion: true,
    },
  },
};
const cli = join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
const result = spawnSync(process.execPath, [cli, 'build', '--bundles', 'nsis', '--config', JSON.stringify(config)],
  { cwd: root, stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);

const bundle = join(root, 'src-tauri', 'target', 'release', 'bundle', 'nsis');
const suffix = `_${version}_${installerArch}-setup.exe`;
const installers = readdirSync(bundle).filter((name) => name.endsWith(suffix));
if (installers.length !== 1) throw new Error(`Expected one ${suffix} installer in ${bundle}.`);
const [installer] = installers;
const signature = readFileSync(join(bundle, `${installer}.sig`), 'utf8').trim();
const [, signaturePacket, trustedComment] = Buffer.from(signature, 'base64').toString('utf8').split(/\r?\n/);
const [, publicKeyPacket] = Buffer.from(publicKey, 'base64').toString('utf8').split(/\r?\n/);
const signed = Buffer.from(signaturePacket ?? '', 'base64');
const key = Buffer.from(publicKeyPacket ?? '', 'base64');
// Minisign packets put the signing key ID in the eight bytes after the algorithm.
if (signed.length !== 74 || key.length !== 42 || !signed.subarray(2, 10).equals(key.subarray(2, 10))) {
  throw new Error('The installer signature does not match Yummy’s embedded update key.');
}
if (!trustedComment?.split('\t').includes(`version:${version}`)) {
  throw new Error('The installer signature does not match the release version.');
}
const manifest = {
  version,
  notes,
  platforms: {
    [`windows-${arch}`]: { signature, url: `${releases}/download/v${version}/${encodeURIComponent(installer)}` },
  },
};
writeFileSync(join(bundle, 'latest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Attach ${installer}, ${installer}.sig, and latest.json to the draft v${version} release.`);
