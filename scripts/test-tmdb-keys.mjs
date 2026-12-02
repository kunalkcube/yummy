import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_STREAM_PROVIDER_ID, getStreamProvider } from '../constants/streamProviders.ts';
import {
  getOrderedTmdbKeys,
  parseTmdbKeys,
  runWithTmdbKeyFallback,
} from '../utils/tmdbKeys.ts';

test('parseTmdbKeys splits, trims, and deduplicates comma-separated keys', () => {
  assert.deepEqual(parseTmdbKeys(' key1 , key2,key1 , '), ['key1', 'key2']);
  assert.deepEqual(parseTmdbKeys(''), []);
  assert.deepEqual(parseTmdbKeys(undefined), []);
});

test('getOrderedTmdbKeys prefers user key over built-in keys and rotates built-in order', () => {
  assert.deepEqual(getOrderedTmdbKeys(' user-key ', ['built1', 'built2'], 1), ['user-key']);
  assert.deepEqual(getOrderedTmdbKeys('', ['built1', 'built2'], 0), ['built1', 'built2']);
  assert.deepEqual(getOrderedTmdbKeys('', ['built1', 'built2'], 1), ['built2', 'built1']);
  assert.deepEqual(getOrderedTmdbKeys('', [], 0), []);
});

test('runWithTmdbKeyFallback falls back to second key when first fails', async () => {
  const tried = [];
  let succeededKey = '';
  const result = await runWithTmdbKeyFallback(
    ['key1', 'key2'],
    async (key) => {
      tried.push(key);
      if (key === 'key1') {
        const error = new Error('Unauthorized');
        error.status = 401;
        throw error;
      }
      return 'ok';
    },
    {
      getStatus: (error) => error?.status,
      onKeySucceeded: (key) => {
        succeededKey = key;
      },
    }
  );
  assert.equal(result, 'ok');
  assert.deepEqual(tried, ['key1', 'key2']);
  assert.equal(succeededKey, 'key2');
});

test('runWithTmdbKeyFallback does not retry on 404 or abort', async () => {
  const tried404 = [];
  await assert.rejects(
    () =>
      runWithTmdbKeyFallback(
        ['key1', 'key2'],
        async (key) => {
          tried404.push(key);
          const error = new Error('Not found');
          error.status = 404;
          throw error;
        },
        { getStatus: (error) => error?.status }
      ),
    /Not found/
  );
  assert.deepEqual(tried404, ['key1']);

  const controller = new AbortController();
  const triedAborted = [];
  await assert.rejects(
    () =>
      runWithTmdbKeyFallback(
        ['key1', 'key2'],
        async (key) => {
          triedAborted.push(key);
          controller.abort();
          throw new Error('Canceled');
        },
        { signal: controller.signal }
      ),
    /Canceled/
  );
  assert.deepEqual(triedAborted, ['key1']);
});

test('default stream provider is vidy', () => {
  assert.equal(DEFAULT_STREAM_PROVIDER_ID, 'vidy');
  assert.equal(getStreamProvider(DEFAULT_STREAM_PROVIDER_ID)?.name, 'Vidy');
});
