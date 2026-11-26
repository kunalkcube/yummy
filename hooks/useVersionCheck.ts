import { androidUpdater, type UpdateDownload } from '@/utils/appUpdates';
import { isNewerVersion, LATEST_RELEASE_API, parseLatestRelease, RELEASES_URL, type Release } from '@/utils/releases';
import { getVersion } from '@tauri-apps/api/app';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { relaunch } from '@tauri-apps/plugin-process';
import { check, type Update } from '@tauri-apps/plugin-updater';
import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

const CHECK_INTERVAL = 6 * 60 * 60 * 1000;
const CHECK_TIMEOUT = 12_000;
const DESKTOP_DOWNLOAD_TIMEOUT = 300_000;
const IDLE_DOWNLOAD = { state: 'idle' } as const;
type CheckState = 'idle' | 'checking' | 'done' | 'error' | 'manual';
type Action = 'download' | 'install' | 'cancel';

export function useVersionCheck() {
  const desktop = isTauri();
  const supported = Boolean(androidUpdater) || desktop;
  const [version, setVersion] = useState(Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? '');
  const [release, setRelease] = useState<Release | null>(null);
  const [checkState, setCheckState] = useState<CheckState>('idle');
  const [download, setDownload] = useState<UpdateDownload>(IDLE_DOWNLOAD);
  const [action, setAction] = useState<Action | null>(null);
  const [message, setMessage] = useState('');
  const [foreground, setForeground] = useState(AppState.currentState !== 'background');
  const lastChecked = useRef(0);
  const checking = useRef(false);
  const activeAction = useRef<Action | null>(null);
  const etag = useRef<string | null>(null);
  const desktopUpdate = useRef<Update | null>(null);
  const desktopReady = useRef(false);

  const refreshDownload = useCallback(async () => {
    if (!androidUpdater) return;
    try {
      setDownload(await androidUpdater.status());
    } catch {
      // Keep the last snapshot if Android's download service is temporarily unavailable.
    }
  }, []);

  const checkForUpdates = useCallback(async (manual = false) => {
    if (!supported || checking.current || activeAction.current || desktopReady.current) return;
    if (!manual && Date.now() - lastChecked.current < CHECK_INTERVAL) return;
    checking.current = true;
    if (manual) setMessage('');
    setCheckState('checking');
    try {
      if (desktop) {
        const installed = await getVersion();
        setVersion(installed);
        if (!(await invoke<boolean>('desktop_updates_configured'))) {
          setCheckState('manual');
          return;
        }
        const available = await check({ timeout: CHECK_TIMEOUT });
        await desktopUpdate.current?.close().catch(() => {});
        desktopUpdate.current = null;
        const latest = available?.version.replace(/^v/, '');
        if (available && latest && isNewerVersion(latest, installed)) {
          desktopUpdate.current = available;
          setRelease({ version: latest, notes: available.body?.trim().slice(0, 6000) ?? '',
            url: `${RELEASES_URL}/tag/v${latest}`, apk: null });
        } else {
          await available?.close().catch(() => {});
          setRelease(null);
        }
      } else if (androidUpdater) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), CHECK_TIMEOUT);
        try {
          const response = await fetch(LATEST_RELEASE_API, {
            headers: etag.current ? { 'If-None-Match': etag.current } : undefined,
            signal: controller.signal,
          });
          if (response.status !== 304) {
            if (!response.ok) throw new Error('Release check failed');
            const body: unknown = await response.json();
            const candidate = parseLatestRelease(body, Application.nativeApplicationVersion ?? '', androidUpdater.supportedAbis());
            setRelease(candidate);
            etag.current = response.headers.get('etag');
          }
        } finally {
          clearTimeout(timeout);
        }
      }
      setCheckState('done');
    } catch {
      setCheckState('error');
    } finally {
      lastChecked.current = Date.now();
      checking.current = false;
    }
  }, [desktop, supported]);

  useEffect(() => {
    void refreshDownload();
    void checkForUpdates();
    const listener = AppState.addEventListener('change', (state) => {
      setForeground(state === 'active');
      if (state === 'active') {
        void refreshDownload();
        void checkForUpdates();
      }
    });
    const interval = setInterval(() => {
      if (AppState.currentState === 'active') void checkForUpdates();
    }, CHECK_INTERVAL);
    return () => {
      listener.remove();
      clearInterval(interval);
    };
  }, [checkForUpdates, refreshDownload]);

  useEffect(() => {
    if (!androidUpdater || !foreground || download.state !== 'downloading') return;
    const interval = setInterval(() => void refreshDownload(), 1000);
    return () => clearInterval(interval);
  }, [download.state, foreground, refreshDownload]);

  async function runAction(next: Action, task: () => Promise<void>, failure: string) {
    if (activeAction.current || checking.current) return;
    activeAction.current = next;
    setAction(next);
    setMessage('');
    try {
      await task();
    } catch {
      setMessage(failure);
    } finally {
      activeAction.current = null;
      setAction(null);
    }
  }

  function downloadUpdate() {
    if (!release) return;
    return runAction('download', async () => {
      if (androidUpdater && release.apk) {
        const { abi, size, digest } = release.apk;
        await androidUpdater.download(release.version, abi, size, digest);
        await refreshDownload();
      } else if (desktopUpdate.current) {
        const update = desktopUpdate.current;
        let bytes = 0;
        let total = 0;
        setDownload({ state: 'downloading', version: release.version, bytes, total });
        try {
          await update.download((event) => {
            if (event.event === 'Started') total = event.data.contentLength ?? 0;
            if (event.event === 'Progress') bytes += event.data.chunkLength;
            setDownload({ state: 'downloading', version: release.version, bytes, total });
          }, { timeout: DESKTOP_DOWNLOAD_TIMEOUT });
          desktopReady.current = true;
          setDownload({ state: 'ready', version: release.version });
        } catch (error) {
          setDownload({ state: 'failed', version: release.version });
          throw error;
        }
      }
    }, 'Couldn’t download the update. Try again.');
  }

  function installUpdate() {
    return runAction('install', async () => {
      if (androidUpdater) {
        const result = await androidUpdater.install();
        if (result === 'permission') setMessage('Allow installs from Yummy in Android Settings, then return and tap Install update.');
        if (result === 'installer') setMessage('Finish installing in the Android prompt.');
        if (result === 'invalid') {
          await refreshDownload();
          setMessage('This update couldn’t be verified. Download it again.');
        }
      } else if (desktopReady.current && desktopUpdate.current) {
        try {
          await desktopUpdate.current.install({ restartAfterInstall: true });
        } catch (error) {
          desktopReady.current = false;
          setDownload({ state: 'failed', version: download.state === 'idle' ? '' : download.version });
          throw error;
        }
        try {
          await relaunch();
        } catch {
          setMessage('The update is installed. Close and reopen Yummy to finish.');
        }
      }
    }, 'Couldn’t start the installer. Try again.');
  }

  function cancelDownload() {
    return runAction('cancel', async () => {
      await androidUpdater?.cancel();
      await refreshDownload();
    }, 'Couldn’t cancel the download. Try again.');
  }

  return { version, supported, desktop, release, checkState, download, action, message,
    checkForUpdates, downloadUpdate, installUpdate, cancelDownload };
}
