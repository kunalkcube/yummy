import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  WATCHLIST_LIMIT, episodeKey, isWatchlistItem,
  type ContinueWatchingItem, type EpisodePosition, type LibraryMediaType,
  type PlaybackCheckpoint, type PlaybackTarget, type WatchHistoryItem, type WatchlistItem,
} from '@/constants/library';
import {
  LEGACY_PLAYBACK_KEYS, PLAYBACK_SNAPSHOT_KEY, finishPlayback, playbackKey,
  readPlaybackLibrary, saveCheckpoint, toggleWatched,
} from '@/utils/playbackLibrary';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

type EpisodeInput = PlaybackTarget & { season: number; episode: number; next?: EpisodePosition | null };
type LibraryContextType = {
  playbackLoaded: boolean;
  watchlist: WatchlistItem[];
  continueWatching: ContinueWatchingItem[];
  watchHistory: WatchHistoryItem[];
  isInWatchlist: (id: number, type: LibraryMediaType) => boolean;
  getContinueItem: (id: number, type: LibraryMediaType) => ContinueWatchingItem | undefined;
  getCheckpoint: (key: string) => PlaybackCheckpoint | undefined;
  isEpisodeWatched: (tvId: number, season: number, episode: number) => boolean;
  getWatchedEpisodeKeys: (tvId: number) => ReadonlySet<string>;
  isMovieWatched: (id: number) => boolean;
  toggleWatchlist: (input: PlaybackTarget) => Promise<void>;
  savePlaybackCheckpoint: (key: string, target: PlaybackTarget | null, checkpoint: PlaybackCheckpoint, started: boolean) => Promise<void>;
  completePlayback: (key: string, target: PlaybackTarget | null, next: EpisodePosition | null) => Promise<void>;
  removeContinueWatching: (id: number, type: LibraryMediaType) => Promise<void>;
  toggleEpisodeWatched: (input: EpisodeInput) => Promise<void>;
  toggleMovieWatched: (input: PlaybackTarget) => Promise<void>;
  removeFromHistory: (id: number, type: LibraryMediaType) => Promise<void>;
  clearWatchHistory: () => Promise<void>;
};

const LibraryContext = createContext<LibraryContextType | undefined>(undefined);
const WATCHLIST_KEY = '@library_watchlist';
type PlaybackLibrary = ReturnType<typeof readPlaybackLibrary>;

export const LibraryProvider = ({ children }: { children: ReactNode }) => {
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>([]);
  const [playback, setPlayback] = useState(readPlaybackLibrary);
  const [playbackLoaded, setPlaybackLoaded] = useState(false);
  const playbackRef = useRef<PlaybackLibrary | null>(null);
  const pendingWrite = useRef(Promise.resolve());

  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(WATCHLIST_KEY).then((raw) => {
      const saved: unknown = raw ? JSON.parse(raw) : [];
      if (active && Array.isArray(saved)) setWatchlist(saved.filter(isWatchlistItem));
    }).catch(() => {});
    void AsyncStorage.multiGet([PLAYBACK_SNAPSHOT_KEY, ...LEGACY_PLAYBACK_KEYS]).then((items) => {
      if (!active) return;
      const values = new Map(items);
      const saved = readPlaybackLibrary(values.get(PLAYBACK_SNAPSHOT_KEY), LEGACY_PLAYBACK_KEYS.map((key) => values.get(key)));
      playbackRef.current = saved;
      setPlayback(saved);
    }).catch(() => {
      // A failed read must never replace the saved library with an empty snapshot.
    }).finally(() => {
      if (active) setPlaybackLoaded(true);
    });
    return () => { active = false; };
  }, []);

  const changePlayback = useCallback((update: (previous: PlaybackLibrary) => PlaybackLibrary) => {
    const previous = playbackRef.current;
    if (!previous) return Promise.resolve();
    const next = update(previous);
    if (next === previous) return Promise.resolve();
    playbackRef.current = next;
    setPlayback(next);
    pendingWrite.current = pendingWrite.current.then(() =>
      AsyncStorage.setItem(PLAYBACK_SNAPSHOT_KEY, JSON.stringify(next))
    ).catch(() => {});
    return pendingWrite.current;
  }, []);

  const continueWatching = useMemo(() => playback.continueWatching.map((item): ContinueWatchingItem => {
    const key = playbackKey(item);
    return key && item.kind === 'resume' ? { ...item, checkpoint: playback.checkpoints[key] } : item;
  }), [playback.continueWatching, playback.checkpoints]);

  const isInWatchlist = useCallback((id: number, type: LibraryMediaType) =>
    watchlist.some((item) => item.id === id && item.type === type), [watchlist]);
  const getContinueItem = useCallback((id: number, type: LibraryMediaType) =>
    continueWatching.find((item) => item.id === id && item.type === type), [continueWatching]);
  const getCheckpoint = useCallback((key: string) => playbackRef.current?.checkpoints[key], []);
  const isEpisodeWatched = useCallback((tvId: number, season: number, episode: number) =>
    (playback.watchedEpisodes[String(tvId)] ?? []).includes(episodeKey(season, episode)), [playback.watchedEpisodes]);
  const getWatchedEpisodeKeys = useCallback((tvId: number) =>
    new Set(playback.watchedEpisodes[String(tvId)] ?? []), [playback.watchedEpisodes]);
  const isMovieWatched = useCallback((id: number) => playback.watchedMovies.includes(id), [playback.watchedMovies]);

  const toggleWatchlist = useCallback(async (input: PlaybackTarget) => {
    setWatchlist((prev) => {
      const exists = prev.some((item) => item.id === input.id && item.type === input.type);
      const next = exists
        ? prev.filter((item) => !(item.id === input.id && item.type === input.type))
        : [{ ...input, addedAt: Date.now() }, ...prev].slice(0, WATCHLIST_LIMIT);
      void AsyncStorage.setItem(WATCHLIST_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  const savePlaybackCheckpoint = useCallback((key: string, target: PlaybackTarget | null,
    checkpoint: PlaybackCheckpoint, started: boolean) => changePlayback((state) =>
    saveCheckpoint(state, key, target, checkpoint, started, Date.now())), [changePlayback]);
  const completePlayback = useCallback((key: string, target: PlaybackTarget | null, next: EpisodePosition | null) =>
    changePlayback((state) => finishPlayback(state, key, target, next, Date.now())), [changePlayback]);
  const removeContinueWatching = useCallback((id: number, type: LibraryMediaType) => changePlayback((state) => ({
    ...state, continueWatching: state.continueWatching.filter((item) => item.id !== id || item.type !== type),
  })), [changePlayback]);
  const toggleEpisodeWatched = useCallback(({ next, ...target }: EpisodeInput) =>
    changePlayback((state) => toggleWatched(state, target, next ?? null, Date.now())), [changePlayback]);
  const toggleMovieWatched = useCallback((target: PlaybackTarget) =>
    changePlayback((state) => toggleWatched(state, target, null, Date.now())), [changePlayback]);
  const removeFromHistory = useCallback((id: number, type: LibraryMediaType) => changePlayback((state) => ({
    ...state, watchHistory: state.watchHistory.filter((item) => item.id !== id || item.type !== type),
  })), [changePlayback]);
  const clearWatchHistory = useCallback(() => changePlayback((state) => ({ ...state, watchHistory: [] })), [changePlayback]);

  const value = useMemo(() => ({
    playbackLoaded, watchlist, continueWatching, watchHistory: playback.watchHistory,
    isInWatchlist, getContinueItem, getCheckpoint, isEpisodeWatched, getWatchedEpisodeKeys,
    isMovieWatched, toggleWatchlist, savePlaybackCheckpoint, completePlayback, removeContinueWatching,
    toggleEpisodeWatched, toggleMovieWatched, removeFromHistory, clearWatchHistory,
  }), [
    playbackLoaded, watchlist, continueWatching, playback.watchHistory,
    isInWatchlist, getContinueItem, getCheckpoint, isEpisodeWatched, getWatchedEpisodeKeys,
    isMovieWatched, toggleWatchlist, savePlaybackCheckpoint, completePlayback, removeContinueWatching,
    toggleEpisodeWatched, toggleMovieWatched, removeFromHistory, clearWatchHistory,
  ]);

  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>;
};

export const useLibrary = () => {
  const context = useContext(LibraryContext);
  if (!context) throw new Error('useLibrary must be used within LibraryProvider');
  return context;
};
