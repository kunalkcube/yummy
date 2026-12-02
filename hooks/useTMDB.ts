import { useSettings } from '@/contexts/SettingsContext';
import { CatalogMatchCriteria, parseMatchYear } from '@/utils/catalogMatch';
import { desktopAdapter } from '@/utils/desktopNetwork';
import {
  BUILTIN_TMDB_API_KEYS,
  getOrderedTmdbKeys,
  runWithTmdbKeyFallback,
} from '@/utils/tmdbKeys';
import { isTauri } from '@tauri-apps/api/core';
import axios, { isAxiosError, isCancel } from 'axios';
import { useCallback } from 'react';

const api = axios.create();
const desktop = desktopAdapter('tmdb_request');

const TMDB_BASE_URL = 'https://api.themoviedb.org/3';
let preferredBuiltInKeyIndex = 0;

export interface Movie {
  id: number;
  title?: string;
  name?: string;
  poster_path: string | null;
  backdrop_path: string | null;
  overview: string;
  vote_average: number;
  release_date?: string;
  first_air_date?: string;
  media_type?: 'movie' | 'tv';
  number_of_seasons?: number;
  seasons?: Season[];
}

export interface Season {
  id: number;
  name: string;
  season_number: number;
  episode_count: number;
  overview: string;
  poster_path: string | null;
  air_date: string;
}

export interface Episode {
  id: number;
  name: string;
  episode_number: number;
  season_number: number;
  overview: string;
  still_path: string | null;
  air_date: string;
  runtime: number;
}

export interface CastMember {
  id: number;
  name: string;
  character: string;
  profile_path: string | null;
}

export interface PersonDetails {
  id: number;
  name: string;
  biography: string;
  birthday: string;
  place_of_birth: string;
  profile_path: string | null;
  known_for_department: string;
  also_known_as: string[];
  gender: number;
  popularity?: number;
}

export interface PersonCredit {
  id: number;
  title?: string;
  name?: string;
  poster_path: string | null;
  character?: string;
  job?: string;
  media_type: 'movie' | 'tv';
}

const isBearerToken = (key: string): boolean =>
  key.startsWith('eyJ') || key.length > 100;

const getAxiosConfig = (tmdbApiKey: string, params?: Record<string, unknown>) => {
  if (isBearerToken(tmdbApiKey)) {
    return {
      adapter: isTauri() ? desktop : undefined,
      timeout: 15_000,
      headers: {
        accept: 'application/json',
        Authorization: `Bearer ${tmdbApiKey}`,
      },
      params,
    };
  }

  return {
    adapter: isTauri() ? desktop : undefined,
    timeout: 15_000,
    params: { ...params, api_key: tmdbApiKey },
  };
};

const requestTmdb = <T = any>(
  userKey: string,
  url: string,
  params?: Record<string, unknown>,
  signal?: AbortSignal
) => {
  const custom = userKey.trim();
  const keys = getOrderedTmdbKeys(custom, BUILTIN_TMDB_API_KEYS, preferredBuiltInKeyIndex);
  return runWithTmdbKeyFallback(
    keys,
    (key) => api.get<T>(url, { ...getAxiosConfig(key, params), signal }),
    {
      signal,
      getStatus: (error) => (isAxiosError(error) ? error.response?.status : undefined),
      isCanceled: (error) => isCancel(error),
      onKeySucceeded: (key) => {
        if (!custom) {
          const idx = BUILTIN_TMDB_API_KEYS.indexOf(key);
          if (idx >= 0) preferredBuiltInKeyIndex = idx;
        }
      },
    }
  );
};

export function testTMDBConnection(key: string, signal: AbortSignal) {
  return requestTmdb(key, `${TMDB_BASE_URL}/trending/all/week`, undefined, signal);
}

export const useTMDB = () => {
  const { tmdbApiKey: userTmdbApiKey } = useSettings();
  const tmdbApiKey = userTmdbApiKey.trim() || BUILTIN_TMDB_API_KEYS[0] || '';

  const fetchTrending = useCallback(async (): Promise<Movie[]> => {
    if (!tmdbApiKey) return [];
    try {
      const response = await requestTmdb(
        userTmdbApiKey,
        `${TMDB_BASE_URL}/trending/all/week`
      );
      return response.data.results || [];
    } catch {
      return [];
    }
  }, [tmdbApiKey, userTmdbApiKey]);

  const fetchPopular = useCallback(
    async (type: 'movie' | 'tv' = 'movie', providerId?: number): Promise<Movie[]> => {
      if (!tmdbApiKey) return [];
      try {
        let endpoint = `${TMDB_BASE_URL}/${type}/popular`;
        const params: Record<string, unknown> = {};

        if (providerId) {
          endpoint = `${TMDB_BASE_URL}/discover/${type}`;
          params.with_watch_providers = providerId;
          params.watch_region = 'IN';
          params.sort_by = 'popularity.desc';
          params.with_watch_monetization_types = 'flatrate|free|ads|rent|buy';
        }

        const response = await requestTmdb(userTmdbApiKey, endpoint, params);
        return response.data.results || [];
      } catch {
        return [];
      }
    },
    [tmdbApiKey, userTmdbApiKey]
  );

  const fetchTopRated = useCallback(
    async (type: 'movie' | 'tv' = 'movie'): Promise<Movie[]> => {
      if (!tmdbApiKey) return [];
      try {
        const response = await requestTmdb(
          userTmdbApiKey,
          `${TMDB_BASE_URL}/${type}/top_rated`
        );
        return response.data.results || [];
      } catch {
        return [];
      }
    },
    [tmdbApiKey, userTmdbApiKey]
  );

  const fetchUpcoming = useCallback(async (): Promise<Movie[]> => {
    if (!tmdbApiKey) return [];
    try {
      const response = await requestTmdb(
        userTmdbApiKey,
        `${TMDB_BASE_URL}/movie/upcoming`
      );
      return response.data.results || [];
    } catch {
      return [];
    }
  }, [tmdbApiKey, userTmdbApiKey]);

  const searchContent = useCallback(
    async (query: string): Promise<Movie[]> => {
      if (!tmdbApiKey) return [];
      try {
        const response = await requestTmdb(
          userTmdbApiKey,
          `${TMDB_BASE_URL}/search/multi`,
          { query }
        );
        return (response.data.results || []).filter(
          (item: Movie) => item.media_type === 'movie' || item.media_type === 'tv'
        );
      } catch {
        return [];
      }
    },
    [tmdbApiKey, userTmdbApiKey]
  );

  const fetchDetails = useCallback(
    async (id: number, type: 'movie' | 'tv'): Promise<Movie | null> => {
      if (!tmdbApiKey) return null;
      try {
        const response = await requestTmdb(
          userTmdbApiKey,
          `${TMDB_BASE_URL}/${type}/${id}`
        );
        return response.data;
      } catch {
        return null;
      }
    },
    [tmdbApiKey, userTmdbApiKey]
  );

  const fetchCredits = useCallback(
    async (id: number, type: 'movie' | 'tv'): Promise<CastMember[]> => {
      if (!tmdbApiKey) return [];
      try {
        const response = await requestTmdb(
          userTmdbApiKey,
          `${TMDB_BASE_URL}/${type}/${id}/credits`
        );
        return response.data.cast || [];
      } catch {
        return [];
      }
    },
    [tmdbApiKey, userTmdbApiKey]
  );

  /**
   * Metadata used to confirm a catalog search hit: release year, the top-billed
   * cast, and the movie's director (or the series' creators). Both TMDB calls
   * run in parallel because this happens on the playback path, and a failure in
   * either degrades to whatever the other returned.
   */
  const fetchMatchCriteria = useCallback(
    async (id: number, type: 'movie' | 'tv'): Promise<CatalogMatchCriteria> => {
      // No key (or no id) means nothing to compare — skip the requests entirely
      // and let the caller show "Match unchecked".
      if (!tmdbApiKey || !Number.isFinite(id)) return {};

      const criteria: CatalogMatchCriteria = { year: null };

      const [detailsResult, creditsResult] = await Promise.all([
        requestTmdb(userTmdbApiKey, `${TMDB_BASE_URL}/${type}/${id}`).catch(() => null),
        requestTmdb(userTmdbApiKey, `${TMDB_BASE_URL}/${type}/${id}/credits`).catch(() => null),
      ]);

      const details = detailsResult?.data;
      if (details) {
        criteria.year =
          parseMatchYear(type === 'movie' ? details.release_date : details.first_air_date) ??
          null;

        if (type === 'tv' && Array.isArray(details.created_by)) {
          const creators = details.created_by
            .map((entry: { name?: string }) => entry?.name)
            .filter((name: unknown): name is string => typeof name === 'string');
          if (creators.length > 0) criteria.directorNames = creators;
        }
      }

      const credits = creditsResult?.data;
      if (credits) {
        if (Array.isArray(credits.cast)) {
          const cast = credits.cast
            .slice(0, 8)
            .map((entry: { name?: string }) => entry?.name)
            .filter((name: unknown): name is string => typeof name === 'string');
          if (cast.length > 0) criteria.castNames = cast;
        }

        if (type === 'movie' && Array.isArray(credits.crew)) {
          const directors = credits.crew
            .filter((entry: { job?: string }) => entry?.job === 'Director')
            .map((entry: { name?: string }) => entry?.name)
            .filter((name: unknown): name is string => typeof name === 'string');
          if (directors.length > 0) criteria.directorNames = directors;
        }
      }

      return criteria;
    },
    [tmdbApiKey, userTmdbApiKey]
  );

  const fetchRecommendations = useCallback(
    async (id: number, type: 'movie' | 'tv'): Promise<Movie[]> => {
      if (!tmdbApiKey) return [];
      try {
        const response = await requestTmdb(
          userTmdbApiKey,
          `${TMDB_BASE_URL}/${type}/${id}/recommendations`
        );
        return response.data.results || [];
      } catch {
        return [];
      }
    },
    [tmdbApiKey, userTmdbApiKey]
  );

  const fetchPersonDetails = useCallback(
    async (id: number): Promise<PersonDetails | null> => {
      if (!tmdbApiKey) return null;
      try {
        const response = await requestTmdb(
          userTmdbApiKey,
          `${TMDB_BASE_URL}/person/${id}`
        );
        return response.data;
      } catch {
        return null;
      }
    },
    [tmdbApiKey, userTmdbApiKey]
  );

  const fetchPersonCredits = useCallback(
    async (id: number): Promise<PersonCredit[]> => {
      if (!tmdbApiKey) return [];
      try {
        const response = await requestTmdb(
          userTmdbApiKey,
          `${TMDB_BASE_URL}/person/${id}/combined_credits`
        );
        return (response.data.cast || []).slice(0, 20);
      } catch {
        return [];
      }
    },
    [tmdbApiKey, userTmdbApiKey]
  );

  const fetchSeasonDetails = useCallback(
    async (tvId: number, seasonNumber: number): Promise<Episode[]> => {
      if (!tmdbApiKey) return [];
      try {
        const response = await requestTmdb(
          userTmdbApiKey,
          `${TMDB_BASE_URL}/tv/${tvId}/season/${seasonNumber}`
        );
        return response.data.episodes || [];
      } catch {
        return [];
      }
    },
    [tmdbApiKey, userTmdbApiKey]
  );

  return {
    tmdbApiKey,
    fetchTrending,
    fetchPopular,
    fetchTopRated,
    fetchUpcoming,
    searchContent,
    fetchDetails,
    fetchCredits,
    fetchMatchCriteria,
    fetchRecommendations,
    fetchPersonDetails,
    fetchPersonCredits,
    fetchSeasonDetails,
  };
};
