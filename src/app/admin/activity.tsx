import { useCallback } from 'react';

import { adminLabel, formatCount, formatDateTime, processingTone, type ActivityEvent, type AdminSystemActivity } from '@/lib/admin/model';
import { getAdminSystemActivity } from '@/lib/supabase/services/admin';
import { AdminPage, AdminTable, Columns, DistributionBars, StatRow, useAdminResource, type Column } from '@/src/components/admin/admin-ui';
import { AppText, Badge, StatCard } from '@/src/components/ui';

const FAILURE_KINDS = new Set(['ocr_failed', 'invoice_extraction_failed', 'reminder_failed']);
const EVENT_COLUMNS: Column<ActivityEvent>[] = [
  { key: 'at', label: 'When', flex: 1.2, render: (row) => formatDateTime(row.at) },
  { key: 'kind', label: 'Event', flex: 1.6, render: (row) => <Badge label={adminLabel(row.kind)} tone={FAILURE_KINDS.has(row.kind) ? 'danger' : row.kind === 'admin_action' ? 'info' : 'neutral'} /> },
  { key: 'detail', label: 'Detail', flex: 1.4, render: (row) => (row.detail ? adminLabel(row.detail) : '—') },
];
type Failure = AdminSystemActivity['recentNotificationFailures'][number];
const FAILURE_COLUMNS: Column<Failure>[] = [
  { key: 'at', label: 'When', flex: 1.2, render: (row) => formatDateTime(row.at) },
  { key: 'status', label: 'Status', flex: 0.9, render: (row) => <Badge label={row.status === 'sent' ? 'Partly delivered' : adminLabel(row.status)} tone={row.status === 'sent' ? 'warning' : 'danger'} /> },
  { key: 'attempts', label: 'Attempts', flex: 0.6, render: (row) => formatCount(row.attempts) },
  { key: 'error', label: 'Error', flex: 3, render: (row) => row.error ?? '—' },
];

export default function AdminActivityScreen() {
  const resource = useAdminResource(useCallback(() => getAdminSystemActivity(), []), 'activity');
  return <AdminPage title="System activity" subtitle="Recent events and reminder delivery, built from existing tables. No user identities or content are shown." icon="pulse-outline" resource={resource}>
    {(data: AdminSystemActivity) => <>
      <StatRow>
        <StatCard label="Reminders sent (7 days)" value={formatCount(data.notifications.sent7Days)} icon="notifications-outline" />
        <StatCard label="Reminder failures (7 days)" value={formatCount(data.notifications.failed7Days)} icon="alert-circle-outline" tone="danger" />
        <StatCard label="Push retries pending" value={formatCount(data.notifications.pushRetriesPending)} icon="refresh-outline" tone="warning" />
        <StatCard label="Unread reminders" value={formatCount(data.notifications.unread)} icon="mail-unread-outline" tone="info" />
      </StatRow>
      <Columns>
        <DistributionBars title="Reminder status" items={data.notifications.byStatus} label={adminLabel} toneFor={processingTone} />
        <DistributionBars title="Registered push devices" items={data.devices} label={adminLabel} />
      </Columns>
      <AppText variant="heading" accessibilityRole="header">Recent events</AppText>
      <AdminTable columns={EVENT_COLUMNS} rows={data.events} rowKey={(row, index) => `${index}-${row.kind}-${row.at}`} emptyMessage="No activity recorded yet." />
      <AppText variant="heading" accessibilityRole="header">Recent reminder delivery errors</AppText>
      <AdminTable columns={FAILURE_COLUMNS} rows={data.recentNotificationFailures} rowKey={(row, index) => `${index}-${row.at}`} emptyMessage="No reminder delivery errors recorded." />
    </>}
  </AdminPage>;
}
