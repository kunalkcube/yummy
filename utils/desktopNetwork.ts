import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core';
import axios, { AxiosError, AxiosHeaders, CanceledError, type AxiosAdapter } from 'axios';

interface DesktopResponse {
  status: number;
  body: string;
  setCookie: string[];
}

export const desktopAdapter = (command: 'tmdb_request' | 'catalog_request'): AxiosAdapter => async (config) => {
  if (config.signal?.aborted) throw new CanceledError();
  const headers = AxiosHeaders.from(config.headers);
  const request = command === 'catalog_request'
    ? { body: config.method === 'post' ? config.data : null, userAgent: headers.get('User-Agent'), cookie: headers.get('Cookie') ?? null }
    : { authorization: headers.get('Authorization') ?? null };
  let result: DesktopResponse;
  try {
    result = await invoke<DesktopResponse>(command, { url: axios.getUri(config), ...request });
  } catch {
    if (config.signal?.aborted) throw new CanceledError();
    throw new AxiosError('Could not reach the service', AxiosError.ERR_NETWORK, config);
  }
  if (config.signal?.aborted) throw new CanceledError();
  const response = { config, status: result.status, statusText: '', data: result.body,
    headers: { 'set-cookie': result.setCookie } };
  if (config.validateStatus && !config.validateStatus(result.status)) {
    throw new AxiosError('Request failed', undefined, config, undefined, response);
  }
  return response;
};

export function tmdbArtwork(size: string, path: string | null | undefined) {
  if (!path) return '';
  if (isTauri() && /^\/[\w.-]+\.(?:jpe?g|png|webp)$/.test(path)) {
    return `${convertFileSrc('', 'tmdb-art')}${size}${path}`;
  }
  return `https://image.tmdb.org/t/p/${size}${path}`;
}
