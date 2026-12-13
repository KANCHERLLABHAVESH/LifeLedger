import { useEffect, useState, type ReactNode } from 'react';
import { Image, StyleSheet, Text, View, type TextInputProps } from 'react-native';

import { initialsFor } from '@/lib/settings/model';
import { useAppTheme } from '@/lib/settings/theme';
import { getAvatarDisplayUrl } from '@/lib/supabase/services/profile';
import { radius, space, type } from '@/lib/ui/tokens';
import { Button, Card, Chip, Field, Icon, Notice, type ButtonVariant, type IconName } from './ui';

export function SettingsSection({ title, description, children, icon }: { title: string; description?: string; children: ReactNode; icon?: IconName }) {
  const { colors } = useAppTheme();
  return <Card style={styles.section}>
    <View style={styles.sectionHead}>
      {icon ? <View style={[styles.sectionIcon, { backgroundColor: colors.primarySoft }]}><Icon name={icon} size={16} color={colors.primary} /></View> : null}
      <View style={styles.flex}>
        <Text accessibilityRole="header" style={[type.heading, { color: colors.text }]}>{title}</Text>
        {description ? <Text style={[type.caption, styles.help, { color: colors.textMuted }]}>{description}</Text> : null}
      </View>
    </View>
    <View style={styles.sectionBody}>{children}</View>
  </Card>;
}

export function InfoRow({ label, value }: { label: string; value: string }) {
  const { colors } = useAppTheme();
  return <View style={[styles.infoRow, { borderBottomColor: colors.border }]}>
    <Text style={[type.caption, styles.infoLabel, { color: colors.textMuted }]}>{label}</Text>
    <Text selectable style={[type.label, styles.infoValue, { color: colors.text }]}>{value}</Text>
  </View>;
}

type ButtonTone = 'primary' | 'secondary' | 'danger';
const BUTTON_VARIANT: Record<ButtonTone, ButtonVariant> = { primary: 'primary', secondary: 'ghost', danger: 'dangerGhost' };
export function SettingsButton({ label, onPress, tone = 'secondary', busy = false, disabled = false, accessibilityHint, icon }: { label: string; onPress: () => void; tone?: ButtonTone; busy?: boolean; disabled?: boolean; accessibilityHint?: string; icon?: IconName }) {
  return <Button label={label} onPress={onPress} variant={BUTTON_VARIANT[tone]} busy={busy} disabled={disabled} accessibilityHint={accessibilityHint} icon={icon} />;
}

export function ChoiceChip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return <Chip role="radio" label={label} selected={selected} onPress={onPress} />;
}

export function SettingsField({ label, ...input }: { label: string } & TextInputProps) {
  return <Field label={label} {...input} style={styles.field} />;
}

export function StatusText({ message, tone }: { message: string | null; tone: 'error' | 'success' | 'info' }) {
  if (!message) return null;
  return <View accessibilityLiveRegion="polite" style={styles.status}><Notice tone={tone === 'error' ? 'danger' : tone} message={message} /></View>;
}

/** Shows the stored avatar (signed URL for private uploads) or the user's initials. */
export function ProfileAvatar({ avatarUrl, name, email, size = 72, version = 0 }: { avatarUrl: string | null; name: string | null; email: string | null; size?: number; version?: number }) {
  const { colors } = useAppTheme();
  const [uri, setUri] = useState<string | null>(null);
  // Remember which URL failed so a new photo (new signed URL) is tried again.
  const [brokenUri, setBrokenUri] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void getAvatarDisplayUrl(avatarUrl).then((result) => { if (active) setUri(result.data ?? null); });
    return () => { active = false; };
  }, [avatarUrl, version]);
  const dimension = { width: size, height: size, borderRadius: size / 2 };
  if (uri && uri !== brokenUri) return <Image accessibilityLabel="Profile photo" source={{ uri }} onError={() => setBrokenUri(uri)} style={[dimension, { backgroundColor: colors.surfaceMuted }]} />;
  return <View accessibilityLabel="Profile initials" style={[dimension, styles.initials, { backgroundColor: colors.primarySoft }]}>
    <Text style={{ color: colors.primary, fontSize: size * 0.34, fontWeight: '700' }}>{initialsFor(name, email)}</Text>
  </View>;
}

export function useScreenColors() {
  return useAppTheme().colors;
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  section: { marginTop: space.lg },
  sectionHead: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  sectionIcon: { width: 32, height: 32, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  help: { marginTop: space.xxs },
  sectionBody: { marginTop: space.md, gap: space.sm },
  infoRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: space.md, paddingVertical: space.sm + 2, borderBottomWidth: StyleSheet.hairlineWidth },
  infoLabel: { fontWeight: '600' },
  infoValue: { flexShrink: 1, textAlign: 'right' },
  field: { marginTop: space.xs },
  status: { marginTop: space.xs },
  initials: { alignItems: 'center', justifyContent: 'center' },
});
