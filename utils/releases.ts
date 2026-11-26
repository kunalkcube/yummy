const REPO = 'kunalkcube/yummy';
export const RELEASES_URL = `https://github.com/${REPO}/releases`;
export const LATEST_RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`;

const VERSION = /^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/;
const SHA256 = /^sha256:([a-f0-9]{64})$/;
const MAX_APK_BYTES = 200 * 1024 * 1024;

export type AndroidUpdateAsset = { abi: string; size: number; digest: string };
export type Release = {
  version: string;
  notes: string;
  url: string;
  apk: AndroidUpdateAsset | null;
};

type GitHubAsset = { name?: unknown; size?: unknown; digest?: unknown; browser_download_url?: unknown };

export function isNewerVersion(version: string, current: string) {
  if (!VERSION.test(version) || !VERSION.test(current)) return false;
  const next = version.split('.').map(Number);
  const installed = current.split('.').map(Number);
  const changed = next.findIndex((value, index) => value !== installed[index]);
  return changed !== -1 && next[changed] > installed[changed];
}

export function parseLatestRelease(input: unknown, current: string, abis: readonly string[]): Release | null {
  if (typeof input !== 'object' || input === null) return null;
  const data = input as { tag_name?: unknown; draft?: unknown; prerelease?: unknown; body?: unknown; assets?: unknown };
  const tag = data.tag_name;
  if (data.draft !== false || data.prerelease !== false || typeof tag !== 'string' || !tag.startsWith('v')) {
    return null;
  }
  const version = tag.slice(1);
  if (!isNewerVersion(version, current)) return null;
  const assets = Array.isArray(data.assets) ? data.assets as (GitHubAsset | null)[] : [];
  let apk: AndroidUpdateAsset | null = null;
  if (abis.length) {
    for (const abi of [...abis, 'universal']) {
      const name = `yummy-${tag}-${abi}-release.apk`;
      const asset = assets.find((entry) => entry?.name === name &&
        entry.browser_download_url === `${RELEASES_URL}/download/${tag}/${name}`);
      const digest = typeof asset?.digest === 'string' ? SHA256.exec(asset.digest)?.[1] : undefined;
      const size = asset?.size;
      if (digest && typeof size === 'number' && Number.isInteger(size) && size > 0 && size <= MAX_APK_BYTES) {
        apk = { abi, size, digest };
        break;
      }
    }
    // A desktop-only or incomplete release should not look like an Android update.
    if (!apk) return null;
  }
  return {
    version,
    notes: typeof data.body === 'string' ? data.body.trim().slice(0, 6000) : '',
    url: `${RELEASES_URL}/tag/${tag}`,
    apk,
  };
}
