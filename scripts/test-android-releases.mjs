import assert from 'node:assert/strict';
import test from 'node:test';
import { parseLatestRelease, RELEASES_URL } from '../utils/releases.ts';

const digest = 'a'.repeat(64);
const tag = 'v2.10.0';
const asset = (abi) => ({
  name: `yummy-${tag}-${abi}-release.apk`,
  size: 1024,
  digest: `sha256:${digest}`,
  browser_download_url: `${RELEASES_URL}/download/${tag}/yummy-${tag}-${abi}-release.apk`,
});
const release = (...assets) => ({ tag_name: tag, draft: false, prerelease: false, assets });

test('picks the first supported ABI ahead of universal and compares versions numerically', () => {
  const result = parseLatestRelease(release(asset('universal'), asset('arm64-v8a'), asset('armeabi-v7a')),
    '2.9.1', ['arm64-v8a', 'armeabi-v7a']);
  assert.deepEqual(result?.apk, { abi: 'arm64-v8a', size: 1024, digest });
  assert.equal(result?.url, `${RELEASES_URL}/tag/${tag}`);
});

test('falls back to universal without picking an incompatible split', () => {
  assert.equal(parseLatestRelease(release(asset('arm64-v8a'), asset('universal')), '2.3.0', ['x86_64'])?.apk.abi,
    'universal');
  assert.equal(parseLatestRelease(release(asset('arm64-v8a')), '2.3.0', ['x86_64']), null);
});

test('rejects drafts, prereleases, malformed tags, and downgrades', () => {
  const data = release(asset('arm64-v8a'));
  for (const invalid of [{ ...data, draft: true }, { ...data, prerelease: true }, { ...data, tag_name: 'v2.11.test' }]) {
    assert.equal(parseLatestRelease(invalid, '2.9.0', ['arm64-v8a']), null);
  }
  for (const installed of ['2.10.0', '3.0.0']) {
    assert.equal(parseLatestRelease(data, installed, ['arm64-v8a']), null);
  }
});

test('rejects APK assets with invalid digests, unexpected URLs, or invalid sizes', () => {
  const apk = asset('arm64-v8a');
  for (const invalid of [{ ...apk, digest: null }, { ...apk, size: 0 }, { ...apk, size: 250 * 1024 * 1024 },
    { ...apk, browser_download_url: `https://example.com/${apk.name}` }]) {
    assert.equal(parseLatestRelease(release(invalid), '2.9.0', ['arm64-v8a']), null);
  }
});
