import { usePathname } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions, type PressableStateCallbackType } from 'react-native';

import { ADMIN_SECTIONS, activeAdminSection, adminLayoutMode, type AdminSection } from '@/lib/admin/model';
import { useAuth } from '@/lib/auth/auth-provider';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { showMessage } from '@/lib/platform/feedback';
import { signOut } from '@/lib/supabase/auth';
import { getAccountProfile } from '@/lib/supabase/services/profile';
import { useAppTheme } from '@/lib/settings/theme';
import { radius, space, type, webTransition } from '@/lib/ui/tokens';
import { ProfileAvatar } from '../settings-ui';
import { Icon, type IconName } from '../ui';

type Interaction = PressableStateCallbackType & { hovered?: boolean };
const SIDEBAR_WIDTH = 256;

/**
 * Chrome for the web admin console. Separate from the user app shell: its own sidebar (desktop) or
 * top bar with section tabs (tablet and narrower), the admin's identity, sign-out and a way back to
 * the regular app. Rendered only after AdminGate has confirmed the admin role with the server.
 */
export function AdminShell({ children }: { children: ReactNode }) {
  const { colors } = useAppTheme();
  const { width } = useWindowDimensions();
  const { session } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const active = activeAdminSection(pathname);
  const mode = adminLayoutMode(width);
  const [name, setName] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void getAccountProfile().then((result) => { if (alive && result.data) setName(result.data.profile.full_name); });
    return () => { alive = false; };
  }, [session?.user.id]);

  const identity = { name, email: session?.user.email ?? null };
  const go = (item: AdminSection) => router.push(item.href);
  const backToApp = () => router.replace('/(app)');
  const handleSignOut = async () => {
    try {
      const result = await signOut();
      if (result.error) showMessage('Could not sign out', result.error);
    } catch (cause) {
      showMessage('Could not sign out', cause instanceof Error ? cause.message : 'Please try again.');
    }
  };

  if (mode === 'sidebar') {
    return <View style={[styles.row, { backgroundColor: colors.background }]}>
      <View accessibilityRole="navigation" accessibilityLabel="Admin navigation" style={[styles.sidebar, { width: SIDEBAR_WIDTH, backgroundColor: colors.sidebar, borderRightColor: colors.sidebarBorder }]}>
        <AdminBrand />
        <ScrollView style={styles.flex} contentContainerStyle={styles.nav} showsVerticalScrollIndicator={false}>
          <Text style={[type.overline, styles.groupTitle, { color: colors.sidebarTextMuted }]}>CONSOLE</Text>
          {ADMIN_SECTIONS.map((item) => <SidebarLink key={item.key} item={item} selected={active === item.key} onPress={() => go(item)} />)}
        </ScrollView>
        <View style={[styles.footer, { borderTopColor: colors.sidebarBorder }]}>
          <View style={styles.identity}>
            <ProfileAvatar avatarUrl={null} name={identity.name} email={identity.email} size={34} />
            <View style={styles.flex}>
              <Text numberOfLines={1} style={[type.label, { color: colors.sidebarText }]}>{identity.name ?? 'Administrator'}</Text>
              {identity.email ? <Text numberOfLines={1} style={[type.caption, { color: colors.sidebarTextMuted }]}>{identity.email}</Text> : null}
            </View>
          </View>
          <View style={styles.footerActions}>
            <FooterAction icon="arrow-back-outline" label="Back to app" onPress={backToApp} />
            <FooterAction icon="log-out-outline" label="Sign out" onPress={() => void handleSignOut()} />
          </View>
        </View>
      </View>
      <View style={styles.flex}>{children}</View>
    </View>;
  }

  return <View style={[styles.flex, { backgroundColor: colors.background }]}>
    <View style={[styles.topBar, { backgroundColor: colors.sidebar, borderBottomColor: colors.sidebarBorder }]}>
      <View style={styles.topRow}>
        <AdminBrand compact />
        <View style={styles.topActions}>
          <FooterAction icon="arrow-back-outline" label="App" onPress={backToApp} />
          <FooterAction icon="log-out-outline" label="Sign out" onPress={() => void handleSignOut()} />
        </View>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist" contentContainerStyle={styles.tabs}>
        {ADMIN_SECTIONS.map((item) => <TopTab key={item.key} item={item} selected={active === item.key} onPress={() => go(item)} />)}
      </ScrollView>
    </View>
    <View style={styles.flex}>{children}</View>
  </View>;
}

function AdminBrand({ compact = false }: { compact?: boolean }) {
  const { colors } = useAppTheme();
  return <View style={[styles.brandRow, compact && styles.brandCompact]}>
    <View style={[styles.logo, { backgroundColor: colors.sidebarActive }]}><Icon name="shield-half" size={18} color={colors.sidebarActiveText} /></View>
    <View style={styles.flex}>
      <Text style={[styles.brand, { color: colors.sidebarText }]}>LifeLedger Admin</Text>
      {compact ? null : <Text style={[type.caption, { color: colors.sidebarTextMuted }]}>Operations console</Text>}
    </View>
  </View>;
}

function SidebarLink({ item, selected, onPress }: { item: AdminSection; selected: boolean; onPress: () => void }) {
  const { colors } = useAppTheme();
  const tint = selected ? colors.sidebarActiveText : colors.sidebarTextMuted;
  return <Pressable accessibilityRole="menuitem" accessibilityLabel={item.label} accessibilityState={{ selected }} onPress={onPress}
    style={(state) => { const { hovered, pressed } = state as Interaction; return [styles.link, webTransition, { backgroundColor: selected || hovered || pressed ? colors.sidebarActive : 'transparent' }]; }}>
    {selected ? <View style={[styles.indicator, { backgroundColor: colors.sidebarActiveText }]} /> : null}
    <Icon name={(selected ? item.icon.replace('-outline', '') : item.icon) as IconName} size={19} color={tint} />
    <Text numberOfLines={1} style={[type.label, styles.flex, { color: selected ? colors.sidebarActiveText : colors.sidebarText, fontWeight: selected ? '700' : '500' }]}>{item.label}</Text>
  </Pressable>;
}

function TopTab({ item, selected, onPress }: { item: AdminSection; selected: boolean; onPress: () => void }) {
  const { colors } = useAppTheme();
  return <Pressable accessibilityRole="tab" accessibilityLabel={item.label} accessibilityState={{ selected }} onPress={onPress}
    style={(state) => { const { hovered, pressed } = state as Interaction; return [styles.tab, webTransition, { backgroundColor: selected || hovered || pressed ? colors.sidebarActive : 'transparent' }]; }}>
    <Icon name={item.icon as IconName} size={16} color={selected ? colors.sidebarActiveText : colors.sidebarTextMuted} />
    <Text style={[type.caption, { color: selected ? colors.sidebarActiveText : colors.sidebarText, fontWeight: selected ? '700' : '600' }]}>{item.label}</Text>
  </Pressable>;
}

function FooterAction({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const { colors } = useAppTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
    style={(state) => { const { hovered, pressed } = state as Interaction; return [styles.footerButton, webTransition, (hovered || pressed) && { backgroundColor: colors.sidebarActive }]; }}>
    <Icon name={icon} size={17} color={colors.sidebarTextMuted} />
    <Text style={[type.caption, { color: colors.sidebarTextMuted, fontWeight: '600' }]}>{label}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  row: { flex: 1, flexDirection: 'row' },
  sidebar: { borderRightWidth: StyleSheet.hairlineWidth, paddingTop: space.xl, paddingBottom: space.lg },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, marginBottom: space.lg },
  brandCompact: { paddingHorizontal: 0, marginBottom: 0, flexShrink: 1 },
  logo: { width: 36, height: 36, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  brand: { fontSize: 16, fontWeight: '800', letterSpacing: -0.2 },
  nav: { paddingHorizontal: space.md, paddingBottom: space.lg },
  groupTitle: { paddingHorizontal: space.md, marginTop: space.sm, marginBottom: space.sm },
  link: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, paddingVertical: 10, borderRadius: radius.md, marginBottom: 2, position: 'relative' },
  indicator: { position: 'absolute', left: -space.md, top: 8, bottom: 8, width: 3, borderTopRightRadius: 3, borderBottomRightRadius: 3 },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.md, paddingHorizontal: space.md, gap: space.sm },
  identity: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.sm },
  footerActions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  footerButton: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.sm, paddingVertical: space.sm, borderRadius: radius.sm },
  topBar: { borderBottomWidth: StyleSheet.hairlineWidth, paddingTop: space.md, paddingHorizontal: space.lg, gap: space.sm },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  topActions: { flexDirection: 'row', gap: space.xs },
  tabs: { gap: space.xs, paddingBottom: space.sm },
  tab: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.pill },
});
