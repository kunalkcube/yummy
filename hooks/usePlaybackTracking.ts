import type { EpisodePosition, PlaybackTarget } from '@/constants/library';
import { episodeKey, getNextEpisode } from '@/constants/library';
import { useLibrary } from '@/contexts/LibraryContext';
import { useTMDB } from '@/hooks/useTMDB';
import { type PlaybackAttempt, type PlaybackEvent, type PlayerProgress, parsePlaybackEvent } from '@/utils/playbackProgress';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef } from 'react';
import { AppState } from 'react-native';

function useNextEpisode(target: PlaybackTarget | null, online: boolean) {
  const { fetchDetails, fetchSeasonDetails } = useTMDB();
  const { getWatchedEpisodeKeys } = useLibrary();
  const next = useRef<EpisodePosition | null>(null);
  const { type, id, season, episode } = target ?? {};
  useEffect(() => {
    next.current = null;
    if (!online || type !== 'tv' || !id || season == null || episode == null) return;
    let active = true;
    void (async () => {
      const details = await fetchDetails(id, type);
      if (!active) return;
      const watched = getWatchedEpisodeKeys(id);
      let candidate = getNextEpisode(season, episode, details?.seasons);
      while (candidate && watched.has(episodeKey(candidate.season, candidate.episode))) {
        candidate = getNextEpisode(candidate.season, candidate.episode, details?.seasons);
      }
      if (!candidate) return;
      const episodes = await fetchSeasonDetails(id, candidate.season);
      const available = episodes.find((item) => item.episode_number === candidate?.episode);
      const today = new Date().toISOString().slice(0, 10);
      if (active && available?.air_date && /^\d{4}-\d{2}-\d{2}$/.test(available.air_date) && available.air_date <= today) {
        next.current = candidate;
      }
    })().catch(() => {});
    return () => { active = false; };
  }, [episode, fetchDetails, fetchSeasonDetails, getWatchedEpisodeKeys, id, online, season, type]);
  return next;
}

const CHECKPOINT_INTERVAL_MS = 5000;
type ActiveAttempt = { token: string; sequence: number; sample?: PlaybackEvent; saved: number; savedAt: number; ended: boolean };

export function usePlaybackTracking(
  target: PlaybackTarget | null, key: string | null, source: string | null, online = true,
) {
  const { getCheckpoint, savePlaybackCheckpoint, completePlayback } = useLibrary();
  const next = useNextEpisode(target, online);
  const active = useRef<ActiveAttempt | null>(null);
  const focused = useRef(false);
  const getResume = useCallback(() => {
    const checkpoint = key ? getCheckpoint(key) : undefined;
    return checkpoint?.source === source ? checkpoint : undefined;
  }, [getCheckpoint, key, source]);

  const save = useCallback(() => {
    const attempt = active.current;
    const sample = attempt?.sample;
    if (!key || !source || !attempt || !sample || attempt.ended || attempt.saved >= sample.sequence) return;
    const started = attempt.saved === 0;
    attempt.saved = sample.sequence;
    attempt.savedAt = Date.now();
    void savePlaybackCheckpoint(key, target, { source, position: sample.position, duration: sample.duration }, started);
  }, [key, savePlaybackCheckpoint, source, target]);

  useFocusEffect(useCallback(() => {
    focused.current = true;
    const listener = AppState.addEventListener('change', (state) => { if (state !== 'active') save(); });
    return () => {
      focused.current = false;
      save();
      listener.remove();
    };
  }, [save]));

  const onPlaybackEvent = useCallback((token: string, event: PlaybackEvent) => {
    if (!focused.current || !key || !source) return;
    let attempt = active.current;
    if (token !== attempt?.token) {
      save();
      attempt = { token, sequence: 0, saved: 0, savedAt: 0, ended: false };
      active.current = attempt;
    }
    if (!attempt || event.sequence <= attempt.sequence) return;
    if (attempt.ended) {
      if (event.type === 'ended') return;
      attempt = { token, sequence: 0, saved: 0, savedAt: 0, ended: false };
      active.current = attempt;
    }
    attempt.sequence = event.sequence;
    if (event.type === 'ended') {
      if (!attempt.sample) return;
      attempt.ended = true;
      void completePlayback(key, target, next.current);
      return;
    }
    attempt.sample = event;
    if (event.flush === true || Date.now() - attempt.savedAt >= CHECKPOINT_INTERVAL_MS) save();
  }, [completePlayback, key, next, save, source, target]);

  const markWatched = useCallback(() => {
    if (key && target) void completePlayback(key, target, next.current);
  }, [completePlayback, key, next, target]);

  return { progress: useMemo((): PlayerProgress => ({ getResume, onPlaybackEvent }), [getResume, onPlaybackEvent]), markWatched };
}

/** Keeps a stable seek target until the player is recreated or explicitly retried. */
export function useWebPlaybackAttempt(progress: PlayerProgress | undefined, retry = 0, enabled = true, revision = '') {
  const id = useId();
  const getResume = progress?.getResume;
  const attempt = useMemo((): PlaybackAttempt | undefined => enabled && getResume
    ? { token: `${id}:${retry}:${revision}`, resume: getResume() } : undefined,
  [enabled, getResume, id, retry, revision]);
  const current = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    current.current = attempt?.token;
    return () => { current.current = undefined; };
  }, [attempt]);
  const receive = useCallback((message: unknown) => {
    if (current.current !== attempt?.token || !attempt || !progress) return;
    const event = parsePlaybackEvent(message, attempt.token);
    if (event) progress.onPlaybackEvent(attempt.token, event);
  }, [attempt, progress]);
  return { attempt, receive };
}
