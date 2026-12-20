import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions, type PressableStateCallbackType } from 'react-native';

import {
  ADMIN_FORBIDDEN_MESSAGE, axisLabel, resourceView, settleResource, barFractions, formatCount, formatPercent, niceMax, pageInfo, seriesTotal,
  type CountPoint, type ResourceResult, type SeriesPoint, type Tone,
} from '@/lib/admin/model';
import type { ServiceResult } from '@/lib/supabase/errors';
import { useAppTheme } from '@/lib/settings/theme';
import { radius, space, type, webTransition } from '@/lib/ui/tokens';
import { Button, Card, Notice, PageHeader, ScrollScreen, SkeletonList, StateView, toneColors } from '../ui';

type Interaction = PressableStateCallbackType & { hovered?: boolean };

// ---------------------------------------------------------------------------------------------
// Data loading
// ---------------------------------------------------------------------------------------------

export type AdminResource<T> = {
  status: 'loading' | 'error' | 'ready';
  data: T | null;
  error: string | null;
  /** True while reloading data that is already shown. */
  refreshing: boolean;
  reload: () => void;
};

/**
 * Loads one admin RPC result. Keeps the previous data visible while refreshing; a failed refresh
 * shows a notice instead of blanking the page. Stale responses (older requests) are ignored.
 */
export function useAdminResource<T>(load: () => Promise<ServiceResult<T>>, key: string): AdminResource<T> {
  const [nonce, setNonce] = useState(0);
  const [result, setResult] = useState<ResourceResult<T>>({ token: '', scope: '', loaded: false, data: null, error: null });
  const loadRef = useRef(load);
  // Always call the latest loader (it closes over the current search/page) without re-running on every render.
  useEffect(() => { loadRef.current = load; });
  const token = `${key}#${nonce}`;

  useEffect(() => {
    let alive = true;
    const settle = (value: ServiceResult<T> | null) => {
      if (!alive) return;
      setResult((previous) => settleResource(previous, token, value, key));
    };
    loadRef.current().then(settle, () => settle(null));
    return () => { alive = false; };
  }, [key, token]);

  const reload = useCallback(() => setNonce((value) => value + 1), []);
  return { ...resourceView(result, token, key), reload };
}

// ---------------------------------------------------------------------------------------------
// Page frame
// ---------------------------------------------------------------------------------------------

/** Admin page: header, refresh, and loading / error / ready states for one resource. */
export function AdminPage<T>({ title, subtitle, icon, resource, children, actions, emptyWhen, emptyTitle, emptyMessage }: {
  title: string; subtitle: string; icon: Parameters<typeof PageHeader>[0]['icon']; resource: AdminResource<T>;
  children: (data: T) => ReactNode; actions?: ReactNode; emptyWhen?: (data: T) => boolean; emptyTitle?: string; emptyMessage?: string;
}) {
  const header = <PageHeader eyebrow="Admin" title={title} subtitle={subtitle} icon={icon}
    actions={<View style={styles.actions}>{actions}<Button label={resource.refreshing ? 'Refreshing' : 'Refresh'} icon="refresh" variant="secondary" size="sm" busy={resource.refreshing} onPress={resource.reload} /></View>} />;
  let body: ReactNode;
  if (resource.status === 'loading') body = <View accessibilityLabel={`Loading ${title.toLowerCase()}`}><SkeletonList rows={4} label={`Loading ${title.toLowerCase()}`} /></View>;
  else if (resource.status === 'error') {
    const forbidden = resource.error === ADMIN_FORBIDDEN_MESSAGE;
    body = <Card><StateView kind="error" title={forbidden ? 'Access denied' : `Could not load ${title.toLowerCase()}`} message={resource.error} icon={forbidden ? 'lock-closed-outline' : undefined}
      actionLabel={forbidden ? undefined : 'Try again'} onAction={forbidden ? undefined : resource.reload} /></Card>;
  } else if (emptyWhen?.(resource.data as T)) body = <Card><StateView kind="empty" title={emptyTitle ?? 'No data yet'} message={emptyMessage} /></Card>;
  else body = <View style={styles.stack}>
    {resource.error ? <Notice tone="warning" message={`Refresh failed: ${resource.error} Showing the last loaded data.`} actionLabel="Retry" onAction={resource.reload} /> : null}
    {children(resource.data as T)}
  </View>;
  return <ScrollScreen maxWidth={1320}>{header}{body}</ScrollScreen>;
}

// ---------------------------------------------------------------------------------------------
// Charts (single series; hover/press readout; table view for accessibility)
// ---------------------------------------------------------------------------------------------

/**
 * Column chart for a daily or monthly count series. One hue (the theme primary), a 2px gap between
 * bars, 4px rounded tops anchored to the baseline, a recessive axis, a hover/press readout and a
 * table view. Identity never relies on colour: there is one series and the title names it.
 */
export function BarChart({ title, points, unit, noun, height = 160 }: { title: string; points: SeriesPoint[]; unit: 'day' | 'month'; noun: string; height?: number }) {
  const { colors } = useAppTheme();
  const [selected, setSelected] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const values = points.map((point) => point.count);
  const fractions = barFractions(values);
  const max = niceMax(values);
  const total = seriesTotal(points);
  const focus = selected !== null ? points[selected] : null;
  const readout = focus ? `${axisLabel(focus.date, unit)}: ${formatCount(focus.count)} ${noun}` : `${formatCount(total)} ${noun} in ${points.length} ${unit === 'day' ? 'days' : 'months'}`;
  const ticks = points.length ? [0, Math.floor((points.length - 1) / 2), points.length - 1] : [];

  return <Card>
    <View style={styles.chartHead}>
      <View style={styles.flex}>
        <Text accessibilityRole="header" style={[type.heading, { color: colors.text }]}>{title}</Text>
        <Text accessibilityLiveRegion="polite" style={[type.caption, { color: colors.textMuted, marginTop: 2 }]}>{readout}</Text>
      </View>
      <Button label={table ? 'Chart' : 'Table'} icon={table ? 'bar-chart-outline' : 'list-outline'} variant="ghost" size="sm" onPress={() => setTable((value) => !value)} accessibilityLabel={table ? `Show ${title} as a chart` : `Show ${title} as a table`} />
    </View>
    {points.length === 0 ? <Text style={[type.body, { color: colors.textMuted }]}>No data for this period.</Text>
      : table ? <SeriesTable points={points} unit={unit} noun={noun} />
        : <View accessibilityRole="image" accessibilityLabel={`${title}. ${formatCount(total)} ${noun} in total; highest value ${formatCount(Math.max(...values))}.`}>
          <View style={styles.plot}>
            <View style={[styles.yAxis, { height }]}>
              <Text style={[type.caption, { color: colors.textSubtle }]}>{formatCount(max)}</Text>
              <Text style={[type.caption, { color: colors.textSubtle }]}>0</Text>
            </View>
            <View style={[styles.bars, { height, borderBottomColor: colors.borderStrong }]}>
              <View pointerEvents="none" style={[styles.gridLine, { top: 0, backgroundColor: colors.border }]} />
              <View pointerEvents="none" style={[styles.gridLine, { top: height / 2, backgroundColor: colors.border }]} />
              {points.map((point, index) => <Pressable key={point.date} accessibilityLabel={`${axisLabel(point.date, unit)}: ${point.count} ${noun}`}
                onHoverIn={() => setSelected(index)} onHoverOut={() => setSelected(null)} onPressIn={() => setSelected(index)} onFocus={() => setSelected(index)} onBlur={() => setSelected(null)}
                style={styles.barSlot}>
                <View style={[styles.bar, { height: Math.round(fractions[index] * height), backgroundColor: colors.primary, opacity: selected === null || selected === index ? 1 : 0.45 }]} />
              </Pressable>)}
            </View>
          </View>
          <View style={styles.xAxis}>
            {ticks.map((index, position) => <Text key={`${index}-${position}`} style={[type.caption, styles.tick, { color: colors.textSubtle, textAlign: position === 0 ? 'left' : position === 2 ? 'right' : 'center' }]}>{axisLabel(points[index].date, unit)}</Text>)}
          </View>
        </View>}
  </Card>;
}

function SeriesTable({ points, unit, noun }: { points: SeriesPoint[]; unit: 'day' | 'month'; noun: string }) {
  const { colors } = useAppTheme();
  return <View accessibilityRole="list" style={[styles.table, { borderColor: colors.border }]}>
    <View style={[styles.tableRow, { backgroundColor: colors.surfaceMuted }]}>
      <Text style={[type.caption, styles.flex, { color: colors.textMuted, fontWeight: '700' }]}>{unit === 'day' ? 'Day' : 'Month'}</Text>
      <Text style={[type.caption, { color: colors.textMuted, fontWeight: '700' }]}>{noun.replace(/^./, (c) => c.toUpperCase())}</Text>
    </View>
    {[...points].reverse().map((point) => <View key={point.date} style={[styles.tableRow, { borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth }]}>
      <Text style={[type.caption, styles.flex, { color: colors.text }]}>{unit === 'day' ? point.date.slice(0, 10) : point.date.slice(0, 7)}</Text>
      <Text style={[type.caption, { color: colors.text, fontWeight: '600' }]}>{formatCount(point.count)}</Text>
    </View>)}
  </View>;
}

/**
 * Labelled horizontal bars for a categorical breakdown. Every row shows its name, count and share in
 * text, so the bar length is a secondary cue. Optional tones are used only for real status meanings.
 */
export function DistributionBars({ title, description, items, label, toneFor }: {
  title: string; description?: string; items: CountPoint[]; label: (key: string) => string; toneFor?: (key: string) => Tone;
}) {
  const { colors } = useAppTheme();
  const total = items.reduce((sum, item) => sum + item.count, 0);
  const max = Math.max(1, ...items.map((item) => item.count));
  return <Card>
    <Text accessibilityRole="header" style={[type.heading, { color: colors.text }]}>{title}</Text>
    {description ? <Text style={[type.caption, { color: colors.textMuted, marginTop: 2 }]}>{description}</Text> : null}
    <View style={styles.distribution}>
      {items.length === 0 || total === 0 ? <Text style={[type.body, { color: colors.textMuted }]}>Nothing recorded yet.</Text>
        : items.map((item) => {
          const fill = toneFor ? toneColors(colors, toneFor(item.key)).strong : colors.primary;
          return <View key={item.key} accessible accessibilityLabel={`${label(item.key)}: ${item.count}, ${formatPercent(item.count, total)}`} style={styles.distRow}>
            <View style={styles.distLabels}>
              <Text numberOfLines={1} style={[type.label, styles.flex, { color: colors.text }]}>{label(item.key)}</Text>
              <Text style={[type.caption, { color: colors.textMuted }]}>{formatCount(item.count)} · {formatPercent(item.count, total)}</Text>
            </View>
            <View style={[styles.track, { backgroundColor: colors.surfaceMuted }]}>
              <View style={[styles.fill, { width: `${item.count > 0 ? Math.max(2, (item.count / max) * 100) : 0}%`, backgroundColor: fill }]} />
            </View>
          </View>;
        })}
    </View>
  </Card>;
}

// ---------------------------------------------------------------------------------------------
// Tables and pagination
// ---------------------------------------------------------------------------------------------

export type Column<T> = { key: string; label: string; flex?: number; render: (row: T) => ReactNode };

/** Table on wide screens; stacked label/value cards on narrow screens. */
export function AdminTable<T>({ columns, rows, rowKey, onRowPress, rowLabel, emptyMessage }: {
  columns: Column<T>[]; rows: T[]; rowKey: (row: T, index: number) => string; onRowPress?: (row: T) => void; rowLabel?: (row: T) => string; emptyMessage: string;
}) {
  const { colors } = useAppTheme();
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  if (!rows.length) return <Card><StateView kind="empty" title="Nothing to show" message={emptyMessage} compact /></Card>;
  const cell = (value: ReactNode, flex = 1, key?: string) => <View key={key} style={[styles.cell, { flex }]}>
    {typeof value === 'string' || typeof value === 'number' ? <Text numberOfLines={2} style={[type.caption, { color: colors.text }]}>{value}</Text> : value}
  </View>;
  return <Card padded={false} style={styles.tableCard}>
    {wide ? <View accessibilityRole="header" style={[styles.headRow, { backgroundColor: colors.surfaceMuted, borderBottomColor: colors.border }]}>
      {columns.map((column) => <View key={column.key} style={[styles.cell, { flex: column.flex ?? 1 }]}><Text style={[type.caption, { color: colors.textMuted, fontWeight: '700' }]}>{column.label}</Text></View>)}
    </View> : null}
    {rows.map((row, index) => {
      const content = wide
        ? <View style={styles.bodyRow}>{columns.map((column) => cell(column.render(row), column.flex ?? 1, column.key))}</View>
        : <View style={styles.stacked}>{columns.map((column) => <View key={column.key} style={styles.stackedRow}>
          <Text style={[type.caption, styles.stackedLabel, { color: colors.textMuted }]}>{column.label}</Text>
          <View style={styles.flex}>{(() => { const value = column.render(row); return typeof value === 'string' || typeof value === 'number' ? <Text style={[type.caption, { color: colors.text }]}>{value}</Text> : value; })()}</View>
        </View>)}</View>;
      const border = { borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth, borderTopColor: colors.border };
      if (!onRowPress) return <View key={rowKey(row, index)} style={border}>{content}</View>;
      return <Pressable key={rowKey(row, index)} accessibilityRole="button" accessibilityLabel={rowLabel?.(row)} onPress={() => onRowPress(row)}
        style={(state) => { const { hovered, pressed } = state as Interaction; return [border, webTransition, (hovered || pressed) && { backgroundColor: colors.surfaceMuted }]; }}>{content}</Pressable>;
    })}
  </Card>;
}

export function Pagination({ total, limit, offset, onPage, busy = false }: { total: number; limit: number; offset: number; onPage: (page: number) => void; busy?: boolean }) {
  const { colors } = useAppTheme();
  const info = pageInfo(total, limit, offset);
  return <View accessibilityRole="toolbar" style={styles.pagination}>
    <Text accessibilityLiveRegion="polite" style={[type.caption, styles.flex, { color: colors.textMuted }]}>
      {total === 0 ? 'No results' : `Showing ${formatCount(info.from)}–${formatCount(info.to)} of ${formatCount(total)} · Page ${info.page} of ${info.pages}`}
    </Text>
    <Button label="Previous" icon="chevron-back" variant="secondary" size="sm" disabled={!info.hasPrevious || busy} onPress={() => onPage(info.page - 1)} />
    <Button label="Next" icon="chevron-forward" variant="secondary" size="sm" disabled={!info.hasNext || busy} onPress={() => onPage(info.page + 1)} />
  </View>;
}

/** Row of stat cards that wraps on smaller widths. */
export function StatRow({ children }: { children: ReactNode }) {
  return <View style={styles.statRow}>{Array.isArray(children) ? children.map((child, index) => <View key={index} style={styles.statItem}>{child}</View>) : children}</View>;
}

/** Two-column layout on wide screens, one column otherwise. */
export function Columns({ children }: { children: ReactNode }) {
  const { width } = useWindowDimensions();
  return <View style={[styles.columns, width >= 1200 && styles.columnsWide]}>{Array.isArray(children) ? children.map((child, index) => <View key={index} style={width >= 1200 ? styles.column : undefined}>{child}</View>) : children}</View>;
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  stack: { gap: space.lg },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, alignItems: 'center' },
  chartHead: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, marginBottom: space.md },
  plot: { flexDirection: 'row', gap: space.sm },
  yAxis: { justifyContent: 'space-between', alignItems: 'flex-end', minWidth: 28 },
  bars: { flex: 1, flexDirection: 'row', alignItems: 'flex-end', gap: 2, borderBottomWidth: 1, position: 'relative' },
  gridLine: { position: 'absolute', left: 0, right: 0, height: StyleSheet.hairlineWidth },
  barSlot: { flex: 1, height: '100%', justifyContent: 'flex-end' },
  bar: { width: '100%', borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  xAxis: { flexDirection: 'row', marginLeft: 36, marginTop: space.xs },
  tick: { flex: 1 },
  table: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.md, overflow: 'hidden', maxHeight: 320 },
  tableRow: { flexDirection: 'row', paddingHorizontal: space.md, paddingVertical: space.sm, gap: space.md },
  distribution: { gap: space.md, marginTop: space.md },
  distRow: { gap: space.xs },
  distLabels: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  track: { height: 8, borderRadius: radius.pill, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: radius.pill },
  tableCard: { overflow: 'hidden' },
  headRow: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth, paddingHorizontal: space.md },
  bodyRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.md },
  cell: { paddingVertical: space.md, paddingHorizontal: space.xs, minWidth: 0, justifyContent: 'center' },
  stacked: { padding: space.md, gap: space.xs },
  stackedRow: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
  stackedLabel: { width: 110 },
  pagination: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm, marginTop: space.md },
  statRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  statItem: { flexGrow: 1, flexBasis: 200, minWidth: 160 },
  columns: { gap: space.lg },
  columnsWide: { flexDirection: 'row', alignItems: 'flex-start' },
  column: { flex: 1, minWidth: 0, gap: space.lg },
});
