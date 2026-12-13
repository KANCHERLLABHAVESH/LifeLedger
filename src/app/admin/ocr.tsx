import { useCallback } from 'react';

import { adminLabel, formatCount, formatDateTime, formatPercent, processingTone, shortId, type AdminOcrAnalytics, type ProcessingFailure } from '@/lib/admin/model';
import { getAdminOcrAnalytics } from '@/lib/supabase/services/admin';
import { AdminPage, AdminTable, Columns, DistributionBars, StatRow, useAdminResource, type Column } from '@/src/components/admin/admin-ui';
import { AppText, Badge, Notice, StatCard } from '@/src/components/ui';

const COLUMNS: Column<ProcessingFailure>[] = [
  { key: 'at', label: 'Failed at', flex: 1.2, render: (row) => formatDateTime(row.failedAt) },
  { key: 'stage', label: 'Stage', flex: 1, render: (row) => <Badge label={row.stage === 'ocr' ? 'OCR' : 'Invoice extraction'} tone="danger" /> },
  { key: 'doc', label: 'Document', flex: 0.8, render: (row) => shortId(row.documentId) },
  { key: 'error', label: 'Error (first 200 characters)', flex: 3, render: (row) => row.error ?? 'No error message recorded' },
];

const count = (items: { key: string; count: number }[], key: string) => items.find((item) => item.key === key)?.count ?? 0;

export default function AdminOcrScreen() {
  const resource = useAdminResource(useCallback(() => getAdminOcrAnalytics(), []), 'ocr');
  return <AdminPage title="OCR monitoring" subtitle="Processing state and recent failures. Extracted text, invoice data and file links are never loaded." icon="scan-outline" resource={resource}>
    {(data: AdminOcrAnalytics) => {
      const total = data.ocr.reduce((sum, item) => sum + item.count, 0);
      const complete = count(data.ocr, 'complete');
      const failed = count(data.ocr, 'failed');
      const pending = count(data.ocr, 'pending') + count(data.ocr, 'processing');
      return <>
        {data.stuckProcessing > 0 ? <Notice tone="warning" message={`${formatCount(data.stuckProcessing)} ${data.stuckProcessing === 1 ? 'document has' : 'documents have'} been processing for more than 30 minutes.`} /> : null}
        <StatRow>
          <StatCard label="Processed successfully" value={formatCount(complete)} hint={`${formatPercent(complete, complete + failed)} of finished runs`} icon="checkmark-circle-outline" />
          <StatCard label="Failed" value={formatCount(failed)} hint={`${formatCount(data.last7Days.ocrFailed)} updated in the last 7 days`} icon="alert-circle-outline" tone="danger" />
          <StatCard label="Pending or processing" value={formatCount(pending)} icon="hourglass-outline" tone="warning" />
          <StatCard label="Average OCR time" value={data.ocrAvgSeconds === null ? '—' : `${data.ocrAvgSeconds.toLocaleString('en-US')} s`} hint={`${formatCount(total)} documents in total`} icon="timer-outline" tone="info" />
        </StatRow>
        <StatRow>
          <StatCard label="Invoice extractions confirmed" value={formatCount(count(data.ai, 'confirmed'))} hint={`${formatCount(data.last7Days.aiConfirmed)} in the last 7 days`} icon="receipt-outline" />
          <StatCard label="Awaiting user review" value={formatCount(count(data.ai, 'review'))} icon="eye-outline" tone="info" />
          <StatCard label="Extraction failures" value={formatCount(count(data.ai, 'failed'))} hint={`${formatCount(data.last7Days.aiFailed)} in the last 7 days`} icon="close-circle-outline" tone="danger" />
        </StatRow>
        <Columns>
          <DistributionBars title="OCR status" items={data.ocr} label={adminLabel} toneFor={processingTone} />
          <DistributionBars title="Invoice extraction status" items={data.ai} label={adminLabel} toneFor={processingTone} />
        </Columns>
        <AppText variant="heading" accessibilityRole="header">Recent processing failures</AppText>
        <AdminTable columns={COLUMNS} rows={data.recentFailures} rowKey={(row, index) => `${index}-${row.documentId}-${row.stage}`} emptyMessage="No OCR or extraction failures recorded." />
      </>;
    }}
  </AdminPage>;
}
