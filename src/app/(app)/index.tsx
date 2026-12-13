import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Badge, Button, Card, Chip, Grid, Icon, IconButton, LinkButton, ListRow, Notice, PageHeader, ScrollScreen, SearchField, Section, SkeletonList, StateView, StatCard, StatusBadge, usePageLayout, type IconName } from '@/src/components/ui';
import { useAuth } from '@/lib/auth/auth-provider';
import { aggregateDashboard, type DashboardSummary } from '@/lib/dashboard/model';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { calendarToday, formatBytes, todayDateOnly } from '@/lib/settings/model';
import { useRegionalSettings } from '@/lib/settings/regional';
import { useAppTheme } from '@/lib/settings/theme';
import { loadDashboardData } from '@/lib/supabase/services/dashboard';
import { getUnreadNotificationCount } from '@/lib/supabase/services/notifications';
import { getAccountStats, type AccountStats } from '@/lib/supabase/services/profile';
import { DOCUMENT_TYPES, daysRemainingLabel, documentTypeMeta, extractionStatusMeta, greetingFor, ocrStatusMeta } from '@/lib/ui/status';
import { space, type } from '@/lib/ui/tokens';

const EXPIRY_FILTER = { pathname: '/(app)/warranties', params: { status: 'expiring_soon' } } as const;
type Href = string | { pathname: string; params?: Record<string, string> };

export default function HomeDashboard() {
  const { colors } = useAppTheme();
  const router = useRouter();
  const { isDesktop, isTablet } = usePageLayout();
  const { session } = useAuth();
  const regional = useRegionalSettings();
  // Saved amounts are never converted; a missing currency is labelled with the preferred one as "(assumed)".
  const amount = (value: number, currency: string | null) => regional.formatAmount(value, currency).text;
  const shortDate = (value: string | null) => value ? regional.formatDate(value) : 'Date not added';
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [storage, setStorage] = useState<AccountStats['storage']>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [query, setQuery] = useState('');
  const [docType, setDocType] = useState<'all' | (typeof DOCUMENT_TYPES)[number]>('all');
  const fullName = typeof session?.user.user_metadata?.full_name === 'string' ? session.user.user_metadata.full_name.trim() : '';
  const firstName = fullName ? fullName.split(/\s+/)[0] : null;

  const load = useCallback(async (forceLoading = false) => {
    if (forceLoading) setLoading(true);
    else setRefreshing(true);
    setError(null);
    try {
      const [result, unread, stats] = await Promise.all([loadDashboardData(), getUnreadNotificationCount(), getAccountStats().catch(() => null)]);
      if (result.error || !result.data) setError(result.error ?? 'Dashboard data could not be loaded.');
      else setSummary(aggregateDashboard(result.data.documents, result.data.products, result.data.warranties, calendarToday(regional.timeZone)));
      if (unread.data !== null) setUnreadNotifications(unread.data);
      // Storage is shown only when the usage function returned real totals; never estimated.
      setStorage(stats?.data?.storage ?? null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Dashboard data could not be loaded.'); }
    finally { setLoading(false); setRefreshing(false); }
  }, [regional.timeZone]);

  useFocusEffect(useCallback(() => { void load(false); }, [load]));

  const monthly = useMemo(() => summary?.monthlySpending.slice(-6) ?? [], [summary]);
  const maxMonthly = Math.max(1, ...monthly.map(item => item.amount));
  const recentDocuments = useMemo(() => (summary?.recentDocuments ?? []).filter(doc => docType === 'all' || doc.document_type === docType), [summary, docType]);
  const goTo = (path: Href) => router.push(path as never);
  const submitSearch = () => { const q = query.trim(); goTo(q ? { pathname: '/(app)/search', params: { q } } : '/(app)/search'); };
  const greeting = `${greetingFor(new Date().getHours())}${firstName ? `, ${firstName}` : ''}`;
  const today = regional.formatDate(todayDateOnly(regional.timeZone));

  return <ScrollScreen refreshing={refreshing} onRefresh={() => void load(true)}>
    <PageHeader eyebrow={today} title={greeting} subtitle="Your documents, purchases and warranty coverage at a glance."
      actions={<>
        <IconButton icon="notifications-outline" label={`Notifications, ${unreadNotifications} unread`} badge={unreadNotifications} onPress={() => goTo('/(app)/notifications')} />
        <Button label="Add product" icon="cube-outline" variant="secondary" onPress={() => goTo('/(app)/new-product')} />
        <Button label="Add document" icon="cloud-upload-outline" onPress={() => goTo('/(app)/new-document')} />
      </>} />

    <View style={styles.searchRow}>
      <View style={styles.flex}><SearchField value={query} onChangeText={setQuery} onSubmitEditing={submitSearch} placeholder="Search documents, products, warranties…" accessibilityLabel="Search all records" /></View>
      <Button label="Search" icon="arrow-forward" variant="secondary" onPress={submitSearch} />
    </View>

    {loading && !summary ? <View style={styles.block}><Grid min={isTablet ? 200 : 150}>{[0, 1, 2, 3].map(key => <Card key={key} style={styles.skeletonStat}><View /></Card>)}</Grid><View style={styles.block}><SkeletonList rows={4} label="Loading your dashboard" /></View></View>
      : error && !summary ? <Card><StateView kind="error" title="Dashboard unavailable" message={error} actionLabel="Try again" onAction={() => void load(true)} /></Card>
        : summary ? <>
          {error ? <Notice tone="danger" message={`Refresh failed: ${error}`} actionLabel="Retry" onAction={() => void load(true)} /> : null}

          <Grid min={isTablet ? 200 : 150}>
            <StatCard label="Documents" value={summary.documents.toLocaleString()} icon="document-text-outline" hint={`${summary.invoicesReceipts.toLocaleString()} invoices & receipts`} onPress={() => goTo('/(app)/documents')} accessibilityLabel={`Documents: ${summary.documents}`} />
            <StatCard label="Products" value={summary.products.toLocaleString()} icon="cube-outline" tone="info" hint={`${summary.productsWithoutWarranties.toLocaleString()} without warranty`} onPress={() => goTo('/(app)/products')} accessibilityLabel={`Products: ${summary.products}`} />
            <StatCard label="Active warranties" value={summary.activeWarranties.toLocaleString()} icon="shield-checkmark-outline" hint={`${summary.expiredWarranties.toLocaleString()} expired`} onPress={() => goTo({ pathname: '/(app)/warranties', params: { status: 'active' } })} accessibilityLabel={`Active warranties: ${summary.activeWarranties}`} />
            <StatCard label="Expiring soon" value={summary.expiringSoon.toLocaleString()} icon="time-outline" tone={summary.expiringSoon ? 'warning' : 'neutral'} hint="Next 30 days" onPress={() => goTo(EXPIRY_FILTER)} accessibilityLabel={`Warranties expiring soon: ${summary.expiringSoon}`} />
            {storage ? <StatCard label="Storage used" value={formatBytes(storage.totalBytes)} icon="server-outline" tone="neutral" hint={`${storage.objectCount.toLocaleString()} private ${storage.objectCount === 1 ? 'file' : 'files'}`} onPress={() => goTo('/(app)/profile')} accessibilityLabel={`Storage used: ${formatBytes(storage.totalBytes)}`} /> : null}
          </Grid>

          {summary.isEmpty ? <Card style={styles.block}>
            <StateView kind="empty" icon="sparkles-outline" title="Start your personal archive" message="Upload an invoice or receipt, register a product, or add a warranty. Your overview fills in as you add records." />
            <Grid min={200}>
              <OnboardingStep icon="cloud-upload-outline" title="Upload a document" body="Photo, image or PDF, stored privately." action="Upload" onPress={() => goTo('/(app)/new-document')} />
              <OnboardingStep icon="cube-outline" title="Register a product" body="Brand, model, serial and purchase details." action="Add product" onPress={() => goTo('/(app)/new-product')} />
              <OnboardingStep icon="ribbon-outline" title="Track a warranty" body="Get reminded before coverage ends." action="Add warranty" onPress={() => goTo('/(app)/new-warranty')} />
            </Grid>
          </Card> : null}

          <View style={[styles.columns, isDesktop && styles.columnsWide]}>
            <Section style={[styles.column, isDesktop && styles.columnWide]} icon="document-text-outline" title="Recent documents" action="All documents" onAction={() => goTo('/(app)/documents')}>
              <View style={styles.chips}>
                <Chip label="All" selected={docType === 'all'} onPress={() => setDocType('all')} />
                {DOCUMENT_TYPES.map(value => <Chip key={value} label={documentTypeMeta(value).plural} selected={docType === value} onPress={() => setDocType(value)} />)}
              </View>
              {recentDocuments.length ? recentDocuments.map((doc, index) => <ListRow key={doc.id} first={index === 0} icon={documentTypeMeta(doc.document_type).icon as IconName} title={doc.title}
                meta={`${doc.seller_name || 'Merchant not added'} · ${shortDate(doc.created_at)}`} accessibilityLabel={`Open ${doc.title}`}
                onPress={() => goTo({ pathname: '/(app)/document/[id]', params: { id: doc.id } })}
                trailing={doc.total_amount == null ? null : <Text numberOfLines={1} style={[type.label, styles.amount, { color: colors.text }]}>{amount(doc.total_amount, doc.ai_extraction_status === 'confirmed' ? doc.confirmed_currency : null)}</Text>}>
                <View style={styles.badges}><StatusBadge meta={ocrStatusMeta(doc.extraction_status)} /><StatusBadge meta={extractionStatusMeta(doc.ai_extraction_status)} /></View>
              </ListRow>) : <StateView compact kind="empty" icon="document-outline" message={summary.recentDocuments.length ? 'No recent documents of this type.' : 'Your recent files will appear here.'} actionLabel={summary.recentDocuments.length ? undefined : 'Add document'} onAction={() => goTo('/(app)/new-document')} />}
            </Section>

            <Section style={[styles.column, isDesktop && styles.columnWide]} icon="shield-checkmark-outline" title="Warranty overview" action="All warranties" onAction={() => goTo('/(app)/warranties')}>
              <View style={styles.chips}>
                <Chip label={`${summary.activeWarranties} active`} icon="shield-checkmark-outline" selected={false} onPress={() => goTo({ pathname: '/(app)/warranties', params: { status: 'active' } })} />
                <Chip label={`${summary.expiringSoon} expiring`} icon="time-outline" selected={false} onPress={() => goTo(EXPIRY_FILTER)} />
                <Chip label={`${summary.expiredWarranties} expired`} icon="close-circle-outline" selected={false} onPress={() => goTo({ pathname: '/(app)/warranties', params: { status: 'expired' } })} />
                <Chip label={`${summary.productsWithoutWarranties} uncovered`} icon="remove-circle-outline" selected={false} onPress={() => goTo({ pathname: '/(app)/products', params: { filter: 'no_warranty' } })} />
              </View>
              {summary.upcomingWarranties.length ? summary.upcomingWarranties.map((item, index) => {
                const soon = item.daysRemaining !== null && item.daysRemaining <= 30;
                return <ListRow key={item.warranty.id} first={index === 0} icon="ribbon-outline" iconTone={soon ? 'warning' : 'primary'} title={item.productName}
                  meta={`${item.warranty.provider_name ?? 'Warranty'} · expires ${shortDate(item.warranty.expiry_date)}`}
                  onPress={() => goTo({ pathname: '/(app)/warranty/[id]', params: { id: item.warranty.id } })}
                  trailing={<Badge label={daysRemainingLabel(item.daysRemaining)} tone={soon ? 'warning' : 'success'} />} />;
              }) : <StateView compact kind="empty" icon="shield-outline" message="No upcoming expirations are recorded." />}
            </Section>
          </View>

          <View style={[styles.columns, isDesktop && styles.columnsWide]}>
            <Section style={[styles.column, isDesktop && styles.columnWide]} icon="scan-outline" title="Text and extraction activity" description="Processing never starts automatically here." action="Documents" onAction={() => goTo('/(app)/documents')}>
              <View style={styles.activityGrid}>
                {([['Text queued', summary.ocrActivity.pending, 'info'], ['Reading text', summary.ocrActivity.processing, 'info'], ['Text ready', summary.ocrActivity.complete, 'primary'], ['Text failed', summary.ocrActivity.failed, 'danger'],
                  ['Extraction pending', summary.aiActivity.pending, 'neutral'], ['Extracting', summary.aiActivity.processing, 'info'], ['Data saved', summary.aiActivity.complete, 'primary'], ['Extraction failed', summary.aiActivity.failed, 'danger'], ['Awaiting review', summary.aiActivity.review, 'warning']] as const)
                  .map(([label, count, tone]) => <View key={label} style={[styles.activityCell, { backgroundColor: colors.background, borderColor: colors.border }]}>
                    <Text style={[type.heading, { color: count && tone !== 'primary' && tone !== 'neutral' && tone !== 'info' ? (tone === 'danger' ? colors.danger : colors.warning) : colors.text }]}>{count}</Text>
                    <Text numberOfLines={1} style={[type.caption, { color: colors.textMuted }]}>{label}</Text>
                  </View>)}
              </View>
              {summary.attentionDocuments.length ? summary.attentionDocuments.map((doc, index) => {
                const meta = doc.extraction_status === 'failed' || doc.extraction_status === 'processing' ? ocrStatusMeta(doc.extraction_status) : extractionStatusMeta(doc.ai_extraction_status);
                return <ListRow key={doc.id} first={index === 0} icon="alert-circle-outline" iconTone={meta.tone === 'danger' ? 'danger' : 'warning'} title={doc.title} meta={meta.label}
                  accessibilityLabel={`Open ${doc.title} for processing status`}
                  onPress={() => goTo(doc.ai_extraction_status === 'review' ? { pathname: '/(app)/document/[id]/extraction-review', params: { id: doc.id } } : { pathname: '/(app)/document/[id]', params: { id: doc.id } })}
                  trailing={<Text style={[type.caption, { color: colors.primary, fontWeight: '700' }]}>{doc.ai_extraction_status === 'review' ? 'Review' : 'Open'}</Text>} />;
              }) : <Text style={[type.caption, styles.hint, { color: colors.textMuted }]}>No processing items need attention. Open failed items to retry from their document screen.</Text>}
            </Section>

            <Section style={[styles.column, isDesktop && styles.columnWide]} icon="bar-chart-outline" title="Purchase analytics" description="Monthly recorded purchases; totals stay separated by currency.">
              {summary.purchaseTotals.length ? <View style={styles.totals}>{summary.purchaseTotals.map(item => <View key={item.currency ?? 'unknown'} style={[styles.totalPill, { backgroundColor: colors.primarySoft }]}>
                <Text numberOfLines={1} style={[type.label, { color: colors.primary }]}>{amount(item.amount, item.currency)}</Text>
              </View>)}</View> : null}
              {monthly.length ? monthly.map((item, index) => <View key={`${item.month}-${item.currency ?? 'unknown'}-${index}`} style={styles.monthRow}>
                <View style={styles.monthHead}>
                  <Text style={[type.label, { color: colors.text }]}>{new Date(`${item.month}-01T00:00:00`).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}</Text>
                  <Text style={[type.caption, { color: colors.textMuted }]}>{amount(item.amount, item.currency)}</Text>
                </View>
                <View style={[styles.barTrack, { backgroundColor: colors.surfaceMuted }]}><View style={[styles.bar, { backgroundColor: colors.primary, width: `${Math.max(4, item.amount / maxMonthly * 100)}%` }]} /></View>
              </View>) : <Text style={[type.caption, styles.hint, { color: colors.textMuted }]}>Add purchase dates and amounts to see monthly activity.</Text>}
              <Text style={[type.overline, styles.subhead, { color: colors.textSubtle }]}>CATEGORY SPENDING</Text>
              {summary.categorySpending.length ? summary.categorySpending.slice(0, 5).map((item, index) => <View key={`${item.category}-${item.currency ?? 'unknown'}-${index}`} style={[styles.categoryRow, { borderTopColor: colors.border }]}>
                <Text numberOfLines={1} style={[type.caption, styles.flex, { color: colors.textMuted }]}>{item.category}</Text>
                <Text style={[type.caption, { color: colors.text, fontWeight: '700' }]}>{amount(item.amount, item.currency)}</Text>
              </View>) : <Text style={[type.caption, styles.hint, { color: colors.textMuted }]}>Product categories and prices will appear here when recorded.</Text>}
            </Section>
          </View>

          <View style={[styles.columns, isDesktop && styles.columnsWide]}>
            <Section style={[styles.column, isDesktop && styles.columnWide]} icon="receipt-outline" title="Recent invoices and receipts" action="View documents" onAction={() => goTo('/(app)/documents')}>
              {summary.recentInvoices.length ? summary.recentInvoices.map((doc, index) => <ListRow key={doc.id} first={index === 0} icon={documentTypeMeta(doc.document_type).icon as IconName} title={doc.title}
                meta={`${doc.seller_name || 'Merchant not added'} · ${shortDate(doc.purchase_date)}`} onPress={() => goTo({ pathname: '/(app)/document/[id]', params: { id: doc.id } })}
                trailing={<Text numberOfLines={1} style={[type.label, styles.amount, { color: colors.text }]}>{doc.total_amount === null ? '—' : amount(doc.total_amount, doc.ai_extraction_status === 'confirmed' ? doc.confirmed_currency : null)}</Text>} />)
                : <StateView compact kind="empty" icon="receipt-outline" message="No invoices or receipts yet." />}
            </Section>
            <Section style={[styles.column, isDesktop && styles.columnWide]} icon="bag-handle-outline" title="Recent purchases" action="Products" onAction={() => goTo('/(app)/products')}>
              {summary.recentPurchases.length ? summary.recentPurchases.map((event, index) => <ListRow key={event.id} first={index === 0} icon="bag-handle-outline" iconTone="info" title={event.label}
                meta={`${event.category} · ${shortDate(event.date)}`} onPress={() => event.documentId ? goTo({ pathname: '/(app)/document/[id]', params: { id: event.documentId } }) : goTo('/(app)/products')}
                trailing={<Text numberOfLines={1} style={[type.caption, styles.amount, { color: event.amount === null ? colors.textMuted : colors.text, fontWeight: '700' }]}>{event.amount === null ? 'Amount not recorded' : amount(event.amount, event.currency)}</Text>} />)
                : <StateView compact kind="empty" icon="bag-handle-outline" message="Recorded purchases will appear here." />}
            </Section>
          </View>

          <Section style={styles.block} icon="flash-outline" title="Quick actions">
            <Grid min={170} gap={space.sm}>
              <QuickAction icon="cloud-upload-outline" label="Upload document" onPress={() => goTo('/(app)/new-document')} />
              <QuickAction icon="cube-outline" label="Add product" onPress={() => goTo('/(app)/new-product')} />
              <QuickAction icon="ribbon-outline" label="Add warranty" onPress={() => goTo('/(app)/new-warranty')} />
              <QuickAction icon="shield-checkmark-outline" label="Warranty dashboard" onPress={() => goTo('/(app)/coverage')} />
            </Grid>
          </Section>
        </> : null}
  </ScrollScreen>;
}

function OnboardingStep({ icon, title, body, action, onPress }: { icon: IconName; title: string; body: string; action: string; onPress: () => void }) {
  const { colors } = useAppTheme();
  return <View style={[styles.step, { backgroundColor: colors.background, borderColor: colors.border }]}>
    <Icon name={icon} size={20} color={colors.primary} />
    <Text style={[type.label, { color: colors.text }]}>{title}</Text>
    <Text style={[type.caption, styles.flexGrow, { color: colors.textMuted }]}>{body}</Text>
    <LinkButton label={action} onPress={onPress} />
  </View>;
}

function QuickAction({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return <Button label={label} icon={icon} variant="ghost" onPress={onPress} fullWidth />;
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  flexGrow: { flexGrow: 1 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.lg },
  block: { marginTop: space.lg },
  skeletonStat: { minHeight: 112 },
  columns: { gap: space.lg, marginTop: space.lg },
  columnsWide: { flexDirection: 'row', alignItems: 'flex-start' },
  column: { minWidth: 0 },
  columnWide: { flex: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginBottom: space.sm },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginTop: space.xs },
  amount: { maxWidth: 130, textAlign: 'right' },
  hint: { paddingVertical: space.sm },
  activityGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginBottom: space.sm },
  activityCell: { flexGrow: 1, flexBasis: '30%', minWidth: 92, padding: space.sm, borderRadius: 10, borderWidth: 1 },
  totals: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginBottom: space.sm },
  totalPill: { paddingHorizontal: space.md, paddingVertical: space.xs, borderRadius: 999 },
  monthRow: { paddingVertical: space.sm },
  monthHead: { flexDirection: 'row', justifyContent: 'space-between', gap: space.sm },
  barTrack: { height: 6, borderRadius: 3, marginTop: space.xs, overflow: 'hidden' },
  bar: { height: 6, borderRadius: 3 },
  subhead: { marginTop: space.md, marginBottom: space.xs },
  categoryRow: { flexDirection: 'row', justifyContent: 'space-between', gap: space.sm, paddingVertical: space.sm, borderTopWidth: StyleSheet.hairlineWidth },
  step: { flex: 1, gap: space.xs, padding: space.md, borderRadius: 12, borderWidth: 1, minHeight: 132 },
});
