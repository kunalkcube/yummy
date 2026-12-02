export const parseTmdbKeys = (raw?: string): string[] => {
  if (!raw) return [];
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const part of raw.split(',')) {
    const key = part.trim();
    if (key && !seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  }
  return keys;
};

// Expo statically replaces `process.env.EXPO_PUBLIC_TMDB_API_KEYS` at build time
// from local environment / gitignored `.env`.
export const BUILTIN_TMDB_API_KEYS: readonly string[] = parseTmdbKeys(
  process.env.EXPO_PUBLIC_TMDB_API_KEYS
);

export const hasBuiltInTmdbKeys = BUILTIN_TMDB_API_KEYS.length > 0;

export const getOrderedTmdbKeys = (
  userKey: string,
  builtInKeys: readonly string[] = BUILTIN_TMDB_API_KEYS,
  preferredBuiltInIndex = 0
): string[] => {
  const custom = userKey.trim();
  if (custom) return [custom];
  if (builtInKeys.length <= 1) return [...builtInKeys];
  const start =
    ((preferredBuiltInIndex % builtInKeys.length) + builtInKeys.length) %
    builtInKeys.length;
  return [...builtInKeys.slice(start), ...builtInKeys.slice(0, start)];
};

export const shouldFallbackToNextTmdbKey = (
  status: number | undefined,
  aborted: boolean
): boolean => {
  if (aborted) return false;
  if (status === 400 || status === 404 || status === 422) return false;
  return true;
};

export async function runWithTmdbKeyFallback<T>(
  keys: readonly string[],
  execute: (key: string) => Promise<T>,
  options?: {
    signal?: AbortSignal;
    getStatus?: (error: unknown) => number | undefined;
    isCanceled?: (error: unknown) => boolean;
    onKeySucceeded?: (key: string, index: number) => void;
  }
): Promise<T> {
  if (keys.length === 0) {
    throw new Error('No TMDB API key configured');
  }

  let lastError: unknown;
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    try {
      const result = await execute(key);
      options?.onKeySucceeded?.(key, i);
      return result;
    } catch (error) {
      lastError = error;
      const aborted =
        Boolean(options?.signal?.aborted) || Boolean(options?.isCanceled?.(error));
      const status = options?.getStatus?.(error);
      if (i === keys.length - 1 || !shouldFallbackToNextTmdbKey(status, aborted)) {
        throw error;
      }
    }
  }
  throw lastError;
}
