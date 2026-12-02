import { Colors } from '@/constants/colors';
import { Fonts } from '@/constants/fonts';
import { COMPACT_RAIL_WIDTH, useDesktopRailWidth } from '@/hooks/useIsDesktop';
import { downloadsAvailable } from '@/utils/downloads';
import { usePathname, useRouter } from 'expo-router';
import { BookOpen, Clock3, Download, Home, ListVideo, Radio, Search, Settings } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type PressableStateCallbackType } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const BROWSE = [
  { href: '/', label: 'Home', Icon: Home },
  { href: '/search', label: 'Search', Icon: Search },
  { href: '/manga', label: 'Manga', Icon: BookOpen },
  { href: '/iptv', label: 'Live TV', Icon: Radio },
] as const;
const LIBRARY = [
  { href: '/my-list', label: 'My List', Icon: ListVideo },
  { href: '/watch-history', label: 'Watch History', Icon: Clock3 },
] as const;
const DOWNLOADS = { href: '/downloads', label: 'Downloads', Icon: Download } as const;
const SETTINGS = { href: '/settings', label: 'Settings', Icon: Settings } as const;
const FULLSCREEN = new Set(['/player', '/iptv-player', '/manga-reader', '/download-player']);

function NavItem({ item, active, compact }: { item: typeof BROWSE[number] | typeof LIBRARY[number] | typeof SETTINGS | typeof DOWNLOADS; active: boolean; compact: boolean }) {
  const router = useRouter();
  const { href, label, Icon } = item;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => router.navigate(href)}
      accessibilityState={{ selected: active }}
      style={({ hovered, focused, pressed }: PressableStateCallbackType & { hovered?: boolean; focused?: boolean }) => [
        styles.link, compact && styles.compactLink, (hovered || pressed || active) && styles.highlight, focused && styles.focus,
      ]}
    >
      <Icon size={18} color={active ? Colors.accent : Colors.textSecondary} />
      <Text style={[styles.label, compact && styles.compactLabel, active && styles.activeLabel]}>{label}</Text>
    </Pressable>
  );
}

export function DesktopLayout({ children }: { children: ReactNode }) {
  const path = usePathname();
  const insets = useSafeAreaInsets();
  const width = useDesktopRailWidth();
  const compact = width === COMPACT_RAIL_WIDTH;
  return (
    <View style={styles.root}>
      {width > 0 && !FULLSCREEN.has(path) && (
        <View role="navigation" style={[styles.rail, compact && styles.compactRail, { width, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 12 }]}>
          <Text style={[styles.brand, compact && styles.compactBrand]}>YUMMY</Text>
          <ScrollView style={styles.scroll} showsVerticalScrollIndicator={false}>
            {BROWSE.map((item) => <NavItem key={item.href} item={item} active={path === item.href} compact={compact} />)}
            <Text style={[styles.section, compact && styles.compactSection]}>Library</Text>
            {LIBRARY.map((item) => <NavItem key={item.href} item={item} active={path === item.href} compact={compact} />)}
            {downloadsAvailable && <NavItem item={DOWNLOADS} active={path === DOWNLOADS.href} compact={compact} />}
          </ScrollView>
          <NavItem item={SETTINGS} active={path === SETTINGS.href} compact={compact} />
        </View>
      )}
      <View style={styles.content}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, flexDirection: 'row', backgroundColor: Colors.background },
  content: { flex: 1, minWidth: 0 },
  rail: { backgroundColor: '#101010', borderRightWidth: 1, borderRightColor: Colors.border, paddingHorizontal: 14 },
  compactRail: { paddingHorizontal: 6 },
  scroll: { flex: 1 },
  brand: { color: Colors.text, fontFamily: Fonts.GeistMono.Bold, fontSize: 21, letterSpacing: 5, marginLeft: 12, marginBottom: 32 },
  compactBrand: { marginLeft: 0, marginBottom: 22, textAlign: 'center', fontSize: 14, letterSpacing: 2 },
  section: { color: Colors.textSecondary, fontFamily: Fonts.GeistMono.Medium, fontSize: 11, letterSpacing: 1.2, textTransform: 'uppercase', marginLeft: 12, marginTop: 26, marginBottom: 6 },
  compactSection: { marginLeft: 0, marginTop: 16, textAlign: 'center', fontSize: 10 },
  link: { minHeight: 46, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 11, borderWidth: 1, borderColor: 'transparent', borderRadius: 8, gap: 11, marginBottom: 3 },
  compactLink: { flexDirection: 'column', justifyContent: 'center', minHeight: 52, paddingHorizontal: 2, paddingVertical: 4, gap: 4 },
  highlight: { backgroundColor: Colors.surface },
  focus: { borderColor: Colors.textSecondary },
  label: { color: Colors.textSecondary, fontFamily: Fonts.GeistMono.Medium, fontSize: 13 },
  compactLabel: { fontSize: 10, textAlign: 'center' },
  activeLabel: { color: Colors.text, fontFamily: Fonts.GeistMono.SemiBold },
});
