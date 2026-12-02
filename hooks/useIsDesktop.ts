import { isTauri } from '@tauri-apps/api/core';
import { useWindowDimensions } from 'react-native';

/** Width at which desktop shell, card clamps, and row chevrons apply. */
export const DESKTOP_MIN_WIDTH = 768;

export function useIsDesktop() {
  const { width } = useWindowDimensions();
  return width >= DESKTOP_MIN_WIDTH;
}

const WIDE_RAIL_MIN_WIDTH = 1024;
const WIDE_RAIL_WIDTH = 208;
export const COMPACT_RAIL_WIDTH = 96;

function railWidth(windowWidth: number) {
  if (windowWidth >= WIDE_RAIL_MIN_WIDTH) return WIDE_RAIL_WIDTH;
  return isTauri() ? COMPACT_RAIL_WIDTH : 0;
}

export function useDesktopRailWidth() {
  return railWidth(useWindowDimensions().width);
}

export function useDesktopRail() {
  return useDesktopRailWidth() > 0;
}

export function useBrowseWidth() {
  const { width } = useWindowDimensions();
  return width - railWidth(width);
}

export function useWideBrowseLayout() {
  const { width } = useWindowDimensions();
  const rail = railWidth(width);
  return rail > 0 && width - rail >= WIDE_RAIL_MIN_WIDTH - WIDE_RAIL_WIDTH;
}
