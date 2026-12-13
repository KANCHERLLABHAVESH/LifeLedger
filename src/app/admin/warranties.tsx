import { useCallback } from 'react';

import { adminLabel, formatCount, formatPercent, type AdminWarrantyAnalytics } from '@/lib/admin/model';
import { getAdminWarrantyAnalytics } from '@/lib/supabase/services/admin';
import { AdminPage, BarChart, Columns, DistributionBars, StatRow, useAdminResource } from '@/src/components/admin/admin-ui';
import { StatCard } from '@/src/components/ui';

export default function AdminWarrantiesScreen() {
  const resource = useAdminResource(useCallback(() => getAdminWarrantyAnalytics(), []), 'warranties');
  return <AdminPage title="Warranties" subtitle="Status uses the app's rules: cancelled excluded, expiring = 30 days or less. Dates are UTC." icon="shield-checkmark-outline" resource={resource}
    emptyWhen={(data) => data.states.total === 0 && data.states.cancelled === 0} emptyTitle="No warranties yet" emptyMessage="Warranty analytics appear once users add warranties.">
    {(data: AdminWarrantyAnalytics) => <>
      <StatRow>
        <StatCard label="Total warranties" value={formatCount(data.states.total)} hint={`${formatCount(data.states.cancelled)} cancelled (excluded)`} icon="shield-checkmark-outline" tone="neutral" />
        <StatCard label="Active" value={formatCount(data.states.active)} hint={formatPercent(data.states.active, data.states.total)} icon="shield-checkmark-outline" />
        <StatCard label="Expiring" value={formatCount(data.states.expiring)} hint="Within 30 days" icon="time-outline" tone="warning" />
        <StatCard label="Expired" value={formatCount(data.states.expired)} hint={`${formatCount(data.states.unknown)} without an expiry date`} icon="close-circle-outline" tone="danger" />
      </StatRow>
      <Columns>
        <BarChart title="Warranties added per month" points={data.createdMonthly} unit="month" noun="warranties added" />
        <BarChart title="Warranties expiring per month" points={data.expiringMonthly} unit="month" noun="warranties expiring" />
      </Columns>
      <Columns>
        <DistributionBars title="Upcoming expiry" description="Days until expiry for warranties that have not expired." items={data.expiryBuckets} label={adminLabel} />
        <DistributionBars title="Warranty type" items={data.byType} label={adminLabel} />
      </Columns>
    </>}
  </AdminPage>;
}
