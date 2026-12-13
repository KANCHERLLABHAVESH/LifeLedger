import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  AUDIT_ACTIONS, AUDIT_OUTCOMES, adminLabel, auditDateRange, auditDetailsText, formatDateTime, normalizeAdminSearch, processingTone, shortId,
  type AuditEntry, type Page,
} from '@/lib/admin/model';
import { listAdminAuditLog } from '@/lib/supabase/services/admin';
import { AdminPage, AdminTable, Pagination, useAdminResource, type Column } from '@/src/components/admin/admin-ui';
import { AppText, Badge, Button, Card, Chip, ChipRow, Field, Notice, SearchField } from '@/src/components/ui';
import { space } from '@/lib/ui/tokens';

const COLUMNS: Column<AuditEntry>[] = [
  { key: 'at', label: 'Time', flex: 1.2, render: (row) => formatDateTime(row.occurredAt) },
  { key: 'actor', label: 'Administrator', flex: 1.8, render: (row) => <View>
    <AppText variant="caption" numberOfLines={1}>{row.actorEmail ?? (row.actor === 'bootstrap' ? 'Bootstrap function' : adminLabel(row.actor))}</AppText>
    {row.actorUserId ? <AppText variant="caption" tone="subtle">{shortId(row.actorUserId)}</AppText> : null}
  </View> },
  { key: 'action', label: 'Action', flex: 1.2, render: (row) => adminLabel(row.action) },
  { key: 'outcome', label: 'Outcome', flex: 1, render: (row) => <Badge label={adminLabel(row.outcome)} tone={processingTone(row.outcome)} /> },
  { key: 'target', label: 'Target', flex: 1.8, render: (row) => row.targetUserId ? <View>
    <AppText variant="caption" numberOfLines={1}>{row.targetEmail ?? 'Deleted account'}</AppText>
    <AppText variant="caption" tone="subtle">{shortId(row.targetUserId)}</AppText>
  </View> : '—' },
  { key: 'details', label: 'Details', flex: 1.6, render: (row) => auditDetailsText(row.details) },
];

type Filters = { action: string | null; outcome: string | null; search: string; from: string | null; to: string | null; page: number };

export default function AdminAuditScreen() {
  const [input, setInput] = useState('');
  const [fromInput, setFromInput] = useState('');
  const [toInput, setToInput] = useState('');
  const [dateError, setDateError] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>({ action: null, outcome: null, search: '', from: null, to: null, page: 1 });

  useEffect(() => {
    const next = normalizeAdminSearch(input);
    if (next === filters.search) return;
    const timer = setTimeout(() => setFilters((current) => ({ ...current, search: next, page: 1 })), 400);
    return () => clearTimeout(timer);
  }, [input, filters.search]);

  const key = JSON.stringify(filters);
  const resource = useAdminResource(useCallback(() => listAdminAuditLog(filters), [filters]), key);
  const update = (patch: Partial<Filters>) => setFilters((current) => ({ ...current, ...patch, page: patch.page ?? 1 }));
  const applyDates = () => {
    const range = auditDateRange(fromInput, toInput);
    setDateError(range.error);
    if (!range.error) update({ from: range.from, to: range.to });
  };
  const clearAll = () => {
    setInput(''); setFromInput(''); setToInput(''); setDateError(null);
    setFilters({ action: null, outcome: null, search: '', from: null, to: null, page: 1 });
  };

  return <AdminPage title="Audit log" subtitle="Append-only record of administrative actions. Entries cannot be edited or deleted, even by administrators." icon="list-outline" resource={resource}>
    {(data: Page<AuditEntry>) => <>
      <Card>
        <View style={styles.filters}>
          <SearchField value={input} onChangeText={setInput} placeholder="Search by administrator or target email, or user id" accessibilityLabel="Search audit log" />
          <ChipRow label="Action">
            <Chip label="All actions" selected={!filters.action} role="radio" onPress={() => update({ action: null })} />
            {AUDIT_ACTIONS.map((action) => <Chip key={action} label={adminLabel(action)} selected={filters.action === action} role="radio" onPress={() => update({ action })} />)}
          </ChipRow>
          <ChipRow label="Outcome">
            <Chip label="All outcomes" selected={!filters.outcome} role="radio" onPress={() => update({ outcome: null })} />
            {AUDIT_OUTCOMES.map((outcome) => <Chip key={outcome} label={adminLabel(outcome)} selected={filters.outcome === outcome} role="radio" onPress={() => update({ outcome })} />)}
          </ChipRow>
          <View style={styles.dates}>
            <Field label="From (UTC)" placeholder="YYYY-MM-DD" value={fromInput} onChangeText={setFromInput} autoCapitalize="none" style={styles.date} />
            <Field label="To (UTC, inclusive)" placeholder="YYYY-MM-DD" value={toInput} onChangeText={setToInput} autoCapitalize="none" style={styles.date} />
            <View style={styles.dateActions}>
              <Button label="Apply dates" variant="secondary" size="sm" onPress={applyDates} />
              <Button label="Clear filters" variant="ghost" size="sm" onPress={clearAll} />
            </View>
          </View>
          {dateError ? <Notice tone="danger" message={dateError} /> : null}
        </View>
      </Card>
      <AdminTable columns={COLUMNS} rows={data.rows} rowKey={(row) => String(row.id)} emptyMessage="No audit entries match these filters." />
      <Pagination total={data.total} limit={data.limit} offset={data.offset} busy={resource.refreshing} onPage={(page) => setFilters((current) => ({ ...current, page }))} />
    </>}
  </AdminPage>;
}

const styles = StyleSheet.create({
  filters: { gap: space.md },
  dates: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md, alignItems: 'flex-end' },
  date: { minWidth: 160 },
  dateActions: { flexDirection: 'row', gap: space.sm, paddingBottom: space.xs },
});
