import {
  CONTINUE_WATCHING_LIMIT, WATCH_HISTORY_LIMIT, episodeKey, isContinueWatchingItem,
  isWatchHistoryItem, isWatchedEpisodesStore, libraryItemKey,
  type ContinueWatchingEntry, type EpisodePosition, type PlaybackCheckpoint, type PlaybackTarget,
  type WatchedEpisodesStore, type WatchHistoryItem,
} from '@/constants/library';

export const PLAYBACK_SNAPSHOT_KEY = '@library_playback_v1';
export const LEGACY_PLAYBACK_KEYS = [
  '@library_continue_watching', '@library_watch_history', '@library_watched_episodes', '@library_watched_movies',
] as const;

const CHECKPOINT_LIMIT = 200;
const SOURCE_ID = /^(?:vidy|(?:catalog|direct):[a-f0-9]{16}|download:[A-Za-z0-9_-]{1,120}:[0-9]+)$/;

type PlaybackLibrary = {
  version: 1;
  continueWatching: ContinueWatchingEntry[];
  watchHistory: WatchHistoryItem[];
  watchedEpisodes: WatchedEpisodesStore;
  watchedMovies: number[];
  checkpoints: Record<string, PlaybackCheckpoint>;
};

export const isPlaybackTime = (position: unknown, duration: unknown): position is number =>
  typeof position === 'number' && typeof duration === 'number' && Number.isFinite(position) &&
  Number.isFinite(duration) && position >= 0 && duration > 0 && position <= duration;

export function playbackKey(target: PlaybackTarget): string | null {
  if (!Number.isSafeInteger(target.id) || target.id <= 0) return null;
  if (target.type === 'movie') return libraryItemKey(target.id, target.type);
  if (target.type !== 'tv' || target.season == null || target.episode == null ||
    !Number.isSafeInteger(target.season) || !Number.isSafeInteger(target.episode) ||
    target.season < 0 || target.episode < 1) return null;
  return `${libraryItemKey(target.id, target.type)}:${episodeKey(target.season, target.episode)}`;
}

function isCheckpoint(value: unknown): value is PlaybackCheckpoint {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<PlaybackCheckpoint>;
  return isPlaybackTime(item.position, item.duration) && typeof item.source === 'string' && SOURCE_ID.test(item.source);
}

function parse(raw?: string | null): unknown {
  try { return raw ? JSON.parse(raw) : undefined; } catch { return undefined; }
}

function entries<T>(value: unknown, guard: (item: unknown) => item is T): T[] {
  return Array.isArray(value) ? value.filter(guard) : [];
}

function isMovieId(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function readPlaybackLibrary(snapshot?: string | null, legacy: (string | null | undefined)[] = []): PlaybackLibrary {
  const decoded = parse(snapshot) as Partial<PlaybackLibrary> | undefined;
  const saved = decoded?.version === 1 ? decoded : undefined;
  const watched = saved?.watchedEpisodes ?? parse(legacy[2]);
  const checkpoints = saved?.checkpoints && typeof saved.checkpoints === 'object'
    ? Object.fromEntries(Object.entries(saved.checkpoints).filter(([, value]) => isCheckpoint(value))) : {};
  return {
    version: 1,
    continueWatching: entries(saved?.continueWatching ?? parse(legacy[0]), isContinueWatchingItem),
    watchHistory: entries(saved?.watchHistory ?? parse(legacy[1]), isWatchHistoryItem),
    watchedEpisodes: isWatchedEpisodesStore(watched) ? watched : {},
    watchedMovies: entries(saved?.watchedMovies ?? parse(legacy[3]), isMovieId),
    checkpoints,
  };
}

const sameTitle = (a: PlaybackTarget, b: PlaybackTarget) => a.id === b.id && a.type === b.type;

function atFront<T extends PlaybackTarget>(items: T[], item: T, limit: number): T[] {
  return [item, ...items.filter((old) => !sameTitle(old, item))].slice(0, limit);
}

function preserveArtwork(library: PlaybackLibrary, target: PlaybackTarget): PlaybackTarget {
  if (target.posterPath && target.backdropPath) return target;
  const previous = library.continueWatching.find((item) => sameTitle(item, target)) ??
    library.watchHistory.find((item) => sameTitle(item, target));
  return previous ? {
    ...target, posterPath: target.posterPath ?? previous.posterPath,
    backdropPath: target.backdropPath ?? previous.backdropPath,
  } : target;
}

export function saveCheckpoint(
  library: PlaybackLibrary,
  key: string,
  target: PlaybackTarget | null,
  checkpoint: PlaybackCheckpoint,
  started: boolean,
  now: number,
): PlaybackLibrary {
  if (!isCheckpoint(checkpoint)) return library;
  const checkpoints = { ...library.checkpoints };
  delete checkpoints[key];
  checkpoints[key] = checkpoint;
  const keys = Object.keys(checkpoints);
  if (keys.length > CHECKPOINT_LIMIT) delete checkpoints[keys[0]];
  if (!target) return { ...library, checkpoints };
  target = preserveArtwork(library, target);
  return {
    ...library, checkpoints,
    continueWatching: atFront(library.continueWatching, { ...target, kind: 'resume', updatedAt: now }, CONTINUE_WATCHING_LIMIT),
    watchHistory: started
      ? atFront(library.watchHistory, { ...target, watchedAt: now }, WATCH_HISTORY_LIMIT)
      : library.watchHistory,
  };
}

export function finishPlayback(
  library: PlaybackLibrary, key: string, target: PlaybackTarget | null, next: EpisodePosition | null, now: number,
): PlaybackLibrary {
  const checkpoints = { ...library.checkpoints };
  delete checkpoints[key];
  if (!target) return { ...library, checkpoints };
  target = preserveArtwork(library, target);
  let { watchedEpisodes, watchedMovies, continueWatching } = library;
  const existing = continueWatching.find((entry) => sameTitle(entry, target));
  if (target.type === 'movie') {
    if (!watchedMovies.includes(target.id)) watchedMovies = [target.id, ...watchedMovies];
    continueWatching = continueWatching.filter((entry) => !sameTitle(entry, target));
  } else if (target.season != null && target.episode != null) {
    const watched = new Set(watchedEpisodes[String(target.id)]);
    watched.add(episodeKey(target.season, target.episode));
    watchedEpisodes = { ...watchedEpisodes, [target.id]: [...watched] };
    if (!existing || playbackKey(existing) === key) {
      continueWatching = continueWatching.filter((entry) => !sameTitle(entry, target));
      if (next && !watched.has(episodeKey(next.season, next.episode))) {
        const nextTarget = { ...target, ...next };
        const nextKey = playbackKey(nextTarget);
        const kind = nextKey && checkpoints[nextKey] ? 'resume' : 'next';
        continueWatching = atFront(continueWatching, { ...nextTarget, kind, updatedAt: now }, CONTINUE_WATCHING_LIMIT);
      }
    }
  }
  return { ...library, checkpoints, watchedEpisodes, watchedMovies, continueWatching,
    watchHistory: atFront(library.watchHistory, { ...target, watchedAt: now }, WATCH_HISTORY_LIMIT) };
}

export function toggleWatched(
  library: PlaybackLibrary, target: PlaybackTarget, next: EpisodePosition | null, now: number,
): PlaybackLibrary {
  const key = playbackKey(target);
  if (!key) return library;
  if (target.type === 'movie' && library.watchedMovies.includes(target.id)) {
    return { ...library, watchedMovies: library.watchedMovies.filter((id) => id !== target.id) };
  }
  if (target.type === 'tv' && target.season != null && target.episode != null) {
    const id = String(target.id);
    const episode = episodeKey(target.season, target.episode);
    const watched = library.watchedEpisodes[id];
    if (watched?.includes(episode)) {
      const remaining = watched.filter((value) => value !== episode);
      const watchedEpisodes = { ...library.watchedEpisodes };
      if (remaining.length) watchedEpisodes[id] = remaining;
      else delete watchedEpisodes[id];
      return { ...library, watchedEpisodes };
    }
  }
  return finishPlayback(library, key, target, next, now);
}
