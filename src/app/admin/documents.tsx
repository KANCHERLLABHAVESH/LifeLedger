import { useCallback, useState } from 'react';

import { adminLabel, formatBytes, formatCount, formatDateTime, processingTone, type AdminDocumentAnalytics, type RecentDocument } from '@/lib/admin/model';
import { getAdminDocumentAnalytics } from '@/lib/supabase/services/admin';
import { AdminPage, AdminTable, BarChart, Columns, DistributionBars, StatRow, useAdminResource, type Column } from '@/src/components/admin/admin-ui';
import { AppText, Badge, Chip, ChipRow, StatCard } from '@/src/components/ui';

const RANGES = [7, 30, 90] as const;
const COLUMNS: Column<RecentDocument>[] = [
  { key: 'at', label: 'Uploaded', flex: 1.3, render: (row) => formatDateTime(row.createdAt) },
  { key: 'type', label: 'Category', flex: 1, render: (row) => adminLabel(row.documentType) },
  { key: 'file', label: 'File type', flex: 0.8, render: (row) => adminLabel(row.fileType) },
  { key: 'ocr', label: 'OCR', flex: 1, render: (row) => <Badge label={adminLabel(row.ocrStatus)} tone={processingTone(row.ocrStatus)} /> },
  { key: 'ai', label: 'Invoice extraction', flex: 1.2, render: (row) => <Badge label={adminLabel(row.aiStatus)} tone={processingTone(row.aiStatus)} /> },
];

export default function AdminDocumentsScreen() {
  const [days, setDays] = useState<(typeof RANGES)[number]>(30);
  const resource = useAdminResource(useCallback(() => getAdminDocumentAnalytics(days), [days]), String(days));
  return <AdminPage title="Documents & storage" subtitle="Aggregated counts only. Titles, contents, owners and file links are never loaded." icon="document-text-outline" resource={resource}
    emptyWhen={(data) => data.total === 0} emptyTitle="No documents yet" emptyMessage="Upload analytics appear once users add documents.">
    {(data: AdminDocumentAnalytics) => <>
      <ChipRow label="Upload activity range">
        {RANGES.map((range) => <Chip key={range} label={`${range} days`} selected={days === range} role="radio" onPress={() => setDays(range)} />)}
      </ChipRow>
      <StatRow>
        <StatCard label="Uploaded documents" value={formatCount(data.total)} icon="document-text-outline" />
        <StatCard label="Storage used" value={formatBytes(data.storage.bytes)} hint={`${formatCount(data.storage.objects)} files incl. product images and avatars`} icon="server-outline" tone="info" />
        <StatCard label="Users with files" value={formatCount(data.storage.usersWithFiles)} icon="people-outline" tone="neutral" />
        <StatCard label="Average file size" value={data.storage.objects ? formatBytes(data.storage.bytes / data.storage.objects) : '—'} icon="resize-outline" tone="neutral" />
      </StatRow>
      <BarChart title={`Uploads, last ${data.days} days`} points={data.uploadsDaily} unit="day" noun="uploads" />
      <Columns>
        <DistributionBars title="Document categories" items={data.byType} label={adminLabel} />
        <DistributionBars title="File types" items={data.byFileType} label={adminLabel} />
      </Columns>
      <AppText variant="heading" accessibilityRole="header">Recent uploads</AppText>
      <AdminTable columns={COLUMNS} rows={data.recent} rowKey={(row, index) => `${index}-${row.createdAt}`} emptyMessage="No recent uploads." />
    </>}
  </AdminPage>;
}
