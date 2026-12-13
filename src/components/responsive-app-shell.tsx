import * as Notifications from 'expo-notifications';
import { usePathname } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions, type PressableStateCallbackType } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAuth } from '@/lib/auth/auth-provider';
import { NAV_GROUPS, NAV_ITEMS, TAB_KEYS, activeNavKey, type NavItem, type NavKey } from '@/lib/navigation/model';
import { watchNativePushTokenRefresh } from '@/lib/notifications/registration';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { showMessage } from '@/lib/platform/feedback';
import { signOut } from '@/lib/supabase/auth';
import { getUnreadNotificationCount, markNotificationRead } from '@/lib/supabase/services/notifications';
import { getAccountProfile } from '@/lib/supabase/services/profile';
import { useAppTheme, type AppPalette } from '@/lib/settings/theme';
import { elevation, layout, radius, space, type, webTransition } from '@/lib/ui/tokens';
import { ProfileAvatar } from './settings-ui';
import { DialogProvider, Icon, type IconName } from './ui';

type Interaction = PressableStateCallbackType & { hovered?: boolean };
type Identity = { name: string | null; email: string | null; avatarUrl: string | null };
const COLLAPSE_KEY = 'lifeledger.sidebarCollapsed';

function readCollapsed(): boolean {
  try { return Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage.getItem(COLLAPSE_KEY) === '1'; } catch { return false; }
}
function writeCollapsed(value: boolean) {
  try { if (Platform.OS === 'web' && typeof window !== 'undefined') window.localStorage.setItem(COLLAPSE_KEY, value ? '1' : '0'); } catch { /* storage unavailable */ }
}

export default function ResponsiveAppShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const pathname = usePathname();
  const { colors } = useAppTheme();
  const { session } = useAuth();
  const insets = useSafeAreaInsets();
  const [unread, setUnread] = useState(0);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [moreOpen, setMoreOpen] = useState(false);
  const [profile, setProfile] = useState<{ name: string | null; avatarUrl: string | null } | null>(null);
  const showSidebar = width >= layout.sidebarBreakpoint;
  const active = activeNavKey(pathname);
  const onProfile = active === 'profile';

  useEffect(() => {
    let alive = true;
    void getUnreadNotificationCount().then((result) => { if (alive && result.data !== null) setUnread(result.data); });
    return () => { alive = false; };
  }, [pathname]);
  // Name and photo for the sidebar; reloaded when leaving the profile screens so edits show up.
  useEffect(() => {
    if (onProfile) return;
    let alive = true;
    void getAccountProfile().then((result) => { if (alive && result.data) setProfile({ name: result.data.profile.full_name, avatarUrl: result.data.profile.avatar_url }); });
    return () => { alive = false; };
  }, [onProfile, session?.user.id]);
  // Close the "More" sheet whenever the route changes (including pushes from notification taps).
  const [sheetPath, setSheetPath] = useState(pathname);
  if (sheetPath !== pathname) { setSheetPath(pathname); if (moreOpen) setMoreOpen(false); }
  useEffect(() => {
    // Native only: web notification clicks are handled by the service worker, and these
    // expo-notifications APIs are not available in browsers.
    if (Platform.OS !== 'ios' && Platform.OS !== 'android') return;
    const tokenRefresh = watchNativePushTokenRefresh();
    let handledResponse: string | null = null;
    const openResponse = (response: Notifications.NotificationResponse) => {
      const data = response.notification.request.content.data as { warrantyId?: unknown; notificationId?: unknown };
      const responseId = response.notification.request.identifier;
      if (handledResponse === responseId || typeof data.warrantyId !== 'string') return;
      handledResponse = responseId;
      if (typeof data.notificationId === 'string') void markNotificationRead(data.notificationId);
      router.push({ pathname: '/(app)/warranty/[id]', params: { id: data.warrantyId } });
      void Notifications.clearLastNotificationResponseAsync();
    };
    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      openResponse(response);
    });
    // The tap that launched the app: handle it once, then clear it so a later sign-in does not reopen it.
    Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response) openResponse(response);
    }).catch(() => { /* no launch notification to handle */ });
    return () => { subscription.remove(); tokenRefresh?.remove(); };
  }, [router]);

  async function handleSignOut() {
    try {
      const result = await signOut();
      if (result.error) showMessage('Could not sign out', result.error);
      else if (result.warning) showMessage('Signed out', result.warning);
    } catch (cause) {
      showMessage('Could not sign out', cause instanceof Error ? cause.message : 'Please try again.');
    }
  }

  const go = (item: NavItem) => {
    setMoreOpen(false);
    if (item.key === 'overview') router.replace(item.href as never);
    else router.push(item.href as never);
  };
  const addDocument = () => { setMoreOpen(false); router.push('/(app)/new-document'); };
  const toggleCollapsed = () => setCollapsed((value) => { writeCollapsed(!value); return !value; });
  const metadata = session?.user.user_metadata as { full_name?: unknown; name?: unknown } | undefined;
  const identity: Identity = {
    name: profile?.name ?? (typeof metadata?.full_name === 'string' ? metadata.full_name : typeof metadata?.name === 'string' ? metadata.name : null),
    email: session?.user.email ?? null,
    avatarUrl: profile?.avatarUrl ?? null,
  };

  return <DialogProvider>
    <View style={[styles.shell, { backgroundColor: colors.background }, showSidebar && styles.row]}>
      {showSidebar ? <Sidebar collapsed={collapsed} onToggle={toggleCollapsed} active={active} unread={unread} identity={identity}
        onNavigate={go} onAdd={addDocument} onSignOut={() => void handleSignOut()} onProfile={() => router.push('/(app)/profile')} topInset={insets.top} bottomInset={insets.bottom} /> : null}
      <View style={styles.main}>{children}</View>
      {!showSidebar ? <TabBar active={moreOpen ? null : active} unread={unread} bottomInset={insets.bottom} onNavigate={go} onAdd={addDocument} onMore={() => setMoreOpen(true)} moreActive={moreOpen || (active !== null && !TAB_KEYS.includes(active))} /> : null}
      {!showSidebar ? <MoreSheet visible={moreOpen} onClose={() => setMoreOpen(false)} active={active} unread={unread} identity={identity} bottomInset={insets.bottom}
        onNavigate={go} onSignOut={() => { setMoreOpen(false); void handleSignOut(); }} /> : null}
    </View>
  </DialogProvider>;
}

function Brand({ collapsed, colors }: { collapsed: boolean; colors: AppPalette }) {
  return <View style={styles.brandRow}>
    <View style={[styles.logo, { backgroundColor: colors.sidebarActive }]}><Icon name="shield-checkmark" size={18} color={colors.sidebarActiveText} /></View>
    {collapsed ? null : <View style={styles.flex}>
      <Text style={[styles.brand, { color: colors.sidebarText }]}>LifeLedger</Text>
      <Text style={[type.caption, { color: colors.sidebarTextMuted }]}>Documents & warranties</Text>
    </View>}
  </View>;
}

function Sidebar({ collapsed, onToggle, active, unread, identity, onNavigate, onAdd, onSignOut, onProfile, topInset, bottomInset }: {
  collapsed: boolean; onToggle: () => void; active: NavKey | null; unread: number; identity: Identity;
  onNavigate: (item: NavItem) => void; onAdd: () => void; onSignOut: () => void; onProfile: () => void; topInset: number; bottomInset: number;
}) {
  const { colors } = useAppTheme();
  return <View style={[styles.sidebar, webTransition, { width: collapsed ? layout.sidebarCollapsedWidth : layout.sidebarWidth, backgroundColor: colors.sidebar, borderRightColor: colors.sidebarBorder, paddingTop: space.xl + topInset, paddingBottom: space.lg + bottomInset }]}>
    <View style={[styles.sidebarTop, collapsed && styles.centered]}>
      <Brand collapsed={collapsed} colors={colors} />
    </View>
    <Pressable accessibilityRole="button" accessibilityLabel="Add a document" onPress={onAdd}
      style={(state) => { const { hovered, pressed } = state as Interaction; return [styles.addButton, collapsed && styles.addCollapsed, webTransition, { backgroundColor: colors.primary, opacity: hovered || pressed ? 0.9 : 1 }]; }}>
      <Icon name="add" size={18} color={colors.primaryText} />
      {collapsed ? null : <Text style={[type.label, { color: colors.primaryText, fontWeight: '700' }]}>Add document</Text>}
    </Pressable>
    <ScrollView style={styles.flex} contentContainerStyle={styles.navScroll} showsVerticalScrollIndicator={false}>
      {NAV_GROUPS.map((group) => <View key={group.title} accessibilityRole="menu" style={styles.group}>
        {collapsed ? <View style={[styles.groupRule, { backgroundColor: colors.sidebarBorder }]} /> : <Text style={[type.overline, styles.groupTitle, { color: colors.sidebarTextMuted }]}>{group.title.toUpperCase()}</Text>}
        {group.items.map((item) => <SidebarLink key={item.key} item={item} collapsed={collapsed} selected={active === item.key} badge={item.key === 'notifications' ? unread : 0} onPress={() => onNavigate(item)} />)}
      </View>)}
    </ScrollView>
    <View style={[styles.sidebarFooter, { borderTopColor: colors.sidebarBorder }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Profile${identity.name ? `, ${identity.name}` : ''}`} onPress={onProfile}
        style={(state) => { const { hovered, pressed } = state as Interaction; return [styles.profile, collapsed && styles.centered, webTransition, (hovered || pressed) && { backgroundColor: colors.sidebarActive }]; }}>
        <ProfileAvatar avatarUrl={identity.avatarUrl} name={identity.name} email={identity.email} size={34} />
        {collapsed ? null : <View style={styles.flex}>
          <Text numberOfLines={1} style={[type.label, { color: colors.sidebarText }]}>{identity.name ?? 'Your account'}</Text>
          {identity.email ? <Text numberOfLines={1} style={[type.caption, { color: colors.sidebarTextMuted }]}>{identity.email}</Text> : null}
        </View>}
      </Pressable>
      <View style={[styles.footerActions, collapsed && styles.footerCollapsed]}>
        <SidebarAction icon="log-out-outline" label="Sign out" collapsed={collapsed} onPress={onSignOut} />
        <SidebarAction icon={collapsed ? 'chevron-forward' : 'chevron-back'} label={collapsed ? 'Expand sidebar' : 'Collapse'} collapsed={collapsed} onPress={onToggle} />
      </View>
    </View>
  </View>;
}

function SidebarLink({ item, collapsed, selected, badge, onPress }: { item: NavItem; collapsed: boolean; selected: boolean; badge: number; onPress: () => void }) {
  const { colors } = useAppTheme();
  const tint = selected ? colors.sidebarActiveText : colors.sidebarTextMuted;
  return <Pressable accessibilityRole="menuitem" accessibilityLabel={badge ? `${item.label}, ${badge} unread` : item.label} accessibilityState={{ selected }} onPress={onPress}
    style={(state) => { const { hovered, pressed } = state as Interaction; return [styles.link, collapsed && styles.linkCollapsed, webTransition, { backgroundColor: selected || hovered || pressed ? colors.sidebarActive : 'transparent' }]; }}>
    {selected ? <View style={[styles.indicator, { backgroundColor: colors.sidebarActiveText }]} /> : null}
    <Icon name={(selected ? item.icon.replace('-outline', '') : item.icon) as IconName} size={19} color={tint} />
    {collapsed ? null : <Text numberOfLines={1} style={[type.label, styles.flex, { color: selected ? colors.sidebarActiveText : colors.sidebarText, fontWeight: selected ? '700' : '500' }]}>{item.label}</Text>}
    {badge ? <View style={[styles.badge, collapsed && styles.badgeFloating, { backgroundColor: colors.danger }]}><Text style={[styles.badgeText, { color: colors.dangerText }]}>{badge > 99 ? '99+' : badge}</Text></View> : null}
  </Pressable>;
}

function SidebarAction({ icon, label, collapsed, onPress }: { icon: IconName; label: string; collapsed: boolean; onPress: () => void }) {
  const { colors } = useAppTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
    style={(state) => { const { hovered, pressed } = state as Interaction; return [styles.footerButton, webTransition, (hovered || pressed) && { backgroundColor: colors.sidebarActive }]; }}>
    <Icon name={icon} size={17} color={colors.sidebarTextMuted} />
    {collapsed ? null : <Text style={[type.caption, { color: colors.sidebarTextMuted, fontWeight: '600' }]}>{label}</Text>}
  </Pressable>;
}

function TabBar({ active, unread, bottomInset, onNavigate, onAdd, onMore, moreActive }: { active: NavKey | null; unread: number; bottomInset: number; onNavigate: (item: NavItem) => void; onAdd: () => void; onMore: () => void; moreActive: boolean }) {
  const { colors } = useAppTheme();
  const tabs = TAB_KEYS.map((key) => NAV_ITEMS.find((item) => item.key === key)!);
  const tab = (item: NavItem) => <TabButton key={item.key} label={item.shortLabel} icon={item.icon} selected={active === item.key} onPress={() => onNavigate(item)} />;
  return <View accessibilityRole="tablist" style={[styles.tabBar, { backgroundColor: colors.surface, borderTopColor: colors.border, paddingBottom: Math.max(bottomInset, space.xs), minHeight: layout.tabBarHeight + bottomInset }]}>
    {tab(tabs[0])}{tab(tabs[1])}
    <View style={styles.tabSlot}>
      <Pressable accessibilityRole="button" accessibilityLabel="Add a document" onPress={onAdd}
        style={({ pressed }) => [styles.tabAdd, { backgroundColor: colors.primary, opacity: pressed ? 0.88 : 1 }, elevation(colors, 2)]}>
        <Icon name="add" size={26} color={colors.primaryText} />
      </Pressable>
    </View>
    {tab(tabs[2])}
    <TabButton label="More" icon="menu-outline" selected={moreActive} onPress={onMore} badge={unread} />
  </View>;
}

function TabButton({ label, icon, selected, onPress, badge = 0 }: { label: string; icon: IconName; selected: boolean; onPress: () => void; badge?: number }) {
  const { colors } = useAppTheme();
  const tint = selected ? colors.primary : colors.textSubtle;
  return <Pressable accessibilityRole="tab" accessibilityLabel={badge ? `${label}, ${badge} unread notifications` : label} accessibilityState={{ selected }} onPress={onPress} style={styles.tab}>
    <View>
      <Icon name={(selected ? String(icon).replace('-outline', '') : icon) as IconName} size={22} color={tint} />
      {badge ? <View style={[styles.tabDot, { backgroundColor: colors.danger, borderColor: colors.surface }]} /> : null}
    </View>
    <Text numberOfLines={1} style={[styles.tabLabel, { color: tint, fontWeight: selected ? '700' : '500' }]}>{label}</Text>
  </Pressable>;
}

function MoreSheet({ visible, onClose, active, unread, identity, bottomInset, onNavigate, onSignOut }: {
  visible: boolean; onClose: () => void; active: NavKey | null; unread: number; identity: Identity; bottomInset: number; onNavigate: (item: NavItem) => void; onSignOut: () => void;
}) {
  const { colors } = useAppTheme();
  const { height } = useWindowDimensions();
  return <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
    <View style={styles.sheetRoot}>
      <Pressable accessibilityRole="button" accessibilityLabel="Close menu" style={[StyleSheet.absoluteFill, { backgroundColor: colors.shadow, opacity: 0.45 }]} onPress={onClose} />
      <View accessibilityViewIsModal style={[styles.sheet, { backgroundColor: colors.surface, borderColor: colors.border, maxHeight: height * 0.86, paddingBottom: space.lg + bottomInset }, elevation(colors, 3)]}>
        <View style={[styles.grabber, { backgroundColor: colors.borderStrong }]} />
        <View style={styles.sheetHead}>
          <ProfileAvatar avatarUrl={identity.avatarUrl} name={identity.name} email={identity.email} size={40} />
          <View style={styles.flex}>
            <Text numberOfLines={1} style={[type.heading, { color: colors.text }]}>{identity.name ?? 'Your account'}</Text>
            {identity.email ? <Text numberOfLines={1} style={[type.caption, { color: colors.textMuted }]}>{identity.email}</Text> : null}
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Close menu" onPress={onClose} style={styles.sheetClose}><Icon name="close" size={22} color={colors.textMuted} /></Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.sheetBody}>
          {NAV_GROUPS.map((group) => <View key={group.title} style={styles.sheetGroup}>
            <Text style={[type.overline, { color: colors.textSubtle, marginBottom: space.xs }]}>{group.title.toUpperCase()}</Text>
            <View style={styles.sheetGrid}>
              {group.items.map((item) => {
                const selected = active === item.key;
                const badge = item.key === 'notifications' ? unread : 0;
                return <Pressable key={item.key} accessibilityRole="button" accessibilityLabel={badge ? `${item.label}, ${badge} unread` : item.label} accessibilityState={{ selected }} onPress={() => onNavigate(item)}
                  style={({ pressed }) => [styles.sheetItem, { backgroundColor: selected ? colors.primarySoft : pressed ? colors.surfaceMuted : colors.background, borderColor: selected ? colors.primary : colors.border }]}>
                  <Icon name={item.icon} size={20} color={selected ? colors.primary : colors.textMuted} />
                  <Text numberOfLines={1} style={[type.label, styles.flex, { color: selected ? colors.primary : colors.text }]}>{item.label}</Text>
                  {badge ? <View style={[styles.badge, { backgroundColor: colors.danger }]}><Text style={[styles.badgeText, { color: colors.dangerText }]}>{badge > 99 ? '99+' : badge}</Text></View> : null}
                </Pressable>;
              })}
            </View>
          </View>)}
          <Pressable accessibilityRole="button" accessibilityLabel="Sign out" onPress={onSignOut} style={({ pressed }) => [styles.sheetSignOut, { borderColor: colors.border, backgroundColor: pressed ? colors.dangerSoft : 'transparent' }]}>
            <Icon name="log-out-outline" size={19} color={colors.danger} />
            <Text style={[type.label, { color: colors.danger }]}>Sign out</Text>
          </Pressable>
        </ScrollView>
      </View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  shell: { flex: 1 },
  row: { flexDirection: 'row' },
  main: { flex: 1, minWidth: 0 },
  flex: { flex: 1, minWidth: 0 },
  centered: { justifyContent: 'center', alignItems: 'center' },
  sidebar: { borderRightWidth: 1, paddingHorizontal: space.md, overflow: 'hidden' },
  sidebarTop: { paddingHorizontal: space.xs, marginBottom: space.xl },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  logo: { width: 36, height: 36, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  brand: { fontSize: 16, lineHeight: 20, fontWeight: '800', letterSpacing: 0.2 },
  addButton: { minHeight: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, borderRadius: radius.md, marginBottom: space.lg },
  addCollapsed: { width: 44, alignSelf: 'center' },
  navScroll: { paddingBottom: space.md },
  group: { marginBottom: space.md },
  groupTitle: { paddingHorizontal: space.md, marginBottom: space.xs },
  groupRule: { height: 1, marginHorizontal: space.md, marginBottom: space.sm },
  link: { minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, borderRadius: radius.md, marginBottom: 2 },
  linkCollapsed: { justifyContent: 'center', paddingHorizontal: 0 },
  indicator: { position: 'absolute', left: -space.md, top: 8, bottom: 8, width: 3, borderTopRightRadius: 3, borderBottomRightRadius: 3 },
  badge: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, alignItems: 'center', justifyContent: 'center' },
  badgeFloating: { position: 'absolute', top: 2, right: 6, minWidth: 16, height: 16, borderRadius: 8 },
  badgeText: { fontSize: 10, fontWeight: '800' },
  sidebarFooter: { borderTopWidth: 1, paddingTop: space.md, gap: space.sm },
  profile: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.sm, borderRadius: radius.md },
  footerActions: { flexDirection: 'row', justifyContent: 'space-between' },
  footerCollapsed: { flexDirection: 'column', alignItems: 'center' },
  footerButton: { minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.sm, borderRadius: radius.sm },
  tabBar: { flexDirection: 'row', alignItems: 'stretch', borderTopWidth: 1, paddingTop: space.xs },
  tab: { flex: 1, minHeight: 50, alignItems: 'center', justifyContent: 'center', gap: 3 },
  tabLabel: { fontSize: 11, lineHeight: 14 },
  tabDot: { position: 'absolute', top: -1, right: -3, width: 9, height: 9, borderRadius: 5, borderWidth: 1.5 },
  tabSlot: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  tabAdd: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  sheetRoot: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, borderWidth: 1, paddingHorizontal: space.lg, width: '100%', maxWidth: 640, alignSelf: 'center' },
  grabber: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginTop: space.sm, marginBottom: space.md },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginBottom: space.md },
  sheetClose: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  sheetBody: { paddingBottom: space.sm },
  sheetGroup: { marginBottom: space.lg },
  sheetGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  sheetItem: { flexGrow: 1, flexBasis: 150, minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, borderRadius: radius.md, borderWidth: 1 },
  sheetSignOut: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, borderRadius: radius.md, borderWidth: 1 },
});
