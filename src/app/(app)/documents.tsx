import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Badge, Button, Card, Chip, Icon, PageHeader, Screen, SearchField, SkeletonList, StateView, StatusBadge, usePageLayout, type IconName } from '@/src/components/ui';
import { filterDocuments, getDocumentListState, type DocumentFilter } from '@/lib/documents/list-model';
import { listDocuments, type DocumentRecord } from '@/lib/supabase/services/documents';
import { useAppTheme } from '@/lib/settings/theme';
import { useRegionalSettings } from '@/lib/settings/regional';
import { DOCUMENT_TYPES, documentTypeMeta, extractionStatusMeta, fileKindLabel, ocrStatusMeta } from '@/lib/ui/status';
import { radius, space, type, webTransition } from '@/lib/ui/tokens';

const FILTERS: { value: DocumentFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  ...DOCUMENT_TYPES.map((value) => ({ value, label: documentTypeMeta(value).plural })),
];

function DocumentCard({ document, onPress }: { document: DocumentRecord; onPress: () => void }) {
  const { colors } = useAppTheme();
  const regional = useRegionalSettings();
  const meta = documentTypeMeta(document.document_type);
  const formatDate = (value: string | null) => value ? regional.formatDate(value) : 'Date not added';
  return (
    <Card onPress={onPress} accessibilityLabel={`Open ${document.title}`} style={styles.card}>
      <View style={styles.cardTop}>
        <View style={[styles.fileTile, { backgroundColor: colors.primarySoft }]}>
          <Icon name={meta.icon as IconName} size={20} color={colors.primary} />
          <Text style={[styles.fileKind, { color: colors.primary }]}>{fileKindLabel(document.file_type)}</Text>
        </View>
        <View style={styles.cardCopy}>
          <Text numberOfLines={1} style={[type.label, { color: colors.text, fontSize: 14 }]}>{document.title}</Text>
          <Text numberOfLines={1} style={[type.caption, { color: colors.textMuted, marginTop: 3 }]}>{document.seller_name || 'Merchant not added'} · {formatDate(document.purchase_date)}</Text>
        </View>
      </View>
      <View style={styles.badges}>
        <Badge label={meta.label} tone="neutral" />
        <StatusBadge meta={ocrStatusMeta(document.extraction_status)} />
        {document.ai_extraction_status !== 'not_requested' ? <StatusBadge meta={extractionStatusMeta(document.ai_extraction_status)} /> : null}
      </View>
    </Card>
  );
}

export default function DocumentsDashboard() {
  const { colors } = useAppTheme();
  const router = useRouter();
  const { contentStyle, isDesktop } = usePageLayout();
  // Optional ?type= so other screens can open a pre-filtered list.
  const params = useLocalSearchParams<{ type?: string }>();
  const initialFilter = FILTERS.some((item) => item.value === params.type) ? params.type as DocumentFilter : 'all';
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<DocumentFilter>(initialFilter);

  const loadDocuments = useCallback(async (pullToRefresh = false) => {
    if (pullToRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const result = await listDocuments();
      if (result.error !== null) setError(result.error);
      else setDocuments(result.data ?? []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Your documents could not be loaded.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { void loadDocuments(); }, [loadDocuments]));

  const visibleDocuments = useMemo(() => filterDocuments(documents, query, filter), [documents, query, filter]);
  const listState = getDocumentListState(loading, error, documents, visibleDocuments);
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((item) => [item.value, item.value === 'all' ? documents.length : documents.filter((doc) => doc.document_type === item.value).length])), [documents]);

  function openDocument(id: string) {
    router.push({ pathname: '/(app)/document/[id]', params: { id } });
  }

  const header = (
    <View>
      <PageHeader eyebrow="Workspace" title="Documents" subtitle={`${documents.length} saved · invoices, receipts and warranty cards, stored privately.`}
        actions={<>
          <Button label="Search all" icon="search-outline" variant="secondary" onPress={() => router.push('/(app)/search')} />
          <Button label="Add document" icon="cloud-upload-outline" onPress={() => router.push('/(app)/new-document')} />
        </>} />
      <SearchField value={query} onChangeText={setQuery} placeholder="Search title, store, or notes" accessibilityLabel="Search documents" />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
        {FILTERS.map((item) => <Chip key={item.value} label={`${item.label} · ${counts[item.value] ?? 0}`} selected={filter === item.value} onPress={() => setFilter(item.value)} />)}
      </ScrollView>
    </View>
  );

  let emptyContent = null;
  if (listState === 'loading') emptyContent = <SkeletonList rows={5} label="Gathering your documents" />;
  if (listState === 'error') emptyContent = <Card><StateView kind="error" title="We couldn’t load your documents" message={error} actionLabel="Try again" onAction={() => void loadDocuments()} /></Card>;
  if (listState === 'empty') emptyContent = <Card><StateView kind="empty" icon="folder-open-outline" title="No documents yet" message="Add your first invoice, receipt, or warranty document to keep it safe and easy to find." actionLabel="Add your first document" onAction={() => router.push('/(app)/new-document')} /></Card>;
  if (listState === 'no-results') emptyContent = <Card><StateView kind="empty" icon="search-outline" title="No matches found" message="Try a different title, store name, or category." actionLabel="Clear filters" onAction={() => { setQuery(''); setFilter('all'); }} /></Card>;

  return (
    <Screen>
      <FlatList
        key={isDesktop ? 'grid' : 'list'}
        data={listState === 'ready' ? visibleDocuments : []}
        numColumns={isDesktop ? 2 : 1}
        columnWrapperStyle={isDesktop ? styles.columnWrapper : undefined}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={header}
        ListEmptyComponent={emptyContent ?? undefined}
        contentContainerStyle={[contentStyle, styles.list]}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl onRefresh={() => void loadDocuments(true)} refreshing={refreshing} tintColor={colors.primary} colors={[colors.primary]} />}
        renderItem={({ item }) => <View style={isDesktop ? styles.gridCell : undefined}><DocumentCard document={item} onPress={() => openDocument(item.id)} /></View>}
        showsVerticalScrollIndicator={false}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { gap: space.sm },
  filters: { gap: space.sm, paddingVertical: space.md },
  columnWrapper: { gap: space.md },
  gridCell: { flex: 1, minWidth: 0 },
  card: { padding: space.md, gap: space.sm, ...webTransition },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  fileTile: { width: 46, height: 50, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', gap: 1 },
  fileKind: { fontSize: 9, fontWeight: '800', letterSpacing: 0.4 },
  cardCopy: { flex: 1, minWidth: 0 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
});
