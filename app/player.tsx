import { tmdbArtwork } from '@/utils/desktopNetwork';
import { Colors } from '@/constants/colors';
import { Fonts } from '@/constants/fonts';
import { CatalogPlayer } from '@/components/CatalogPlayer';
import { DirectPlayer } from '@/components/DirectPlayer';
import { DownloadSheet } from '@/components/DownloadSheet';
import { VidyPlayer } from '@/components/VidyPlayer';
import {
  PLAYER_AD_BLOCK_BEFORE_JS,
  PLAYER_AD_BLOCK_JS,
  shouldAllowPlayerRequest,
} from '@/constants/playerAdBlock';
import { CATALOG_PROVIDER_ID, getStreamProvider } from '@/constants/streamProviders';
import { useLibrary } from '@/contexts/LibraryContext';
import { useSettings } from '@/contexts/SettingsContext';
import { isDirectVideo, onlineSourceId } from '@/hooks/useOpenPlayback';
import { usePlaybackTracking } from '@/hooks/usePlaybackTracking';
import { playbackKey } from '@/utils/playbackLibrary';
import { isStreamPlaybackConfigured } from '@/utils/streamPlaybackGate';
import { DownloadCaption, downloadsAvailable } from '@/utils/downloads';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as ScreenOrientation from 'expo-screen-orientation';
import { Download, X } from 'lucide-react-native';
import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';

export default function PlayerScreen() {
  const { playbackLoaded } = useLibrary();
  const { id, type, season, episode, provider } = useLocalSearchParams();
  return playbackLoaded ? <OnlinePlayer key={`${type}:${id}:${season}:${episode}:${provider}`} />
    : <View style={styles.container}><ActivityIndicator color={Colors.accent} /></View>;
}

function OnlinePlayer() {
  const params = useLocalSearchParams<{
    id: string;
    type: 'movie' | 'tv';
    title: string;
    season?: string;
    episode?: string;
    posterPath?: string;
    backdropPath?: string;
    provider?: string;
  }>();

  const { id, type, title } = params;
  const season = params.season || '1';
  const episode = params.episode || '1';

  const { streamUrl, streamProvider: defaultProvider, streamDisclaimerAccepted, catalogDomain } = useSettings();
  const streamProvider = params.provider === 'vidy' || params.provider === CATALOG_PROVIDER_ID
    ? params.provider : defaultProvider;
  const source = onlineSourceId(streamProvider, streamUrl, catalogDomain);
  const target = useMemo(() => ({
    id: Number(id), type, title: title || 'Unknown', posterPath: params.posterPath || null,
    backdropPath: params.backdropPath || null, season: type === 'tv' ? Number(season) : undefined,
    episode: type === 'tv' ? Number(episode) : undefined,
  }), [episode, id, params.backdropPath, params.posterPath, season, title, type]);
  const key = playbackKey(target);
  const { progress, markWatched } = usePlaybackTracking(target, key, source);
  const { isEpisodeWatched, isMovieWatched } = useLibrary();
  const watched = type === 'tv' ? isEpisodeWatched(target.id, Number(season), Number(episode)) : isMovieWatched(target.id);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [controlsVisible, setControlsVisible] = useState(true);
  const [downloadSource, setDownloadSource] = useState<{ url: string; captions: DownloadCaption[] } | null>(null);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isWeb = Platform.OS === 'web';
  const playbackReady = isStreamPlaybackConfigured(
    streamDisclaimerAccepted,
    streamProvider,
    streamUrl,
    catalogDomain
  );

  const showControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setControlsVisible(false), 3000);
  }, []);

  useEffect(() => {
    hideTimer.current = setTimeout(() => setControlsVisible(false), 3000);
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, []);

  useEffect(() => {
    if (isWeb) return;
    void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
    return () => {
      void ScreenOrientation.unlockAsync();
    };
  }, [isWeb]);

  const constructStreamUrl = () => {
    if (!playbackReady) return '';

    const provider = getStreamProvider(streamProvider);

    if (provider && provider.id !== 'custom') {
      return provider.constructUrl({
        type,
        id,
        season,
        episode,
      });
    }

    return type === 'movie'
      ? `${streamUrl}/movie/${id}`
      : `${streamUrl}/tv/${id}/${season}/${episode}`;
  };

  const isCatalog = streamProvider === CATALOG_PROVIDER_ID;
  const isVidy = streamProvider === 'vidy';

  // A custom URL that points straight at a media file is played with Plyr
  // instead of being treated as an embed base and having paths appended.
  const isDirectStream = streamProvider === 'custom' && isDirectVideo(streamUrl);
  const offlineSource = useMemo(() => downloadSource ? {
    ...downloadSource,
    id: `${isVidy ? 'vidy' : 'catalog'}_${id}_${type}_${season}_${episode}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120),
    title: type === 'tv' ? `${title} · S${season} E${episode}` : title,
    referer: isVidy ? 'https://www.vidy.st/' : `${catalogDomain}/`,
    posterUrl: params.posterPath ? tmdbArtwork('w342', params.posterPath) : undefined,
    tmdbId: Number(id),
    mediaType: type,
    showTitle: type === 'tv' ? title : undefined,
    season: type === 'tv' ? Number(season) : undefined,
    episode: type === 'tv' ? Number(episode) : undefined,
  } : null, [downloadSource, id, type, season, episode, title, catalogDomain, params.posterPath, isVidy]);

  const handleClose = () => {
    router.back();
  };

  const onShouldStartLoadWithRequest = useCallback((request: { url: string }) => {
    return shouldAllowPlayerRequest(request.url || '');
  }, []);

  const streamLink = constructStreamUrl();
  const metaLabel =
    type === 'tv' ? `S${season}  ·  E${episode}` : type === 'movie' ? 'Movie' : '';

  const headerPadding = {
    paddingTop: Math.max(insets.top, 10),
    paddingLeft: Math.max(insets.left, 12),
    paddingRight: Math.max(insets.right, 12),
  };

  if (!playbackReady) {
    return (
      <View style={styles.container}>
        <View style={[styles.header, headerPadding]}>
          <TouchableOpacity
            style={styles.closeButton}
            onPress={handleClose}
            activeOpacity={0.85}
            accessibilityLabel="Close player"
          >
            <X size={20} color="#fff" />
          </TouchableOpacity>
          <View style={styles.headerInfo}>
            <Text style={styles.title} numberOfLines={1}>
              Stream not ready
            </Text>
          </View>
        </View>
        <View style={styles.blockedBody}>
          <Text style={styles.blockedTitle}>Accept notice & choose a source</Text>
          <Text style={styles.blockedText}>
            Third-party embeds stay locked until you accept the stream notice and pick a provider
            (or custom URL) in Settings.
          </Text>
          <TouchableOpacity
            style={styles.settingsButton}
            onPress={() => router.push('/settings')}
            activeOpacity={0.85}
          >
            <Text style={styles.settingsButtonText}>Open Settings</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <View
      style={styles.container}
      {...(isWeb
        ? {
            onMouseMove: showControls,
            onTouchStart: showControls,
          }
        : {})}
    >
      {isCatalog ? (
        <CatalogPlayer
          key={source ?? streamProvider}
          title={title}
          type={type}
          season={season}
          episode={episode}
          baseUrl={catalogDomain}
          tmdbId={Number(id)}
          progress={progress}
          onDownloadSource={setDownloadSource}
        />
      ) : isVidy ? (
        <VidyPlayer
          key={source ?? streamProvider}
          title={title}
          type={type}
          season={season}
          episode={episode}
          tmdbId={Number(id)}
          progress={progress}
          onDownloadSource={setDownloadSource}
        />
      ) : isDirectStream ? (
        <DirectPlayer key={source ?? streamProvider} streamUrl={streamUrl.trim()} title={title} progress={progress} />
      ) : isWeb
        ? createElement('iframe', {
            src: streamLink,
            style: { width: '100%', height: '100%', border: 'none', backgroundColor: '#000' },
            allow: 'autoplay; fullscreen; encrypted-media',
            allowFullScreen: true,
          })
        : (
          <WebView
            source={{ uri: streamLink }}
            style={styles.webview}
            originWhitelist={['http://*', 'https://*', 'about:*', 'blob:*', 'data:*']}
            javaScriptEnabled
            domStorageEnabled
            setSupportMultipleWindows={false}
            allowsFullscreenVideo
            mediaPlaybackRequiresUserAction={false}
            nestedScrollEnabled
            injectedJavaScriptBeforeContentLoaded={PLAYER_AD_BLOCK_BEFORE_JS}
            injectedJavaScript={PLAYER_AD_BLOCK_JS}
            injectedJavaScriptForMainFrameOnly={false}
            onShouldStartLoadWithRequest={onShouldStartLoadWithRequest}
            onOpenWindow={() => {
              // Pop-up ads — discard; do not open a second window
            }}
          />
        )}

      {controlsVisible || (!source && !isCatalog && !isVidy && key) ? (
        <View style={[styles.header, headerPadding]} pointerEvents="box-none">
          <TouchableOpacity
            style={styles.closeButton}
            onPress={handleClose}
            activeOpacity={0.85}
            accessibilityLabel="Close player"
          >
            <X size={20} color="#fff" />
          </TouchableOpacity>
          <View style={styles.headerInfo} pointerEvents="none">
            <Text style={styles.title} numberOfLines={1}>
              {title}
            </Text>
            {metaLabel ? (
              <Text style={styles.subtitle} numberOfLines={1}>
                {metaLabel}
              </Text>
            ) : null}
          </View>
          {!source && !isCatalog && !isVidy && key && (
            <TouchableOpacity style={styles.watchedButton} onPress={markWatched} disabled={watched}
              accessibilityRole="button" accessibilityState={{ disabled: watched }}>
              <Text style={styles.watchedText}>{watched ? 'Watched' : 'Mark watched'}</Text>
            </TouchableOpacity>
          )}
          {(isCatalog || isVidy) && downloadsAvailable && downloadSource ? (
            <TouchableOpacity style={styles.closeButton} onPress={() => setDownloadOpen(true)} activeOpacity={0.85}
              accessibilityRole="button" accessibilityLabel="Download video">
              <Download size={20} color={Colors.text} />
            </TouchableOpacity>
          ) : null}
        </View>
      ) : (
        <Pressable
          style={[styles.revealStrip, { height: Math.max(insets.top, 12) + 36 }]}
          onPress={showControls}
          accessibilityLabel="Show player controls"
        />
      )}
      {downloadOpen && offlineSource && (isCatalog || isVidy) ? (
        <DownloadSheet source={offlineSource} onClose={() => setDownloadOpen(false)} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000',
  },
  webview: {
    flex: 1,
    backgroundColor: '#000',
  },
  header: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingBottom: 12,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    zIndex: 10,
    gap: 10,
  },
  watchedButton: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center', backgroundColor: Colors.surface, borderRadius: 8 },
  watchedText: { color: Colors.text, fontFamily: Fonts.GeistMono.SemiBold, fontSize: 12 },
  revealStrip: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
  },
  closeButton: {
    width: 40,
    height: 40,
    borderRadius: 8,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerInfo: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    color: Colors.text,
    fontSize: 15,
    fontFamily: Fonts.GeistMono.SemiBold,
  },
  subtitle: {
    color: Colors.textSecondary,
    fontSize: 11,
    fontFamily: Fonts.GeistMono.Medium,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    marginTop: 2,
  },
  blockedBody: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 28,
    gap: 12,
  },
  blockedTitle: {
    color: Colors.text,
    fontSize: 16,
    fontFamily: Fonts.GeistMono.SemiBold,
  },
  blockedText: {
    color: Colors.textSecondary,
    fontSize: 13,
    fontFamily: Fonts.GeistMono.Regular,
    lineHeight: 20,
  },
  settingsButton: {
    marginTop: 8,
    backgroundColor: '#fff',
    paddingVertical: 14,
    borderRadius: 8,
    alignItems: 'center',
  },
  settingsButtonText: {
    color: '#000',
    fontSize: 14,
    fontFamily: Fonts.GeistMono.Bold,
  },
});
