/**
 * LifeLedger design-system primitives. Screens compose these instead of hand-rolling headers, buttons,
 * chips, cards and loading/empty/error states, so every screen shares spacing, type, radius and colour.
 * Colours always come from the active palette (see lib/settings/theme.tsx); sizes from lib/ui/tokens.ts.
 */
import Ionicons from '@expo/vector-icons/Ionicons';
import { createContext, useCallback, useContext, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions,
  type PressableStateCallbackType, type StyleProp, type TextInputProps, type TextProps, type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { confirmAction } from '@/lib/platform/feedback';
import { useAppTheme, type AppPalette } from '@/lib/settings/theme';
import type { StatusMeta } from '@/lib/ui/status';
import { elevation, layout, pagePadding, radius, space, type, webTransition, withAlpha } from '@/lib/ui/tokens';

export type IconName = ComponentProps<typeof Ionicons>['name'];
type InteractionState = PressableStateCallbackType & { hovered?: boolean; focused?: boolean };

export function Icon({ name, size = 18, color }: { name: IconName; size?: number; color?: string }) {
  const { colors } = useAppTheme();
  return <Ionicons name={name} size={size} color={color ?? colors.textMuted} accessibilityElementsHidden importantForAccessibility="no" />;
}

/** Horizontal padding and max width for scrollable page content. */
export function usePageLayout(maxWidth: number = layout.contentMaxWidth) {
  const { width } = useWindowDimensions();
  const padding = pagePadding(width);
  return {
    width,
    isTablet: width >= layout.tabletBreakpoint,
    isDesktop: width >= 1100,
    contentStyle: { width: '100%', maxWidth: maxWidth + padding * 2, alignSelf: 'center', paddingHorizontal: padding, paddingTop: width >= layout.tabletBreakpoint ? 28 : 18, paddingBottom: 48 } as ViewStyle,
  };
}

export function PageHeader({ eyebrow, title, subtitle, actions, icon }: { eyebrow?: string; title: string; subtitle?: string; actions?: ReactNode; icon?: IconName }) {
  const { colors } = useAppTheme();
  const { isTablet } = usePageLayout();
  return <View style={[styles.header, isTablet && styles.headerWide]}>
    <View style={styles.headerCopy}>
      {eyebrow ? <Text style={[type.overline, { color: colors.primary }]}>{eyebrow.toUpperCase()}</Text> : null}
      <View style={styles.headerTitleRow}>
        {icon ? <View style={[styles.headerIcon, { backgroundColor: colors.primarySoft }]}><Icon name={icon} size={20} color={colors.primary} /></View> : null}
        <Text accessibilityRole="header" style={[isTablet ? type.display : type.title, { color: colors.text, flexShrink: 1 }]}>{title}</Text>
      </View>
      {subtitle ? <Text style={[type.body, styles.headerSubtitle, { color: colors.textMuted }]}>{subtitle}</Text> : null}
    </View>
    {actions ? <View style={[styles.headerActions, isTablet && styles.headerActionsWide]}>{actions}</View> : null}
  </View>;
}

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'dangerGhost';
export function Button({ label, onPress, variant = 'primary', icon, busy = false, disabled = false, size = 'md', fullWidth = false, accessibilityLabel, accessibilityHint, style }: {
  label: string; onPress: () => void; variant?: ButtonVariant; icon?: IconName; busy?: boolean; disabled?: boolean;
  size?: 'sm' | 'md'; fullWidth?: boolean; accessibilityLabel?: string; accessibilityHint?: string; style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useAppTheme();
  const tones = buttonTones(colors)[variant];
  const inactive = disabled || busy;
  const muted = disabled && !busy;
  const foreground = muted ? colors.disabledText : tones.foreground;
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} accessibilityHint={accessibilityHint} accessibilityState={{ disabled: inactive, busy }} disabled={inactive} onPress={onPress}
    style={(state) => {
      const { pressed, hovered, focused } = state as InteractionState;
      return [styles.button, size === 'sm' && styles.buttonSmall, fullWidth && styles.fullWidth, webTransition,
        { backgroundColor: muted ? colors.disabled : hovered || pressed ? tones.hover : tones.background, borderColor: focused ? colors.primary : tones.border },
        pressed && styles.pressed, busy && styles.busy, style];
    }}>
    {busy ? <ActivityIndicator size="small" color={foreground} /> : <>
      {icon ? <Icon name={icon} size={size === 'sm' ? 15 : 17} color={foreground} /> : null}
      <Text numberOfLines={1} style={[size === 'sm' ? type.caption : type.label, { color: foreground, fontWeight: '700' }]}>{label}</Text>
    </>}
  </Pressable>;
}

function buttonTones(colors: AppPalette): Record<ButtonVariant, { background: string; hover: string; foreground: string; border: string }> {
  return {
    primary: { background: colors.primary, hover: colors.link, foreground: colors.primaryText, border: colors.primary },
    secondary: { background: colors.surface, hover: colors.surfaceMuted, foreground: colors.text, border: colors.borderStrong },
    ghost: { background: colors.primarySoft, hover: colors.primarySoft, foreground: colors.primary, border: colors.primarySoft },
    danger: { background: colors.danger, hover: colors.danger, foreground: colors.dangerText, border: colors.danger },
    dangerGhost: { background: colors.dangerSoft, hover: colors.dangerSoft, foreground: colors.danger, border: colors.dangerSoft },
  };
}

/** Small icon-only button with a required accessible label. */
export function IconButton({ icon, label, onPress, badge, tone = 'default' }: { icon: IconName; label: string; onPress: () => void; badge?: number; tone?: 'default' | 'onSidebar' }) {
  const { colors } = useAppTheme();
  const color = tone === 'onSidebar' ? colors.sidebarTextMuted : colors.textMuted;
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
    style={(state) => { const { hovered, pressed } = state as InteractionState; return [styles.iconButton, webTransition, (hovered || pressed) && { backgroundColor: tone === 'onSidebar' ? colors.sidebarActive : colors.surfaceMuted }]; }}>
    <Icon name={icon} size={20} color={color} />
    {badge ? <View style={[styles.iconBadge, { backgroundColor: colors.danger }]}><Text style={[styles.iconBadgeText, { color: colors.dangerText }]}>{badge > 99 ? '99+' : badge}</Text></View> : null}
  </Pressable>;
}

export function Card({ children, style, padded = true, onPress, accessibilityLabel }: { children: ReactNode; style?: StyleProp<ViewStyle>; padded?: boolean; onPress?: () => void; accessibilityLabel?: string }) {
  const { colors } = useAppTheme();
  const base = [styles.card, padded && styles.cardPadded, { backgroundColor: colors.surface, borderColor: colors.border }, elevation(colors, 1)];
  if (!onPress) return <View style={[...base, style]}>{children}</View>;
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress}
    style={(state) => { const { hovered, pressed } = state as InteractionState; return [...base, webTransition, (hovered || pressed) && { borderColor: colors.borderStrong }, pressed && styles.pressed, style]; }}>{children}</Pressable>;
}

/** Card with a header row (title, optional description and action). */
export function Section({ title, description, action, onAction, children, style, icon }: { title: string; description?: string; action?: string; onAction?: () => void; children: ReactNode; style?: StyleProp<ViewStyle>; icon?: IconName }) {
  const { colors } = useAppTheme();
  return <Card style={style}>
    <View style={styles.sectionHead}>
      {icon ? <Icon name={icon} size={18} color={colors.primary} /> : null}
      <View style={styles.flex}>
        <Text accessibilityRole="header" style={[type.heading, { color: colors.text }]}>{title}</Text>
        {description ? <Text style={[type.caption, { color: colors.textMuted, marginTop: 2 }]}>{description}</Text> : null}
      </View>
      {action && onAction ? <LinkButton label={action} onPress={onAction} /> : null}
    </View>
    {children}
  </Card>;
}

export function LinkButton({ label, onPress, icon = 'chevron-forward' }: { label: string; onPress: () => void; icon?: IconName | null }) {
  const { colors } = useAppTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={(state) => [styles.linkButton, (state as InteractionState).hovered && styles.linkHover]}>
    <Text style={[type.caption, { color: colors.primary, fontWeight: '700' }]}>{label}</Text>
    {icon ? <Icon name={icon} size={14} color={colors.primary} /> : null}
  </Pressable>;
}

export type StatTone = 'primary' | 'warning' | 'danger' | 'info' | 'neutral';
export function StatCard({ label, value, hint, icon, tone = 'primary', onPress, accessibilityLabel, style }: { label: string; value: ReactNode; hint?: string; icon: IconName; tone?: StatTone; onPress?: () => void; accessibilityLabel?: string; style?: StyleProp<ViewStyle> }) {
  const { colors } = useAppTheme();
  const tint = toneColors(colors, tone);
  return <Card onPress={onPress} accessibilityLabel={accessibilityLabel} style={[styles.stat, style]}>
    <View style={styles.statTop}>
      <Text numberOfLines={1} style={[type.caption, styles.flex, { color: colors.textMuted, fontWeight: '600' }]}>{label}</Text>
      <View style={[styles.statIcon, { backgroundColor: tint.soft }]}><Icon name={icon} size={16} color={tint.strong} /></View>
    </View>
    {typeof value === 'string' || typeof value === 'number'
      ? <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.statValue, { color: colors.text }]}>{value}</Text>
      : value}
    {hint ? <Text numberOfLines={1} style={[type.caption, { color: colors.textSubtle }]}>{hint}</Text> : null}
  </Card>;
}

export function toneColors(colors: AppPalette, tone: StatTone | BadgeTone): { strong: string; soft: string } {
  switch (tone) {
    case 'warning': return { strong: colors.warning, soft: colors.warningSoft };
    case 'danger': return { strong: colors.danger, soft: colors.dangerSoft };
    case 'info': return { strong: colors.info, soft: colors.infoSoft };
    case 'neutral': return { strong: colors.textMuted, soft: colors.surfaceMuted };
    default: return { strong: colors.primary, soft: colors.primarySoft };
  }
}

export type BadgeTone = 'primary' | 'success' | 'warning' | 'danger' | 'info' | 'neutral';
export function Badge({ label, tone = 'neutral', icon }: { label: string; tone?: BadgeTone; icon?: IconName }) {
  const { colors } = useAppTheme();
  const tint = toneColors(colors, tone === 'success' ? 'primary' : tone);
  return <View style={[styles.badge, { backgroundColor: tint.soft }]}>
    {icon ? <Icon name={icon} size={12} color={tint.strong} /> : null}
    <Text numberOfLines={1} style={[styles.badgeText, { color: tint.strong }]}>{label}</Text>
  </View>;
}

export function Chip({ label, selected, onPress, icon, role = 'button' }: { label: string; selected: boolean; onPress: () => void; icon?: IconName; role?: 'button' | 'radio' }) {
  const { colors } = useAppTheme();
  return <Pressable accessibilityRole={role} accessibilityLabel={label} accessibilityState={role === 'radio' ? { checked: selected } : { selected }} onPress={onPress}
    style={(state) => { const { hovered, pressed } = state as InteractionState; return [styles.chip, webTransition, { backgroundColor: selected ? colors.primarySoft : hovered || pressed ? colors.surfaceMuted : colors.surface, borderColor: selected ? colors.primary : colors.border }]; }}>
    {icon ? <Icon name={icon} size={14} color={selected ? colors.primary : colors.textMuted} /> : null}
    <Text numberOfLines={1} style={[type.caption, { color: selected ? colors.primary : colors.textMuted, fontWeight: selected ? '700' : '600' }]}>{label}</Text>
  </Pressable>;
}

export function ChipRow({ children, label }: { children: ReactNode; label?: string }) {
  const { colors } = useAppTheme();
  return <View style={styles.chipBlock}>
    {label ? <Text style={[type.overline, { color: colors.textSubtle, marginBottom: space.xs }]}>{label.toUpperCase()}</Text> : null}
    <View style={styles.chipRow}>{children}</View>
  </View>;
}

export function SearchField({ value, onChangeText, placeholder, accessibilityLabel, onSubmitEditing, autoFocus }: { value: string; onChangeText: (value: string) => void; placeholder: string; accessibilityLabel: string; onSubmitEditing?: () => void; autoFocus?: boolean }) {
  const { colors } = useAppTheme();
  return <View style={[styles.search, { backgroundColor: colors.inputBackground, borderColor: colors.inputBorder }]}>
    <Icon name="search" size={17} color={colors.textSubtle} />
    <TextInput accessibilityLabel={accessibilityLabel} value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={colors.textSubtle}
      onSubmitEditing={onSubmitEditing} autoFocus={autoFocus} autoCapitalize="none" autoCorrect={false} returnKeyType="search" style={[styles.searchInput, type.body, { color: colors.text }]} />
    {value ? <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => onChangeText('')} style={styles.searchClear}><Icon name="close-circle" size={18} color={colors.textSubtle} /></Pressable> : null}
  </View>;
}

/** Labelled text input in the shared style. */
export function Field({ label, hint, error, style, ...input }: { label: string; hint?: string; error?: string | null } & TextInputProps) {
  const { colors } = useAppTheme();
  return <View style={[styles.field, style as StyleProp<ViewStyle>]}>
    <Text style={[type.caption, { color: colors.textMuted, fontWeight: '700', marginBottom: space.xs }]}>{label}</Text>
    <TextInput accessibilityLabel={label} placeholderTextColor={colors.textSubtle} {...input}
      style={[styles.input, type.body, { color: colors.text, backgroundColor: colors.inputBackground, borderColor: error ? colors.danger : colors.inputBorder }, input.multiline && styles.inputMultiline]} />
    {error ? <Text accessibilityRole="alert" style={[type.caption, { color: colors.danger, marginTop: space.xs }]}>{error}</Text>
      : hint ? <Text style={[type.caption, { color: colors.textSubtle, marginTop: space.xs }]}>{hint}</Text> : null}
  </View>;
}

export type StateKind = 'loading' | 'empty' | 'error';
/** Loading, empty and error placeholder with an optional action. */
export function StateView({ kind, title, message, icon, actionLabel, onAction, secondaryLabel, onSecondary, compact = false }: {
  kind: StateKind; title?: string; message?: string | null; icon?: IconName; actionLabel?: string; onAction?: () => void;
  secondaryLabel?: string; onSecondary?: () => void; compact?: boolean;
}) {
  const { colors } = useAppTheme();
  const tint = kind === 'error' ? toneColors(colors, 'danger') : toneColors(colors, 'primary');
  const glyph = icon ?? (kind === 'error' ? 'alert-circle-outline' : 'file-tray-outline');
  return <View accessibilityLiveRegion="polite" accessibilityRole={kind === 'error' ? 'alert' : undefined} style={[styles.state, compact && styles.stateCompact]}>
    {kind === 'loading' ? <ActivityIndicator color={colors.primary} />
      : <View style={[styles.stateIcon, { backgroundColor: tint.soft }]}><Icon name={glyph} size={compact ? 20 : 26} color={tint.strong} /></View>}
    {title ? <Text style={[type.heading, styles.center, { color: colors.text }]}>{title}</Text> : null}
    {message ? <Text style={[type.body, styles.center, styles.stateMessage, { color: colors.textMuted }]}>{message}</Text> : null}
    {(actionLabel && onAction) || (secondaryLabel && onSecondary) ? <View style={styles.stateActions}>
      {actionLabel && onAction ? <Button label={actionLabel} onPress={onAction} icon={kind === 'error' ? 'refresh' : undefined} /> : null}
      {secondaryLabel && onSecondary ? <Button label={secondaryLabel} onPress={onSecondary} variant="secondary" /> : null}
    </View> : null}
  </View>;
}

/** Inline banner for non-blocking messages (e.g. "refresh failed"). */
export function Notice({ tone, message, actionLabel, onAction, icon }: { tone: 'info' | 'warning' | 'danger' | 'success'; message: string; actionLabel?: string; onAction?: () => void; icon?: IconName }) {
  const { colors } = useAppTheme();
  const tint = toneColors(colors, tone === 'success' ? 'primary' : tone);
  const glyph = icon ?? (tone === 'danger' ? 'alert-circle' : tone === 'warning' ? 'warning' : tone === 'success' ? 'checkmark-circle' : 'information-circle');
  return <View accessibilityRole={tone === 'danger' ? 'alert' : undefined} style={[styles.notice, { backgroundColor: tint.soft }]}>
    <Icon name={glyph} size={18} color={tint.strong} />
    <Text style={[type.caption, styles.flex, { color: tint.strong }]}>{message}</Text>
    {actionLabel && onAction ? <Pressable accessibilityRole="button" onPress={onAction} style={styles.noticeAction}><Text style={[type.caption, { color: tint.strong, fontWeight: '700' }]}>{actionLabel}</Text></Pressable> : null}
  </View>;
}

/** Pressable list row with leading icon tile, title, metadata and trailing content. */
export function ListRow({ title, meta, icon, iconTone = 'primary', trailing, onPress, accessibilityLabel, first = false, children }: {
  title: string; meta?: string | null; icon?: IconName; iconTone?: StatTone; trailing?: ReactNode; onPress?: () => void; accessibilityLabel?: string; first?: boolean; children?: ReactNode;
}) {
  const { colors } = useAppTheme();
  const tint = toneColors(colors, iconTone);
  const body = <>
    {icon ? <View style={[styles.rowIcon, { backgroundColor: tint.soft }]}><Icon name={icon} size={18} color={tint.strong} /></View> : null}
    <View style={styles.rowMain}>
      <Text numberOfLines={1} style={[type.label, { color: colors.text }]}>{title}</Text>
      {meta ? <Text numberOfLines={1} style={[type.caption, { color: colors.textMuted, marginTop: 2 }]}>{meta}</Text> : null}
      {children}
    </View>
    {trailing}
    {onPress ? <Icon name="chevron-forward" size={16} color={colors.textSubtle} /> : null}
  </>;
  const border = { borderTopWidth: first ? 0 : StyleSheet.hairlineWidth, borderTopColor: colors.border };
  if (!onPress) return <View style={[styles.row, border]}>{body}</View>;
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? title} onPress={onPress}
    style={(state) => { const { hovered, pressed } = state as InteractionState; return [styles.row, border, webTransition, (hovered || pressed) && { backgroundColor: colors.surfaceMuted }]; }}>{body}</Pressable>;
}

export function Divider() {
  const { colors } = useAppTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginVertical: space.md }} />;
}

/** Responsive grid: children wrap into `columns` equal columns at the given breakpoints. */
export function Grid({ children, min = 220, gap = space.md }: { children: ReactNode; min?: number; gap?: number }) {
  return <View style={[styles.grid, { gap }]}>{Array.isArray(children) ? children.map((child, index) => <View key={index} style={{ flexGrow: 1, flexBasis: min, minWidth: Math.min(min, 150) }}>{child}</View>) : <View style={{ flexGrow: 1, flexBasis: min }}>{children}</View>}</View>;
}

/** Badge for display metadata from lib/ui/status.ts. */
export function StatusBadge({ meta }: { meta: StatusMeta }) {
  return <Badge label={meta.label} tone={meta.tone} icon={meta.icon as IconName} />;
}

/** Placeholder rows shown while a list loads. */
export function SkeletonList({ rows = 3, label = 'Loading' }: { rows?: number; label?: string }) {
  const { colors } = useAppTheme();
  return <View accessibilityLabel={label} accessibilityRole="progressbar" style={styles.skeletonList}>
    {Array.from({ length: rows }, (_, index) => <View key={index} style={[styles.skeletonRow, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <View style={[styles.skeletonTile, { backgroundColor: colors.surfaceMuted }]} />
      <View style={styles.flex}>
        <View style={[styles.skeletonLine, { backgroundColor: colors.surfaceMuted, width: '60%' }]} />
        <View style={[styles.skeletonLine, { backgroundColor: colors.surfaceMuted, width: '35%', marginTop: space.sm }]} />
      </View>
    </View>)}
  </View>;
}

/** Labelled on/off switch row; drawn in-app so it looks the same on Android, iOS and web. */
export function ToggleRow({ label, detail, value, onPress, first = false }: { label: string; detail?: string; value: boolean; onPress: () => void; first?: boolean }) {
  const { colors } = useAppTheme();
  return <Pressable accessibilityRole="switch" accessibilityLabel={label} accessibilityState={{ checked: value }} onPress={onPress}
    style={[styles.toggle, { borderTopWidth: first ? 0 : StyleSheet.hairlineWidth, borderTopColor: colors.border }]}>
    <View style={styles.flex}>
      <Text style={[type.label, { color: colors.text }]}>{label}</Text>
      {detail ? <Text style={[type.caption, { color: colors.textMuted, marginTop: 2 }]}>{detail}</Text> : null}
    </View>
    <View style={[styles.switchTrack, webTransition, { backgroundColor: value ? colors.primary : colors.borderStrong }]}>
      <View style={[styles.switchKnob, { backgroundColor: colors.surface, alignSelf: value ? 'flex-end' : 'flex-start' }, elevation(colors, 1)]} />
    </View>
  </Pressable>;
}

/** Brand mark used on the sidebar and authentication screens. */
export function BrandMark({ size = 40, onDark = false }: { size?: number; onDark?: boolean }) {
  const { colors } = useAppTheme();
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size, borderRadius: size * 0.28, alignItems: 'center', justifyContent: 'center', backgroundColor: onDark ? colors.sidebarActive : colors.primarySoft }}>
    <Icon name="shield-checkmark" size={size * 0.5} color={onDark ? colors.sidebarActiveText : colors.primary} />
  </View>;
}

const AUTH_POINTS: { icon: IconName; text: string }[] = [
  { icon: 'document-lock-outline', text: 'Invoices, receipts and warranty cards stored privately' },
  { icon: 'scan-outline', text: 'Text recognised on your device — no paid OCR services' },
  { icon: 'notifications-outline', text: 'Reminders before warranty coverage ends' },
];

/** Centred card layout for sign-in, recovery and callback screens; adds a brand panel on wide screens. */
export function AuthScreen({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  const { colors } = useAppTheme();
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  return <Screen>
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.authScroll, { padding: pagePadding(width) }]}>
        <View style={[styles.authFrame, wide && styles.authFrameWide, { borderColor: colors.border }, elevation(colors, wide ? 3 : 0)]}>
          {wide ? <View style={[styles.authBrand, { backgroundColor: colors.sidebar }]}>
            <View style={styles.authBrandHead}><BrandMark onDark /><Text style={[type.title, { color: colors.sidebarText }]}>LifeLedger</Text></View>
            <Text style={[type.display, { color: colors.sidebarText, marginTop: space.xxxl }]}>Your important records, organised and protected.</Text>
            <View style={styles.authPoints}>{AUTH_POINTS.map((point) => <View key={point.text} style={styles.authPoint}>
              <View style={[styles.authPointIcon, { backgroundColor: colors.sidebarActive }]}><Icon name={point.icon} size={16} color={colors.sidebarActiveText} /></View>
              <Text style={[type.body, styles.flex, { color: colors.sidebarTextMuted }]}>{point.text}</Text>
            </View>)}</View>
          </View> : null}
          <View style={[styles.authForm, { backgroundColor: colors.surface }, !wide && [styles.authFormCard, { borderColor: colors.border }, elevation(colors, 2)]]}>
            {!wide ? <View style={styles.authBrandHead}><BrandMark /><Text style={[type.heading, { color: colors.text }]}>LifeLedger</Text></View> : null}
            <Text accessibilityRole="header" style={[type.title, { color: colors.text, marginTop: wide ? 0 : space.xl }]}>{title}</Text>
            {subtitle ? <Text style={[type.body, { color: colors.textMuted, marginTop: space.xs }]}>{subtitle}</Text> : null}
            <View style={styles.authBody}>{children}</View>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  </Screen>;
}

/** Typography in the shared scale. */
export function AppText({ variant = 'body', tone = 'default', style, children, ...rest }: { variant?: keyof typeof type; tone?: 'default' | 'muted' | 'subtle' | 'primary' | 'danger' | 'warning'; children: ReactNode } & TextProps) {
  const { colors } = useAppTheme();
  const color = { default: colors.text, muted: colors.textMuted, subtle: colors.textSubtle, primary: colors.primary, danger: colors.danger, warning: colors.warning }[tone];
  return <Text {...rest} style={[type[variant], { color }, style]}>{children}</Text>;
}

/**
 * Page container. Headers are hidden app-wide, so this keeps content clear of the status bar / notch
 * (top safe area); the app shell owns the bottom inset (tab bar).
 */
export function Screen({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { colors } = useAppTheme();
  return <SafeAreaView edges={['top']} style={[styles.screen, { backgroundColor: colors.background }, style]}>{children}</SafeAreaView>;
}

/** Scrollable page with the shared max width, padding and optional pull-to-refresh. */
export function ScrollScreen({ children, maxWidth, refreshing, onRefresh, keyboard = false }: { children: ReactNode; maxWidth?: number; refreshing?: boolean; onRefresh?: () => void; keyboard?: boolean }) {
  const { colors } = useAppTheme();
  const { contentStyle } = usePageLayout(maxWidth);
  const scroll = <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={contentStyle}
    refreshControl={onRefresh ? <RefreshControl refreshing={Boolean(refreshing)} onRefresh={onRefresh} tintColor={colors.primary} colors={[colors.primary]} /> : undefined}>{children}</ScrollView>;
  return <Screen>{keyboard ? <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>{scroll}</KeyboardAvoidingView> : scroll}</Screen>;
}

/** "Back" affordance for detail and form screens. */
export function BackButton({ label = 'Back', onPress }: { label?: string; onPress: () => void }) {
  const { colors } = useAppTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={(state) => { const { hovered, pressed } = state as InteractionState; return [styles.back, webTransition, (hovered || pressed) && { backgroundColor: colors.surfaceMuted }]; }}>
    <Icon name="arrow-back" size={17} color={colors.textMuted} />
    <Text style={[type.label, { color: colors.textMuted }]}>{label}</Text>
  </Pressable>;
}

/** Label/value pair for detail screens. */
export function DetailRow({ label, value, first = false }: { label: string; value: ReactNode; first?: boolean }) {
  const { colors } = useAppTheme();
  return <View style={[styles.detail, { borderTopWidth: first ? 0 : StyleSheet.hairlineWidth, borderTopColor: colors.border }]}>
    <Text style={[type.caption, styles.detailLabel, { color: colors.textMuted }]}>{label}</Text>
    {typeof value === 'string' || typeof value === 'number' ? <Text selectable style={[type.label, styles.detailValue, { color: colors.text }]}>{value}</Text> : <View style={styles.detailValue}>{value}</View>}
  </View>;
}

export type DialogOptions = { title: string; message: string; confirmLabel?: string; cancelLabel?: string; destructive?: boolean };
const DialogContext = createContext<((options: DialogOptions) => Promise<boolean>) | null>(null);

/** Themed modal confirmation, used for destructive actions on every platform. */
export function DialogProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<(DialogOptions & { resolve: (value: boolean) => void }) | null>(null);
  const pending = useRef<((value: boolean) => void) | null>(null);
  const confirm = useCallback((options: DialogOptions) => new Promise<boolean>((resolve) => {
    pending.current?.(false);
    pending.current = resolve;
    setRequest({ ...options, resolve });
  }), []);
  const close = (value: boolean) => { request?.resolve(value); pending.current = null; setRequest(null); };
  return <DialogContext.Provider value={confirm}>
    {children}
    <ConfirmDialog visible={Boolean(request)} title={request?.title ?? ''} message={request?.message ?? ''} confirmLabel={request?.confirmLabel} cancelLabel={request?.cancelLabel}
      destructive={request?.destructive} onCancel={() => close(false)} onConfirm={() => close(true)} />
  </DialogContext.Provider>;
}

/** Returns a confirm() that shows the themed dialog, falling back to the platform dialog outside the provider. */
export function useConfirm(): (options: DialogOptions) => Promise<boolean> {
  const context = useContext(DialogContext);
  return context ?? ((options) => confirmAction(options.title, options.message, options.confirmLabel ?? 'Delete'));
}

export function ConfirmDialog({ visible, title, message, confirmLabel = 'Delete', cancelLabel = 'Cancel', destructive = true, onConfirm, onCancel }: {
  visible: boolean; title: string; message: string; confirmLabel?: string; cancelLabel?: string; destructive?: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  const { colors } = useAppTheme();
  return <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel} statusBarTranslucent>
    <View style={[styles.backdrop, { backgroundColor: withAlpha(colors.shadow, 0.55) }]}>
      <Pressable accessibilityLabel="Dismiss dialog" style={StyleSheet.absoluteFill} onPress={onCancel} />
      <View accessibilityViewIsModal accessibilityRole="alert" style={[styles.dialog, { backgroundColor: colors.surface, borderColor: colors.border }, elevation(colors, 3)]}>
        <View style={[styles.dialogIcon, { backgroundColor: destructive ? colors.dangerSoft : colors.primarySoft }]}>
          <Icon name={destructive ? 'trash-outline' : 'help-circle-outline'} size={20} color={destructive ? colors.danger : colors.primary} />
        </View>
        <Text style={[type.heading, { color: colors.text }]}>{title}</Text>
        <Text style={[type.body, { color: colors.textMuted }]}>{message}</Text>
        <View style={styles.dialogActions}>
          <Button label={cancelLabel} variant="secondary" onPress={onCancel} />
          <Button label={confirmLabel} variant={destructive ? 'danger' : 'primary'} onPress={onConfirm} />
        </View>
      </View>
    </View>
  </Modal>;
}

/** Determinate progress bar (0..1) or indeterminate when progress is null. */
export function ProgressBar({ progress, label }: { progress: number | null; label?: string }) {
  const { colors } = useAppTheme();
  const pct = progress === null ? null : Math.round(Math.min(1, Math.max(0, progress)) * 100);
  return <View accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={pct === null ? undefined : { min: 0, max: 100, now: pct }} style={styles.progressWrap}>
    {label ? <View style={styles.progressHead}><Text style={[type.caption, { color: colors.textMuted }]}>{label}</Text>{pct !== null ? <Text style={[type.caption, { color: colors.text, fontWeight: '700' }]}>{pct}%</Text> : null}</View> : null}
    <View style={[styles.progressTrack, { backgroundColor: colors.surfaceMuted }]}>
      <View style={[styles.progressFill, { backgroundColor: colors.primary, width: pct === null ? '35%' : `${pct}%` }]} />
    </View>
  </View>;
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  screen: { flex: 1 },
  back: { flexDirection: 'row', alignItems: 'center', gap: space.xs, alignSelf: 'flex-start', minHeight: 40, paddingHorizontal: space.sm, marginLeft: -space.sm, marginBottom: space.sm, borderRadius: radius.sm },
  detail: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: space.sm, paddingVertical: space.md },
  detailLabel: { minWidth: 120, fontWeight: '600' },
  detailValue: { flexShrink: 1, flexGrow: 1, textAlign: 'right', alignItems: 'flex-end' },
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl },
  dialog: { width: '100%', maxWidth: 420, borderRadius: radius.xl, borderWidth: 1, padding: space.xxl, gap: space.md },
  dialogIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  dialogActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.sm, marginTop: space.sm },
  authScroll: { flexGrow: 1, alignItems: 'center', justifyContent: 'center' },
  authFrame: { width: '100%', maxWidth: 440 },
  authFrameWide: { maxWidth: 980, flexDirection: 'row', borderRadius: radius.xl, borderWidth: 1, overflow: 'hidden' },
  authBrand: { flex: 1, padding: 40, justifyContent: 'flex-start' },
  authBrandHead: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  authPoints: { gap: space.lg, marginTop: space.xxxl },
  authPoint: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  authPointIcon: { width: 32, height: 32, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  authForm: { flex: 1, padding: 32, justifyContent: 'center' },
  authFormCard: { borderRadius: radius.xl, borderWidth: 1, padding: space.xxl },
  authBody: { marginTop: space.lg, gap: space.xs },
  toggle: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: space.lg, paddingVertical: space.md },
  switchTrack: { width: 44, height: 26, borderRadius: 13, padding: 3, justifyContent: 'center' },
  switchKnob: { width: 20, height: 20, borderRadius: 10 },
  skeletonList: { gap: space.sm },
  skeletonRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.lg, borderWidth: 1 },
  skeletonTile: { width: 38, height: 38, borderRadius: radius.md },
  skeletonLine: { height: 10, borderRadius: 5 },
  progressWrap: { gap: space.xs },
  progressHead: { flexDirection: 'row', justifyContent: 'space-between' },
  progressTrack: { height: 6, borderRadius: 3, overflow: 'hidden' },
  progressFill: { height: 6, borderRadius: 3 },
  center: { textAlign: 'center' },
  header: { gap: space.lg, marginBottom: space.xxl },
  headerWide: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' },
  headerCopy: { flexShrink: 1, gap: space.xs },
  headerTitleRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.xxs },
  headerIcon: { width: 38, height: 38, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  headerSubtitle: { marginTop: space.xxs, maxWidth: 640 },
  headerActions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  headerActionsWide: { justifyContent: 'flex-end', flexShrink: 0 },
  button: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, paddingHorizontal: space.lg, borderRadius: radius.md, borderWidth: 1 },
  buttonSmall: { minHeight: 36, paddingHorizontal: space.md, gap: space.xs },
  fullWidth: { alignSelf: 'stretch' },
  pressed: { opacity: 0.85 },
  busy: { opacity: 0.8 },
  iconButton: { width: 44, height: 44, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  iconBadge: { position: 'absolute', top: 6, right: 5, minWidth: 17, height: 17, borderRadius: 9, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
  iconBadgeText: { fontSize: 10, fontWeight: '800' },
  card: { borderRadius: radius.lg, borderWidth: 1 },
  cardPadded: { padding: space.lg },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.sm },
  linkButton: { minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: space.xxs, paddingHorizontal: space.xs, borderRadius: radius.sm },
  linkHover: { opacity: 0.8 },
  stat: { gap: space.sm, minHeight: 112 },
  statTop: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  statIcon: { width: 30, height: 30, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  statValue: { fontSize: 26, lineHeight: 32, fontWeight: '700', letterSpacing: -0.5 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: space.xs, alignSelf: 'flex-start', paddingHorizontal: space.sm, paddingVertical: 3, borderRadius: radius.pill },
  badgeText: { fontSize: 11, lineHeight: 15, fontWeight: '700' },
  chipBlock: { marginTop: space.md },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip: { minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.md, borderRadius: radius.pill, borderWidth: 1 },
  search: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingLeft: space.md, borderRadius: radius.md, borderWidth: 1 },
  searchInput: { flex: 1, minWidth: 0, minHeight: 44, paddingVertical: space.sm },
  searchClear: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  field: { marginTop: space.md },
  input: { minHeight: 46, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm },
  inputMultiline: { minHeight: 96, textAlignVertical: 'top', paddingTop: space.md },
  state: { alignItems: 'center', justifyContent: 'center', paddingVertical: 44, paddingHorizontal: space.xl, gap: space.md },
  stateCompact: { paddingVertical: space.xl },
  stateIcon: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  stateMessage: { maxWidth: 440 },
  stateActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: space.sm, marginTop: space.xs },
  notice: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.md, marginBottom: space.md },
  noticeAction: { minHeight: 36, justifyContent: 'center', paddingHorizontal: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md, paddingHorizontal: space.xs, borderRadius: radius.sm },
  rowIcon: { width: 38, height: 38, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  rowMain: { flex: 1, minWidth: 0 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
});
