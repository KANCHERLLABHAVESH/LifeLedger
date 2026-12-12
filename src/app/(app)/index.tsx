import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { useAuth } from '@/lib/auth/auth-provider';
import { signOut } from '@/lib/supabase/auth';
import { showMessage } from '@/lib/platform/feedback';
import { loadDashboardData } from '@/lib/supabase/services/dashboard';
import { aggregateDashboard, type DashboardSummary } from '@/lib/dashboard/model';
import { getUnreadNotificationCount } from '@/lib/supabase/services/notifications';

const GREEN = '#176b5b';
const EXPIRY_FILTER = { pathname: '/(app)/warranties', params: { status: 'expiring_soon' } } as const;

function amount(value: number, currency: string | null): string {
  if (!currency) return `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })} · currency unspecified`;
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(value); }
  catch { return `${currency} ${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}`; }
}
function shortDate(value: string | null): string {
  if (!value) return 'Date not added';
  const parsed = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
function aiLabel(value: string): string {
  if (value === 'confirmed') return 'AI complete';
  if (value === 'review') return 'Awaiting review';
  if (value === 'processing') return 'AI processing';
  if (value === 'failed') return 'AI failed';
  return value === 'cancelled' ? 'AI cancelled' : 'AI pending';
}
function statusColor(value: string): string { return value === 'failed' ? '#b55243' : value === 'processing' || value === 'review' ? '#a97822' : GREEN; }

export default function HomeDashboard() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const { session } = useAuth();
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const wide = width >= 1100;
  const tablet = width >= 700;
  const firstName = typeof session?.user.user_metadata?.full_name === 'string' ? session.user.user_metadata.full_name.split(' ')[0] : null;

  const load = useCallback(async (forceLoading = false) => {
    if (forceLoading) setLoading(true);
    else setRefreshing(true);
    setError(null);
    try {
      const result = await loadDashboardData();
      if (result.error || !result.data) setError(result.error ?? 'Dashboard data could not be loaded.');
      else setSummary(aggregateDashboard(result.data.documents, result.data.products, result.data.warranties));
      const unread = await getUnreadNotificationCount();
      if (unread.data !== null) setUnreadNotifications(unread.data);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Dashboard data could not be loaded.'); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);

  useFocusEffect(useCallback(() => { void load(false); }, [load]));

  const monthly = useMemo(() => summary?.monthlySpending.slice(-6) ?? [], [summary]);
  const maxMonthly = Math.max(1, ...monthly.map(item => item.amount));
  const metrics = summary ? [
    { label: 'Documents', value: summary.documents, sub: 'All saved files', href: '/(app)/documents', tone: 'green' },
    { label: 'Invoices & receipts', value: summary.invoicesReceipts, sub: 'Purchase records', href: '/(app)/documents', tone: 'blue' },
    { label: 'Products', value: summary.products, sub: 'Registered items', href: '/(app)/products', tone: 'green' },
    { label: 'Active warranties', value: summary.activeWarranties, sub: 'Current coverage', href: '/(app)/warranties', tone: 'green' },
    { label: 'Expiring soon', value: summary.expiringSoon, sub: 'Next 30 days', href: EXPIRY_FILTER, tone: 'amber' },
    { label: 'Expired warranties', value: summary.expiredWarranties, sub: 'Past expiry date', href: { pathname: '/(app)/warranties', params: { status: 'expired' } }, tone: 'red' },
    { label: 'Without warranty', value: summary.productsWithoutWarranties, sub: 'Products uncovered', href: { pathname: '/(app)/products', params: { filter: 'no_warranty' } }, tone: 'slate' },
  ] as const : [];

  async function handleSignOut() {
    try { const result = await signOut(); if (result.error) showMessage('Could not sign out', result.error); else if (result.warning) showMessage('Signed out', result.warning); }
    catch (cause) { showMessage('Could not sign out', cause instanceof Error ? cause.message : 'Please try again.'); }
  }
  function goTo(path: string | { pathname: string; params?: Record<string, string> }) { router.push(path as never); }

  return <SafeAreaView edges={['top']} style={styles.screen}>
    <ScrollView contentContainerStyle={[styles.content, wide && styles.wideContent]} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={GREEN} />} showsVerticalScrollIndicator={false}>
      <View style={styles.topbar}><View><Text style={styles.brand}>LIFELEDGER</Text><Text style={styles.tagline}>Your important things, together.</Text></View><View style={styles.topActions}><Pressable accessibilityRole="button" accessibilityLabel={`Notifications, ${unreadNotifications} unread`} onPress={() => goTo('/(app)/notifications')} style={styles.notificationButton}><Text style={styles.notificationText}>Notifications{unreadNotifications ? ` · ${unreadNotifications}` : ''}</Text></Pressable><Pressable accessibilityRole="button" accessibilityLabel="Sign out" onPress={() => void handleSignOut()} style={styles.avatar}><Text style={styles.avatarText}>{(firstName ?? session?.user.email ?? 'Y').slice(0, 1).toUpperCase()}</Text></Pressable></View></View>
      <View style={styles.welcome}><View style={styles.welcomeCopy}><Text style={styles.eyebrow}>PERSONAL ARCHIVE</Text><Text style={styles.heading}>Good to see you{firstName ? `, ${firstName}` : ''}.</Text><Text style={styles.subheading}>Your documents, purchases, and coverage at a glance.</Text></View><Pressable accessibilityRole="button" onPress={() => goTo('/(app)/new-document')} style={styles.upload}><Text style={styles.uploadPlus}>＋</Text><Text style={styles.uploadText}>Upload document</Text></Pressable></View>

      {loading && !summary ? <View style={styles.state}><ActivityIndicator color={GREEN} /><Text style={styles.stateText}>Gathering your records…</Text></View>
        : error && !summary ? <View style={styles.state}><Text style={styles.stateTitle}>Dashboard unavailable</Text><Text style={styles.stateText}>{error}</Text><Action label="Try again" onPress={() => void load(true)} /></View>
          : summary ? <>
            {error ? <Pressable accessibilityRole="button" onPress={() => void load(true)} style={styles.inlineError}><Text style={styles.inlineErrorText}>Refresh failed: {error} · Tap to retry</Text></Pressable> : null}
            <View style={styles.sectionTop}><Text style={styles.sectionTitle}>Overview</Text><Text style={styles.muted}>Your account totals</Text></View>
            <View style={styles.metricGrid}>{metrics.map(metric => <Pressable key={metric.label} accessibilityRole="button" accessibilityLabel={`${metric.label}: ${metric.value}`} onPress={() => goTo(metric.href)} style={[styles.metric, { width: wide ? '23.5%' : tablet ? '31.5%' : '47.5%' }]}><View style={[styles.metricDot, styles[`dot_${metric.tone}` as keyof typeof styles] as object]} /><Text style={styles.metricValue}>{metric.value.toLocaleString()}</Text><Text style={styles.metricLabel}>{metric.label}</Text><Text style={styles.metricSub}>{metric.sub}</Text></Pressable>)}
              <View style={[styles.metric, styles.purchaseMetric, { width: wide ? '23.5%' : tablet ? '31.5%' : '47.5%' }]}><Text style={styles.purchaseIcon}>$</Text><Text style={styles.metricLabel}>Recorded purchases</Text>{summary.purchaseTotals.length ? summary.purchaseTotals.map(item => <Text key={item.currency ?? 'unknown'} numberOfLines={1} style={styles.purchaseTotal}>{amount(item.amount, item.currency)}</Text>) : <Text style={styles.metricSub}>No amounts recorded</Text>}</View>
            </View>

            {summary.isEmpty ? <View style={styles.emptyPanel}><Text style={styles.emptyTitle}>Start your personal archive</Text><Text style={styles.muted}>Upload a receipt, register a product, or add a warranty. Your dashboard will fill in with your records.</Text><View style={styles.quickRow}><Action label="Upload a document" onPress={() => goTo('/(app)/new-document')} /><Action label="Add a product" secondary onPress={() => goTo('/(app)/new-product')} /></View></View> : null}

            <View style={[styles.twoColumns, wide && styles.twoColumnsWide]}>
              <Panel title="Recent documents" action="All documents" onAction={() => goTo('/(app)/documents')}>
                {summary.recentDocuments.length ? summary.recentDocuments.map(doc => <Pressable key={doc.id} accessibilityRole="button" accessibilityLabel={`Open ${doc.title}`} onPress={() => goTo({ pathname: '/(app)/document/[id]', params: { id: doc.id } })} style={styles.documentRow}>
                  <View style={styles.docIcon}><Text style={styles.docIconText}>{doc.document_type === 'invoice' ? 'INV' : doc.document_type === 'receipt' ? 'REC' : 'DOC'}</Text></View><View style={styles.rowMain}><Text numberOfLines={1} style={styles.rowTitle}>{doc.title}</Text><Text numberOfLines={1} style={styles.rowMeta}>{doc.seller_name || 'Merchant not added'} · {doc.document_type} · {shortDate(doc.created_at)}</Text><View style={styles.badgeRow}><Text style={[styles.badge, { color: statusColor(doc.extraction_status) }]}>OCR {doc.extraction_status}</Text><Text style={[styles.badge, { color: statusColor(doc.ai_extraction_status) }]}>{aiLabel(doc.ai_extraction_status)}</Text></View></View><View style={styles.amountCell}>{doc.total_amount == null ? <Text style={styles.rowMeta}>—</Text> : <Text numberOfLines={1} style={styles.amountText}>{amount(doc.total_amount, doc.ai_extraction_status === 'confirmed' ? doc.confirmed_currency : null)}</Text>}</View>
                </Pressable>) : <Text style={styles.emptyHint}>Your recent files will appear here.</Text>}
                <Pressable accessibilityRole="button" onPress={() => goTo('/(app)/documents')} style={styles.searchLink}><Text style={styles.linkText}>Search documents</Text><Text style={styles.linkArrow}>›</Text></Pressable>
              </Panel>
              <Panel title="Warranty overview" action="All warranties" onAction={() => goTo('/(app)/warranties')}>
                {summary.upcomingWarranties.length ? summary.upcomingWarranties.map(item => <Pressable key={item.warranty.id} accessibilityRole="button" onPress={() => goTo({ pathname: '/(app)/warranty/[id]', params: { id: item.warranty.id } })} style={styles.listRow}><View style={styles.rowMain}><Text style={styles.rowTitle}>{item.productName}</Text><Text style={styles.rowMeta}>{item.warranty.provider_name ?? 'Warranty'} · expires {shortDate(item.warranty.expiry_date)}</Text></View><Text style={[styles.days, item.daysRemaining !== null && item.daysRemaining <= 30 && styles.daysSoon]}>{item.daysRemaining === 0 ? 'Today' : `${item.daysRemaining} days`}</Text></Pressable>) : <Text style={styles.emptyHint}>No upcoming expirations are recorded.</Text>}
                <View style={styles.shortcutRow}><Shortcut label={`${summary.activeWarranties} active`} onPress={() => goTo({ pathname: '/(app)/warranties', params: { status: 'active' } })} /><Shortcut label={`${summary.expiredWarranties} expired`} onPress={() => goTo({ pathname: '/(app)/warranties', params: { status: 'expired' } })} /><Shortcut label={`${summary.productsWithoutWarranties} uncovered`} onPress={() => goTo({ pathname: '/(app)/products', params: { filter: 'no_warranty' } })} /></View>
              </Panel>
            </View>

            <View style={[styles.twoColumns, wide && styles.twoColumnsWide]}>
              <Panel title="OCR and AI activity" action="Documents" onAction={() => goTo('/(app)/documents')}>
                <View style={styles.activityGrid}>{([['OCR pending', summary.ocrActivity.pending], ['OCR processing', summary.ocrActivity.processing], ['OCR complete', summary.ocrActivity.complete], ['OCR failed', summary.ocrActivity.failed], ['AI pending', summary.aiActivity.pending], ['AI processing', summary.aiActivity.processing], ['AI complete', summary.aiActivity.complete], ['AI failed', summary.aiActivity.failed], ['Awaiting review', summary.aiActivity.review]] as const).map(([label, count]) => <View key={label} style={styles.activityCell}><Text style={styles.activityCount}>{count}</Text><Text style={styles.activityLabel}>{label}</Text></View>)}</View>
                {summary.attentionDocuments.length ? <View style={styles.attentionList}>{summary.attentionDocuments.map(doc => <Pressable key={doc.id} accessibilityRole="button" accessibilityLabel={`Open ${doc.title} for processing status`} onPress={() => goTo(doc.ai_extraction_status === 'review' ? { pathname: '/(app)/document/[id]/extraction-review', params: { id: doc.id } } : { pathname: '/(app)/document/[id]', params: { id: doc.id } })} style={styles.listRow}><View style={styles.rowMain}><Text numberOfLines={1} style={styles.rowTitle}>{doc.title}</Text><Text style={styles.rowMeta}>{doc.extraction_status === 'failed' ? 'OCR failed' : doc.extraction_status === 'processing' ? 'OCR processing' : aiLabel(doc.ai_extraction_status)}</Text></View><Text style={styles.linkText}>{doc.ai_extraction_status === 'review' ? 'Review' : 'Open'}</Text></Pressable>)}</View> : <Text style={styles.emptyHint}>No processing items need attention.</Text>}
                <Text style={styles.activityHint}>Open failed items to retry from their document screen. Processing never starts automatically here.</Text>
              </Panel>
              <Panel title="Purchase analytics" action="Recent invoices" onAction={() => goTo('/(app)/documents')}>
                <Text style={styles.analyticsLabel}>Monthly recorded purchases · totals stay separated by currency</Text>
                {monthly.length ? monthly.map((item, index) => <View key={`${item.month}-${item.currency ?? 'unknown'}-${index}`} style={styles.monthRow}><View style={styles.monthHead}><Text style={styles.rowTitle}>{new Date(`${item.month}-01T00:00:00`).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}</Text><Text style={styles.rowMeta}>{amount(item.amount, item.currency)}</Text></View><View style={styles.barTrack}><View style={[styles.bar, { width: `${Math.max(4, item.amount / maxMonthly * 100)}%` }]} /></View></View>) : <Text style={styles.emptyHint}>Add purchase dates and amounts to see monthly activity.</Text>}
                <Text style={styles.subsectionTitle}>Category spending</Text>
                {summary.categorySpending.length ? summary.categorySpending.slice(0, 5).map((item, index) => <View key={`${item.category}-${item.currency ?? 'unknown'}-${index}`} style={styles.categoryRow}><Text numberOfLines={1} style={styles.categoryName}>{item.category}</Text><Text style={styles.categoryAmount}>{amount(item.amount, item.currency)}</Text></View>) : <Text style={styles.emptyHint}>Product categories and prices will appear here when recorded.</Text>}
              </Panel>
            </View>

            <View style={[styles.twoColumns, wide && styles.twoColumnsWide]}>
              <Panel title="Recent invoices and receipts" action="View documents" onAction={() => goTo('/(app)/documents')}>
                {summary.recentInvoices.length ? summary.recentInvoices.map(doc => <Pressable key={doc.id} accessibilityRole="button" onPress={() => goTo({ pathname: '/(app)/document/[id]', params: { id: doc.id } })} style={styles.listRow}><View style={styles.rowMain}><Text numberOfLines={1} style={styles.rowTitle}>{doc.title}</Text><Text style={styles.rowMeta}>{doc.seller_name || 'Merchant not added'} · {shortDate(doc.purchase_date)}</Text></View><Text style={styles.amountText}>{doc.total_amount === null ? '—' : amount(doc.total_amount, doc.ai_extraction_status === 'confirmed' ? doc.confirmed_currency : null)}</Text></Pressable>) : <Text style={styles.emptyHint}>No invoices or receipts yet.</Text>}
              </Panel>
              <Panel title="Recent purchases" action="Products" onAction={() => goTo('/(app)/products')}>
                {summary.recentPurchases.length ? summary.recentPurchases.map(event => <Pressable key={event.id} accessibilityRole="button" onPress={() => event.documentId ? goTo({ pathname: '/(app)/document/[id]', params: { id: event.documentId } }) : goTo('/(app)/products')} style={styles.listRow}><View style={styles.rowMain}><Text numberOfLines={1} style={styles.rowTitle}>{event.label}</Text><Text style={styles.rowMeta}>{event.category} · {shortDate(event.date)}</Text></View><Text style={styles.amountText}>{event.amount === null ? 'Amount not recorded' : amount(event.amount, event.currency)}</Text></Pressable>) : <Text style={styles.emptyHint}>Recorded purchases will appear here.</Text>}
              </Panel>
            </View>

            <View style={styles.quickActions}><Text style={styles.sectionTitle}>Quick actions</Text><View style={styles.quickRow}><Action label="Upload document" onPress={() => goTo('/(app)/new-document')} /><Action label="Add product" secondary onPress={() => goTo('/(app)/new-product')} /><Action label="Add warranty" secondary onPress={() => goTo('/(app)/new-warranty')} /><Action label="View warranties" secondary onPress={() => goTo('/(app)/warranties')} /></View></View>
          </> : null}
    </ScrollView>
  </SafeAreaView>;
}

function Panel({ title, action, onAction, children }: { title: string; action: string; onAction: () => void; children: React.ReactNode }) {
  return <View style={styles.panel}><View style={styles.panelHeader}><Text style={styles.panelTitle}>{title}</Text><Pressable accessibilityRole="button" onPress={onAction} style={styles.panelAction}><Text style={styles.linkText}>{action}</Text></Pressable></View>{children}</View>;
}
function Action({ label, onPress, secondary = false }: { label: string; onPress: () => void; secondary?: boolean }) {
  return <Pressable accessibilityRole="button" onPress={onPress} style={[styles.action, secondary && styles.actionSecondary]}><Text style={[styles.actionText, secondary && styles.actionSecondaryText]}>{label}</Text></Pressable>;
}
function Shortcut({ label, onPress }: { label: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" onPress={onPress} style={styles.shortcut}><Text style={styles.shortcutText}>{label}</Text></Pressable>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f5f7f3' }, content: { width: '100%', maxWidth: 1120, alignSelf: 'center', paddingHorizontal: 20, paddingBottom: 44 }, wideContent: { maxWidth: 1320, paddingHorizontal: 34 },
  topbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 14, paddingBottom: 22 }, topActions: { flexDirection: 'row', alignItems: 'center', gap: 8 }, notificationButton: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 11, borderRadius: 12, backgroundColor: '#e5eee8' }, notificationText: { color: GREEN, fontSize: 10, fontWeight: '700' }, brand: { color: GREEN, fontSize: 12, fontWeight: '900', letterSpacing: 2.4 }, tagline: { color: '#78877e', marginTop: 4, fontSize: 11 }, avatar: { width: 42, height: 42, borderRadius: 22, backgroundColor: '#dceae3', alignItems: 'center', justifyContent: 'center' }, avatarText: { color: GREEN, fontSize: 16, fontWeight: '700' },
  welcome: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 14, marginBottom: 20 }, welcomeCopy: { flex: 1, minWidth: 220 }, eyebrow: { color: '#688177', fontSize: 10, fontWeight: '800', letterSpacing: 1.8, marginBottom: 7 }, heading: { color: '#20332a', fontSize: 27, fontWeight: '700' }, subheading: { color: '#748179', fontSize: 13, marginTop: 5 }, upload: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 14, paddingHorizontal: 17, backgroundColor: GREEN }, uploadPlus: { color: '#fff', fontSize: 20 }, uploadText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  sectionTop: { marginTop: 7, marginBottom: 12 }, sectionTitle: { color: '#293a32', fontSize: 18, fontWeight: '700' }, muted: { color: '#7a8980', fontSize: 12, marginTop: 4 }, metricGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 }, metric: { minHeight: 122, padding: 14, borderRadius: 16, borderWidth: 1, borderColor: '#e8ede9', backgroundColor: '#fff' }, metricDot: { width: 8, height: 8, borderRadius: 5, backgroundColor: GREEN, marginBottom: 9 }, dot_green: { backgroundColor: '#4b927b' }, dot_blue: { backgroundColor: '#6989a5' }, dot_amber: { backgroundColor: '#c28c38' }, dot_red: { backgroundColor: '#bd6759' }, dot_slate: { backgroundColor: '#819087' }, metricValue: { color: '#263a30', fontSize: 23, fontWeight: '800' }, metricLabel: { color: '#35483d', fontSize: 12, fontWeight: '700', marginTop: 3 }, metricSub: { color: '#849188', fontSize: 10, marginTop: 4 }, purchaseMetric: { justifyContent: 'center' }, purchaseIcon: { color: GREEN, fontSize: 17, fontWeight: '800', marginBottom: 4 }, purchaseTotal: { color: GREEN, fontSize: 12, fontWeight: '700', marginTop: 5 },
  twoColumns: { gap: 13, marginTop: 14 }, twoColumnsWide: { flexDirection: 'row', alignItems: 'stretch' }, panel: { flex: 1, minWidth: 0, marginTop: 13, padding: 15, borderRadius: 17, backgroundColor: '#fff', borderWidth: 1, borderColor: '#e9eeea' }, panelHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 8 }, panelTitle: { flex: 1, color: '#293a32', fontSize: 16, fontWeight: '700' }, panelAction: { padding: 3 }, linkText: { color: GREEN, fontSize: 11, fontWeight: '700' },
  documentRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, borderTopWidth: 1, borderTopColor: '#f0f3f0' }, docIcon: { width: 40, height: 42, borderRadius: 11, backgroundColor: '#edf4ef', alignItems: 'center', justifyContent: 'center' }, docIconText: { color: '#4a7e68', fontSize: 9, fontWeight: '800' }, rowMain: { flex: 1, minWidth: 0 }, rowTitle: { color: '#35463d', fontSize: 12, fontWeight: '700' }, rowMeta: { color: '#859188', fontSize: 10, marginTop: 4 }, badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 5 }, badge: { fontSize: 9, fontWeight: '700', textTransform: 'capitalize' }, amountCell: { maxWidth: 120, alignItems: 'flex-end' }, amountText: { maxWidth: 140, color: '#435a4c', fontSize: 11, fontWeight: '700' },
  searchLink: { minHeight: 38, borderTopWidth: 1, borderTopColor: '#f0f3f0', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 }, linkArrow: { color: GREEN, fontSize: 21 }, listRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, borderTopWidth: 1, borderTopColor: '#f0f3f0' }, days: { color: GREEN, fontSize: 11, fontWeight: '700' }, daysSoon: { color: '#b07921' }, shortcutRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, borderTopWidth: 1, borderTopColor: '#f0f3f0', paddingTop: 11, marginTop: 2 }, shortcut: { paddingHorizontal: 9, paddingVertical: 7, borderRadius: 11, backgroundColor: '#edf4ef' }, shortcutText: { color: GREEN, fontSize: 9, fontWeight: '700' },
  activityGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 }, activityCell: { width: '31.5%', minHeight: 62, padding: 8, borderRadius: 11, backgroundColor: '#f6f8f5' }, activityCount: { color: '#385f4e', fontSize: 16, fontWeight: '800' }, activityLabel: { color: '#7b8981', fontSize: 9, marginTop: 3 }, attentionList: { marginTop: 8 }, activityHint: { color: '#839088', fontSize: 10, lineHeight: 15, marginTop: 12 }, analyticsLabel: { color: '#859188', fontSize: 10, lineHeight: 15, marginBottom: 7 }, monthRow: { paddingVertical: 8, borderTopWidth: 1, borderTopColor: '#f0f3f0' }, monthHead: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 }, barTrack: { height: 5, backgroundColor: '#edf2ee', borderRadius: 4, marginTop: 7, overflow: 'hidden' }, bar: { height: 5, backgroundColor: '#65a48a', borderRadius: 4 }, subsectionTitle: { color: '#526359', fontSize: 12, fontWeight: '700', marginTop: 12, marginBottom: 3 }, categoryRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 10, paddingVertical: 7, borderTopWidth: 1, borderTopColor: '#f0f3f0' }, categoryName: { flex: 1, color: '#65746b', fontSize: 10 }, categoryAmount: { color: '#46594e', fontSize: 10, fontWeight: '700' }, emptyHint: { color: '#859188', fontSize: 11, lineHeight: 17, paddingVertical: 11 },
  quickActions: { marginTop: 20 }, quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }, action: { minHeight: 42, minWidth: 130, flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12, borderRadius: 12, backgroundColor: GREEN }, actionSecondary: { backgroundColor: '#e5eee8' }, actionText: { color: '#fff', fontSize: 11, fontWeight: '700' }, actionSecondaryText: { color: GREEN }, emptyPanel: { marginTop: 16, backgroundColor: '#fff', borderRadius: 17, padding: 17, borderWidth: 1, borderColor: '#e9eeea' }, emptyTitle: { color: '#293a32', fontSize: 16, fontWeight: '700' }, state: { minHeight: 190, alignItems: 'center', justifyContent: 'center', padding: 25, backgroundColor: '#fff', borderRadius: 17, gap: 10 }, stateTitle: { color: '#293a32', fontSize: 17, fontWeight: '700' }, stateText: { color: '#78867e', fontSize: 12, lineHeight: 18, textAlign: 'center' }, inlineError: { padding: 11, borderRadius: 11, backgroundColor: '#fff0ed', marginBottom: 8 }, inlineErrorText: { color: '#a44c40', fontSize: 11 },
});
