import { AppAlert } from '@/components/AppAlert';
import { CATALOG_SESSION_TTL_MS } from '@/constants/catalog';
import type { PlaybackTarget } from '@/constants/library';
import { CATALOG_PROVIDER_ID } from '@/constants/streamProviders';
import { useLibrary } from '@/contexts/LibraryContext';
import { useSettings } from '@/contexts/SettingsContext';
import { downloadsAvailable, listDownloads } from '@/utils/downloads';
import { playbackKey } from '@/utils/playbackLibrary';
import { sourceId } from '@/utils/playbackProgress';
import { ensureStreamPlaybackReady } from '@/utils/streamPlaybackGate';
import { useRouter } from 'expo-router';
import { Platform } from 'react-native';

export const isDirectVideo = (url: string) => /\.(m3u8|mpd|mp4|m4v|webm)(?:[?#]|$)/i.test(url.trim());
export const offlineSourceId = (id: string, createdAt: number) => `download:${id}:${Math.floor(createdAt)}`;

export function onlineSourceId(provider: string, streamUrl: string, catalogDomain: string): string | null {
  if (provider === 'custom' && isDirectVideo(streamUrl)) return sourceId('direct', streamUrl.trim());
  if (Platform.OS === 'web') return null;
  if (provider === CATALOG_PROVIDER_ID && catalogDomain) return sourceId('catalog', catalogDomain);
  return provider === 'vidy' ? 'vidy' : null;
}

export function useOpenPlayback() {
  const router = useRouter();
  const settings = useSettings();
  const { getCheckpoint } = useLibrary();
  const { streamProvider, streamUrl, catalogDomain, catalogSession, streamDisclaimerAccepted, acceptStreamDisclaimer } = settings;
  const openSettings = () => router.push('/settings');

  return async (target: PlaybackTarget) => {
    const key = playbackKey(target);
    if (!key) return;
    const checkpoint = getCheckpoint(key);
    const openOnline = (provider: string) => ensureStreamPlaybackReady({
      streamProvider: provider, streamUrl, catalogDomain, streamDisclaimerAccepted, acceptStreamDisclaimer, openSettings,
      onReady: () => router.push({ pathname: '/player', params: {
        id: String(target.id), type: target.type, title: target.title, provider,
        posterPath: target.posterPath ?? '', backdropPath: target.backdropPath ?? '',
        season: target.season?.toString(), episode: target.episode?.toString(),
      } }),
    });
    const fallBack = () => AppAlert.alert('Saved source unavailable', 'You can start this video from the beginning with your current source.', [
      { text: 'Cancel', style: 'cancel' }, { text: 'Playback settings', onPress: openSettings },
      { text: 'Start from beginning', onPress: () => openOnline(streamProvider) },
    ]);
    if (!checkpoint || checkpoint.source === onlineSourceId(streamProvider, streamUrl, catalogDomain)) {
      openOnline(streamProvider);
      return;
    }
    if (checkpoint.source.startsWith('download:') && downloadsAvailable) {
      const items = await listDownloads().catch(() => []);
      const download = items.find((item) => item.state === 'completed' && offlineSourceId(item.id, item.createdAt) === checkpoint.source);
      if (download) {
        router.push({ pathname: '/download-player', params: { id: download.id, title: download.title } });
        return;
      }
    }
    if (checkpoint.source === onlineSourceId('vidy', streamUrl, catalogDomain)) {
      openOnline('vidy');
      return;
    }
    if (checkpoint.source === onlineSourceId(CATALOG_PROVIDER_ID, streamUrl, catalogDomain) &&
      catalogSession?.baseUrl === catalogDomain && Date.now() - catalogSession.setAt < CATALOG_SESSION_TTL_MS) {
      openOnline(CATALOG_PROVIDER_ID);
      return;
    }
    fallBack();
  };
}
