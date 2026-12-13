import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { accountStatusTone, adminLabel, formatCount, formatDay, normalizeAdminSearch, type AdminUserRow, type Page } from '@/lib/admin/model';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { listAdminUsers } from '@/lib/supabase/services/admin';
import { AdminPage, AdminTable, Pagination, useAdminResource, type Column } from '@/src/components/admin/admin-ui';
import { AppText, Badge, Notice, SearchField } from '@/src/components/ui';

const COLUMNS: Column<AdminUserRow>[] = [
  { key: 'user', label: 'User', flex: 2.4, render: (row) => <View>
    <AppText variant="label" numberOfLines={1}>{row.fullName ?? 'No name set'}</AppText>
    <AppText variant="caption" tone="muted" numberOfLines={1}>{row.email ?? 'No email'}</AppText>
  </View> },
  { key: 'registered', label: 'Registered', flex: 1, render: (row) => formatDay(row.createdAt) },
  { key: 'last', label: 'Last sign-in', flex: 1, render: (row) => formatDay(row.lastSignInAt) },
  { key: 'status', label: 'Status', flex: 1.1, render: (row) => <View style={{ flexDirection: 'row', gap: 4, flexWrap: 'wrap' }}>
    <Badge label={adminLabel(row.status)} tone={accountStatusTone(row.status)} />
    {row.role === 'admin' ? <Badge label="Admin" tone="info" icon="shield-half" /> : null}
  </View> },
  { key: 'documents', label: 'Documents', flex: 0.8, render: (row) => formatCount(row.documents) },
  { key: 'warranties', label: 'Warranties', flex: 0.8, render: (row) => formatCount(row.warranties) },
];

export default function AdminUsersScreen() {
  const router = useRouter();
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);

  // Debounced search; a new query always starts at page 1.
  useEffect(() => {
    const next = normalizeAdminSearch(input);
    if (next === query) return;
    const timer = setTimeout(() => { setQuery(next); setPage(1); }, 400);
    return () => clearTimeout(timer);
  }, [input, query]);

  const resource = useAdminResource(useCallback(() => listAdminUsers({ search: query, page }), [query, page]), `${query}|${page}`);

  return <AdminPage title="Users" subtitle="View-only directory. Searches and profile views are recorded in the audit log." icon="people-outline" resource={resource}>
    {(data: Page<AdminUserRow>) => <>
      <SearchField value={input} onChangeText={setInput} placeholder="Search by email, name or user id" accessibilityLabel="Search users" onSubmitEditing={() => { const next = normalizeAdminSearch(input); if (next !== query) { setQuery(next); setPage(1); } }} />
      {query ? <Notice tone="info" message={`${formatCount(data.total)} ${data.total === 1 ? 'user matches' : 'users match'} “${query}”.`} /> : null}
      <AdminTable columns={COLUMNS} rows={data.rows} rowKey={(row) => row.id}
        onRowPress={(row) => router.push({ pathname: '/admin/users/[id]', params: { id: row.id } })}
        rowLabel={(row) => `Open ${row.fullName ?? row.email ?? 'user'}`}
        emptyMessage={query ? 'No users match this search.' : 'No users have registered yet.'} />
      <Pagination total={data.total} limit={data.limit} offset={data.offset} busy={resource.refreshing} onPage={setPage} />
    </>}
  </AdminPage>;
}
