import type { PlaybackCheckpoint } from '@/constants/library';
import { isPlaybackTime } from '@/utils/playbackLibrary';

export type PlaybackEvent = {
  type: 'progress' | 'ended';
  sequence: number;
  position: number;
  duration: number;
  flush?: boolean;
};

export type PlaybackAttempt = {
  token: string;
  resume?: Pick<PlaybackCheckpoint, 'position' | 'duration'>;
};

export type PlayerProgress = {
  getResume: () => PlaybackCheckpoint | undefined;
  onPlaybackEvent: (token: string, event: PlaybackEvent) => void;
};

export function parsePlaybackEvent(message: unknown, token: string): PlaybackEvent | null {
  if (!message || typeof message !== 'object') return null;
  const event = message as Partial<PlaybackEvent> & { token?: unknown };
  if (event.token !== token || (event.type !== 'progress' && event.type !== 'ended') ||
    !Number.isSafeInteger(event.sequence) || (event.sequence ?? 0) < 1 ||
    !isPlaybackTime(event.position, event.duration) ||
    (event.type === 'ended' && event.duration! - event.position > 1)) return null;
  return event as PlaybackEvent;
}

// A local cache identifier, never the source URL or its session credentials.
export function sourceId(kind: 'catalog' | 'direct', configuration: string): string {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let i = 0; i < configuration.length; i += 1) {
    const code = configuration.charCodeAt(i);
    first = Math.imul(first ^ code, 0x01000193);
    second = Math.imul(second ^ code, 0x85ebca6b);
  }
  return `${kind}:${(first >>> 0).toString(16).padStart(8, '0')}${(second >>> 0).toString(16).padStart(8, '0')}`;
}

export function videoProgressScript(attempt?: PlaybackAttempt): string {
  if (!attempt) return '';
  return `
(function (video, post, attempt) {
  var sequence = 0;
  var lastTime = null;
  var lastSent = 0;
  var advanced = false;
  var awaitingResume = !!attempt.resume;

  var applyResume = function () {
    if (!awaitingResume || !Number.isFinite(video.duration) || !video.seekable.length) return;
    awaitingResume = false;
    var checkpoint = attempt.resume;
    if (Math.abs(video.duration - checkpoint.duration) > 2 ||
        checkpoint.position < video.seekable.start(0) ||
        checkpoint.position >= video.seekable.end(video.seekable.length - 1) ||
        checkpoint.position >= video.duration) return;
    try { video.currentTime = checkpoint.position; } catch (_) {}
  };

  var send = function (type, flush) {
    if (!advanced || video.seeking || !Number.isFinite(video.duration) || video.duration <= 0) return;
    post({ type: type, token: attempt.token, sequence: ++sequence,
      position: Math.min(video.currentTime, video.duration), duration: video.duration, flush: flush });
  };

  ['loadedmetadata', 'durationchange', 'canplay'].forEach(function (event) {
    video.addEventListener(event, applyResume);
  });
  video.addEventListener('emptied', function () {
    lastTime = null;
    advanced = false;
  });
  video.addEventListener('timeupdate', function () {
    if (video.paused || video.seeking || video.ended) return;
    if (awaitingResume) {
      applyResume();
      if (awaitingResume || video.seeking) return;
    }
    var current = video.currentTime;
    var movement = lastTime === null ? 0 : current - lastTime;
    lastTime = current;
    if (movement <= 0 || movement > 3) return;
    advanced = true;
    var now = Date.now();
    if (now - lastSent >= 1000) {
      lastSent = now;
      send('progress', false);
    }
  });
  video.addEventListener('seeking', function () { lastTime = null; });
  var checkpoint = function () { if (!video.ended) send('progress', true); };
  video.addEventListener('pause', checkpoint);
  video.addEventListener('seeked', checkpoint);
  window.addEventListener('pagehide', checkpoint);
  document.addEventListener('visibilitychange', function () { if (document.hidden) checkpoint(); });
  video.addEventListener('ended', function () {
    send('ended', true);
    advanced = false;
    lastTime = null;
  });
})(video, post, ${JSON.stringify(attempt).replace(/</g, '\\u003c')});
`;
}
