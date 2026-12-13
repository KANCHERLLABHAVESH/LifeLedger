import { useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { View } from 'react-native';

import { accountStatusTone, adminLabel, formatBytes, formatCount, formatDateTime, type AdminUserDetail } from '@/lib/admin/model';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { getAdminUser } from '@/lib/supabase/services/admin';
import { AdminPage, Columns, DistributionBars, StatRow, useAdminResource } from '@/src/components/admin/admin-ui';
import { BackButton, Badge, Card, DetailRow, Notice, Section, StatCard, StateView } from '@/src/components/ui';

export default function AdminUserDetailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const id = Array.isArray(params.id) ? params.id[0] ?? '' : params.id ?? '';
  const resource = useAdminResource(useCallback(() => getAdminUser(id), [id]), id);
  const back = <BackButton label="All users" onPress={() => router.push('/admin/users')} />;

  return <AdminPage title="User details" subtitle="Read-only account summary. Opening this page is recorded in the audit log; no documents or files are shown." icon="person-outline" resource={resource} actions={back}>
    {(user: AdminUserDetail | null) => !user
      ? <Card><StateView kind="empty" icon="person-outline" title="User not found" message="This account does not exist or has been deleted." actionLabel="Back to users" onAction={() => router.push('/admin/users')} /></Card>
      : <>
        {user.status === 'suspended' || user.status === 'deleted' ? <Notice tone="warning" message={`This account is ${user.status}. Account actions are not available in this console.`} /> : null}
        <Columns>
          <Section title={user.fullName ?? 'No name set'} description={user.email ?? 'No email'} icon="person-circle-outline">
            <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
              <Badge label={adminLabel(user.status)} tone={accountStatusTone(user.status)} />
              <Badge label={user.role === 'admin' ? 'Administrator' : 'User'} tone={user.role === 'admin' ? 'info' : 'neutral'} />
            </View>
            <DetailRow first label="User id" value={user.id} />
            <DetailRow label="Registered" value={formatDateTime(user.createdAt)} />
            <DetailRow label="Last sign-in" value={formatDateTime(user.lastSignInAt)} />
            <DetailRow label="Email confirmed" value={user.emailConfirmedAt ? formatDateTime(user.emailConfirmedAt) : 'Not confirmed'} />
            <DetailRow label="Sign-in methods" value={user.providers.length ? user.providers.map((provider) => provider.replace(/^./, (c) => c.toUpperCase())).join(', ') : '—'} />
          </Section>
          <Section title="Preferences" icon="options-outline">
            <DetailRow first label="Currency" value={user.preferredCurrency ?? 'Default'} />
            <DetailRow label="Date format" value={user.dateFormat ?? 'system'} />
            <DetailRow label="Time zone" value={user.timezone ?? 'Not set'} />
            <DetailRow label="Warranty reminders" value={user.remindersEnabled === null ? '—' : user.remindersEnabled ? 'On' : 'Off'} />
            <DetailRow label="Registered devices" value={formatCount(user.devices)} />
          </Section>
        </Columns>
        <StatRow>
          <StatCard label="Documents" value={formatCount(user.documents)} icon="document-text-outline" />
          <StatCard label="Products" value={formatCount(user.products)} icon="cube-outline" tone="neutral" />
          <StatCard label="Warranties" value={formatCount(user.warrantyStates.total)} icon="shield-checkmark-outline" />
          <StatCard label="Storage" value={formatBytes(user.storage.bytes)} hint={`${formatCount(user.storage.objects)} files`} icon="server-outline" tone="info" />
        </StatRow>
        <DistributionBars title="Warranty status" items={[
          { key: 'active', count: user.warrantyStates.active }, { key: 'expiring', count: user.warrantyStates.expiring },
          { key: 'expired', count: user.warrantyStates.expired }, { key: 'unknown', count: user.warrantyStates.unknown },
        ]} label={(key) => ({ active: 'Active', expiring: 'Expiring within 30 days', expired: 'Expired', unknown: 'No expiry date' }[key] ?? key)}
          toneFor={(key) => (key === 'active' ? 'primary' : key === 'expiring' ? 'warning' : key === 'expired' ? 'danger' : 'neutral')} />
      </>}
  </AdminPage>;
}
