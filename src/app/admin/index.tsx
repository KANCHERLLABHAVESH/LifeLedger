import { useCallback } from 'react';

import { adminLabel, formatBytes, formatCount, formatDateTime, processingTone, type AdminOverview } from '@/lib/admin/model';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { getAdminOverview } from '@/lib/supabase/services/admin';
import { AdminPage, BarChart, Columns, DistributionBars, StatRow, useAdminResource } from '@/src/components/admin/admin-ui';
import { AppText, StatCard } from '@/src/components/ui';

export default function AdminOverviewScreen() {
  const router = useRouter();
  const resource = useAdminResource(useCallback(() => getAdminOverview(), []), 'overview');
  return <AdminPage title="Overview" subtitle="Live totals from the LifeLedger database. Dates and daily counts use UTC." icon="grid-outline" resource={resource}>
    {(data: AdminOverview) => <>
      <StatRow>
        <StatCard label="Registered users" value={formatCount(data.users.total)} hint={`${formatCount(data.users.last7Days)} in the last 7 days`} icon="people-outline" onPress={() => router.push('/admin/users')} accessibilityLabel={`Registered users: ${data.users.total}. Open users`} />
        <StatCard label="Registered today" value={formatCount(data.users.today)} hint={`${formatCount(data.users.last30Days)} in the last 30 days`} icon="person-add-outline" tone="info" />
        <StatCard label="Documents" value={formatCount(data.documents.total)} hint={`${formatCount(data.documents.last7Days)} uploaded in 7 days`} icon="document-text-outline" onPress={() => router.push('/admin/documents')} accessibilityLabel={`Documents: ${data.documents.total}. Open document analytics`} />
        <StatCard label="Products" value={formatCount(data.products)} icon="cube-outline" tone="neutral" />
      </StatRow>
      <StatRow>
        <StatCard label="Active warranties" value={formatCount(data.warranties.active)} hint="More than 30 days left" icon="shield-checkmark-outline" onPress={() => router.push('/admin/warranties')} accessibilityLabel={`Active warranties: ${data.warranties.active}. Open warranty analytics`} />
        <StatCard label="Expiring warranties" value={formatCount(data.warranties.expiring)} hint="Within 30 days" icon="time-outline" tone="warning" />
        <StatCard label="Expired warranties" value={formatCount(data.warranties.expired)} icon="close-circle-outline" tone="danger" />
        <StatCard label="Storage used" value={formatBytes(data.storage.bytes)} hint={`${formatCount(data.storage.objects)} stored files`} icon="server-outline" tone="info" />
      </StatRow>
      <Columns>
        <BarChart title="Daily registrations" points={data.registrationsDaily} unit="day" noun="registrations" />
        <BarChart title="Document uploads" points={data.documentsDaily} unit="day" noun="uploads" />
      </Columns>
      <Columns>
        <DistributionBars title="Warranty status" description="Cancelled warranties are excluded. Unknown = no expiry date."
          items={[{ key: 'active', count: data.warranties.active }, { key: 'expiring', count: data.warranties.expiring }, { key: 'expired', count: data.warranties.expired }, { key: 'unknown', count: data.warranties.unknown }]}
          label={(key) => ({ active: 'Active', expiring: 'Expiring within 30 days', expired: 'Expired', unknown: 'No expiry date' }[key] ?? key)}
          toneFor={(key) => (key === 'active' ? 'primary' : key === 'expiring' ? 'warning' : key === 'expired' ? 'danger' : 'neutral')} />
        <DistributionBars title="OCR processing status" description="Text recognition state of every uploaded document." items={data.ocr} label={adminLabel} toneFor={(key) => processingTone(key)} />
      </Columns>
      <AppText variant="caption" tone="subtle">Generated {formatDateTime(data.generatedAt)}</AppText>
    </>}
  </AdminPage>;
}
