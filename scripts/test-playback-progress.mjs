import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

registerHooks({ resolve(specifier, context, next) {
  if (specifier.startsWith('@/')) {
    return next(new URL(`../${specifier.slice(2)}.ts`, import.meta.url).href, context);
  }
  return next(specifier, context);
} });

const { readPlaybackLibrary, saveCheckpoint, finishPlayback, toggleWatched, playbackKey } = await import('../utils/playbackLibrary.ts');
const { parsePlaybackEvent, videoProgressScript, sourceId } = await import('../utils/playbackProgress.ts');
const { getNextEpisode, continueWatchingCaption } = await import('../constants/library.ts');

const episode = { id: 1, type: 'tv', title: 'Test show', posterPath: null, backdropPath: '/poster', season: 1, episode: 1 };
const movie = { id: 2, type: 'movie', title: 'Test movie', posterPath: null, backdropPath: null };
const checkpoint = { position: 15, duration: 36, source: 'vidy' };

test('migrates old rows and manual marks without adding a playback position', () => {
  const legacy = readPlaybackLibrary(null, [JSON.stringify([{ ...episode, updatedAt: 1 }]),
    JSON.stringify([{ ...movie, watchedAt: 1 }]), '{"3":["1:2"]}', '[2]']);
  assert.equal(continueWatchingCaption(legacy.continueWatching[0]), 'Play · S1 E1');
  assert.deepEqual(legacy.watchedEpisodes, { 3: ['1:2'] });
  assert.deepEqual(legacy.watchedMovies, [2]);
  assert.equal(legacy.watchHistory[0].title, movie.title);
  assert.deepEqual(legacy.checkpoints, {});
  const changed = saveCheckpoint(legacy, playbackKey(episode), { ...episode, backdropPath: null }, checkpoint, true, 5);
  assert.deepEqual(readPlaybackLibrary(JSON.stringify(changed)), changed);
  assert.equal(changed.continueWatching[0].backdropPath, '/poster');
  assert.equal(changed.watchHistory.length, 2);
  assert.deepEqual(changed.watchedEpisodes, legacy.watchedEpisodes);
});

test('records real progress separately from completion and advances to a known episode', () => {
  const key = playbackKey(episode);
  const state = saveCheckpoint(readPlaybackLibrary(), key, episode, checkpoint, true, 20);
  assert.deepEqual(state.checkpoints[key], checkpoint);
  assert.deepEqual(state.watchedEpisodes, {});
  const skippedBack = saveCheckpoint(state, key, episode, { ...checkpoint, position: 10 }, false, 21);
  assert.equal(skippedBack.checkpoints[key].position, 10);
  assert.equal(skippedBack.watchHistory[0].watchedAt, 20);
  const finished = finishPlayback(skippedBack, key, episode, { season: 2, episode: 1 }, 30);
  assert.deepEqual(finished.watchedEpisodes, { 1: ['1:1'] });
  assert.equal(finished.checkpoints[key], undefined);
  assert.equal(continueWatchingCaption(finished.continueWatching[0]), 'Up next · S2 E1');
  assert.equal(finishPlayback(state, key, episode, null, 31).continueWatching.length, 0);
  assert.equal(getNextEpisode(1, 1), null);
});

test('preserves a different partial episode when an episode is marked watched manually', () => {
  const partial = { ...episode, episode: 2 };
  const state = saveCheckpoint(readPlaybackLibrary(), playbackKey(partial), partial, checkpoint, true, 20);
  const marked = toggleWatched(state, episode, null, 30);
  assert.equal(marked.continueWatching[0].episode, 2);
  assert.deepEqual(marked.checkpoints[playbackKey(partial)], checkpoint);
  assert.deepEqual(toggleWatched(marked, episode, null, 31).watchedEpisodes, {});
});

test('keeps movie and unidentified download progress scoped to each item', () => {
  const download = { ...checkpoint, source: 'download:local-1:123' };
  const state = saveCheckpoint(readPlaybackLibrary(), download.source, null, download, true, 10);
  assert.deepEqual(state.checkpoints[download.source], download);
  assert.equal(state.watchHistory.length, 0);
  const playingMovie = saveCheckpoint(state, playbackKey(movie), movie, checkpoint, true, 20);
  assert.equal(playingMovie.watchedMovies.length, 0);
  const completed = finishPlayback(playingMovie, playbackKey(movie), movie, null, 30);
  assert.deepEqual(completed.watchedMovies, [2]);
  assert.equal(completed.continueWatching.length, 0);
});

function player(duration, resume) {
  const callbacks = new Map();
  const messages = [];
  const addEventListener = (name, callback) => callbacks.set(name, callback);
  const video = { duration, currentTime: 0, paused: false, seeking: false, ended: false,
    seekable: { length: 1, start: () => 0, end: () => duration }, addEventListener };
  runInNewContext(videoProgressScript({ token: 'current', resume }), {
    video, post: (message) => messages.push(message),
    window: { addEventListener }, document: { addEventListener },
  });
  return { video, messages, fire: (name) => callbacks.get(name)?.() };
}

test('media bridge waits for movement, seeks compatible media, and rejects wrong attempts', () => {
  const first = player(36, checkpoint);
  first.fire('loadedmetadata');
  assert.equal(first.video.currentTime, 15);
  first.fire('timeupdate');
  assert.equal(first.messages.length, 0);
  first.video.currentTime = 15.4;
  first.fire('timeupdate');
  const progress = first.messages[0];
  assert.equal(parsePlaybackEvent(progress, 'current')?.position, 15.4);
  assert.equal(parsePlaybackEvent(progress, 'retired'), null);
  assert.equal(parsePlaybackEvent({ ...progress, type: 'ended' }, 'current'), null);
  first.video.currentTime = 36;
  first.video.ended = true;
  first.fire('ended');
  assert.equal(parsePlaybackEvent(first.messages[1], 'current')?.type, 'ended');
  first.video.ended = false;
  first.fire('pause');
  assert.equal(first.messages.length, 2);
  const different = player(30, checkpoint);
  different.fire('loadedmetadata');
  assert.equal(different.video.currentTime, 0);
  const source = sourceId('direct', 'https://example.org/a.mp4?token=abc');
  assert.match(source, /^direct:[a-f0-9]{16}$/);
  assert.notEqual(source, sourceId('direct', 'https://example.org/b.mp4?token=abc'));
});
