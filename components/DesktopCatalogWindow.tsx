import { CATALOG_HEADERS } from '@/constants/catalog';
import { Channel, invoke } from '@tauri-apps/api/core';
import { useEffect, useRef } from 'react';

interface Props {
  baseUrl: string;
  title: string;
  script: string;
  onMessage: (message: string) => void;
  onClose: () => void;
}

const PLAYER_MESSAGES = `
  window.ReactNativeWebView = {
    postMessage: function (message) { document.title = 'yummy-playback:' + message; }
  };
`;

export function DesktopCatalogWindow({ baseUrl, title, script, onMessage, onClose }: Props) {
  const callbacks = useRef({ onMessage, onClose });
  useEffect(() => { callbacks.current = { onMessage, onClose }; }, [onMessage, onClose]);
  useEffect(() => {
    let active = true;
    const events = new Channel<string>();
    events.onmessage = (message) => {
      if (!active) return;
      if (message === '{"type":"closed"}') callbacks.current.onClose();
      else callbacks.current.onMessage(message);
    };
    const player = invoke<string>('open_catalog_player', {
      baseUrl, title, script: PLAYER_MESSAGES + script,
      userAgent: CATALOG_HEADERS['User-Agent'], events,
    });
    void player.catch(() => {
      if (active) callbacks.current.onMessage('{"type":"error","message":"Could not open the desktop player."}');
    });
    return () => {
      active = false;
      events.onmessage = () => {};
      void player.then((label) => invoke('close_catalog_player', { label })).catch(() => {});
    };
  }, [baseUrl, script, title]);
  return null;
}
