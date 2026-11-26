import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

export type UpdateDownload =
  | { state: 'idle' }
  | { state: 'downloading'; version: string; bytes: number; total: number; waiting?: boolean }
  | { state: 'ready' | 'failed'; version: string };

type AndroidUpdater = {
  supportedAbis: () => string[];
  status: () => Promise<UpdateDownload>;
  download: (version: string, abi: string, size: number, digest: string) => Promise<void>;
  cancel: () => Promise<void>;
  install: () => Promise<'permission' | 'installer' | 'invalid'>;
};

export const androidUpdater = Platform.OS === 'android'
  ? requireOptionalNativeModule<AndroidUpdater>('YummyUpdates')
  : null;
