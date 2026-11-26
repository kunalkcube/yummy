import { Colors } from '@/constants/colors';
import { Fonts } from '@/constants/fonts';
import type { PlaybackTarget } from '@/constants/library';
import { useLibrary } from '@/contexts/LibraryContext';
import { offlineSourceId } from '@/hooks/useOpenPlayback';
import { usePlaybackTracking } from '@/hooks/usePlaybackTracking';
import { downloadsAvailable, listDownloads } from '@/utils/downloads';
import { playbackKey } from '@/utils/playbackLibrary';
import { type PlaybackEvent, parsePlaybackEvent } from '@/utils/playbackProgress';
import { requireNativeView } from 'expo';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as ScreenOrientation from 'expo-screen-orientation';
import { X } from 'lucide-react-native';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ActivityIndicator, NativeSyntheticEvent, Pressable, StyleSheet, Text, TouchableOpacity, View, ViewProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

interface OfflineVideoProps extends ViewProps {
  downloadId: string;
  resumePositionMs: number;
  resumeDurationMs: number;
  onPlaybackProgress: (event: NativeSyntheticEvent<PlaybackEvent>) => void;
  onReady: () => void;
  onPlaybackError: (event: NativeSyntheticEvent<{ message: string }>) => void;
}
const OfflineVideo = downloadsAvailable ? requireNativeView<OfflineVideoProps>('YummyDownloads') : null;

export default function DownloadPlayerScreen() {
  const { id, title } = useLocalSearchParams<{ id: string; title: string }>();
  const { playbackLoaded } = useLibrary();
  const [details, setDetails] = useState<{ id: string; source: string; target: PlaybackTarget | null } | null>(null);
  useEffect(() => {
    if (!id) return;
    let current = true;
    void listDownloads().catch(() => []).then((items) => {
      if (!current) return;
      const item = items.find((entry) => entry.id === id && entry.state === 'completed');
      const target: PlaybackTarget | null = item?.tmdbId && item.mediaType ? {
        id: item.tmdbId, type: item.mediaType, title: item.showTitle || item.title,
        posterPath: null, backdropPath: null, season: item.season, episode: item.episode,
      } : null;
      setDetails({ id, source: offlineSourceId(id, item?.createdAt ?? 0), target: target && playbackKey(target) ? target : null });
    });
    return () => { current = false; };
  }, [id]);

  if (!playbackLoaded || (downloadsAvailable && details?.id !== id)) {
    return <View style={styles.container}><ActivityIndicator color={Colors.accent} /></View>;
  }
  return <OfflinePlayer key={id} id={id} title={title} target={details?.target ?? null} source={details?.source ?? null} />;
}

function OfflinePlayer({ id, title, target, source }: { id: string; title: string; target: PlaybackTarget | null; source: string | null }) {
  const key = target ? playbackKey(target) : source;
  const { progress } = usePlaybackTracking(target, key, source, false);
  const [resume] = useState(progress.getResume);
  const token = useId();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [controls, setControls] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reveal = useCallback(() => {
    setControls(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setControls(false), 3_000);
  }, []);

  useEffect(() => {
    if (!downloadsAvailable) return;
    void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
    reveal();
    return () => {
      if (timer.current) clearTimeout(timer.current);
      void ScreenOrientation.unlockAsync();
    };
  }, [reveal]);

  return (
    <View style={styles.container}>
      {OfflineVideo && id ? <OfflineVideo style={styles.video} downloadId={id}
        resumePositionMs={(resume?.position ?? 0) * 1000} resumeDurationMs={(resume?.duration ?? 0) * 1000}
        onPlaybackProgress={(event) => {
          const sample = parsePlaybackEvent({ ...event.nativeEvent, token }, token);
          if (sample) progress.onPlaybackEvent(token, sample);
        }} onReady={() => setLoading(false)}
        onPlaybackError={(event) => { setLoading(false); setError(event.nativeEvent.message); }} /> : null}
      {(loading || error || !OfflineVideo) && (
        <View style={styles.state} pointerEvents={error || !OfflineVideo ? 'auto' : 'none'}>
          {loading && OfflineVideo && !error ? <ActivityIndicator color={Colors.accent} size="large" /> : null}
          <Text style={styles.message}>{error || (!OfflineVideo ? 'Offline playback requires an Android build.' : 'Opening offline video…')}</Text>
        </View>
      )}
      {controls || loading || error ? (
        <View style={[styles.header, { paddingTop: Math.max(insets.top, 10), paddingLeft: Math.max(insets.left, 12), paddingRight: Math.max(insets.right, 12) }]} pointerEvents="box-none">
          <TouchableOpacity style={styles.close} onPress={() => router.canGoBack() ? router.back() : router.replace('/downloads')} accessibilityRole="button" accessibilityLabel="Close offline player">
            <X size={20} color={Colors.text} />
          </TouchableOpacity>
          <View style={styles.headerCopy} pointerEvents="none"><Text style={styles.title} numberOfLines={1}>{title || 'Offline video'}</Text><Text style={styles.meta}>OFFLINE · SAVED ON THIS DEVICE</Text></View>
        </View>
      ) : <Pressable style={[styles.reveal, { height: Math.max(insets.top, 12) + 36 }]} onPress={reveal} accessibilityLabel="Show player controls" />}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  video: { flex: 1 },
  state: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.85)', alignItems: 'center', justifyContent: 'center', padding: 28, gap: 14 },
  message: { fontSize: 13, fontFamily: Fonts.GeistMono.Regular, color: Colors.textSecondary, textAlign: 'center', lineHeight: 20 },
  header: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', gap: 12, alignItems: 'center', paddingBottom: 12, backgroundColor: 'rgba(0,0,0,0.72)' },
  close: { width: 44, height: 44, borderRadius: 8, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' },
  headerCopy: { flex: 1 },
  title: { fontSize: 15, fontFamily: Fonts.GeistMono.SemiBold, color: Colors.text },
  meta: { fontSize: 10, fontFamily: Fonts.GeistMono.Medium, color: Colors.textSecondary, letterSpacing: 0.8, marginTop: 4 },
  reveal: { position: 'absolute', top: 0, left: 0, right: 0 },
});
