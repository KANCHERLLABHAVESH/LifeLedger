import { useFocusEffect } from 'expo-router';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { filterDocuments, getDocumentListState, type DocumentFilter } from '@/lib/documents/list-model';
import { showMessage } from '@/lib/platform/feedback';
import { useAuth } from '@/lib/auth/auth-provider';
import { signOut } from '@/lib/supabase/auth';
import { listDocuments, type DocumentRecord } from '@/lib/supabase/services/documents';

const FILTERS: { value: DocumentFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'invoice', label: 'Invoices' },
  { value: 'receipt', label: 'Receipts' },
  { value: 'warranty', label: 'Warranties' },
  { value: 'other', label: 'Other' },
];

const CATEGORY_LABELS: Record<string, string> = {
  invoice: 'Invoice', receipt: 'Receipt', warranty: 'Warranty', other: 'Other',
};

function formatDate(value: string | null): string {
  if (!value) return 'Date not added';
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function DocumentCard({ document, onPress, desktop }: { document: DocumentRecord; onPress: () => void; desktop: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Open ${document.title}`} onPress={onPress} style={({ pressed }) => [styles.documentCard, desktop && styles.desktopDocumentCard, pressed && styles.pressed]}>
      <View style={styles.documentIcon}><Text style={styles.documentIconText}>{document.file_type === 'application/pdf' ? 'PDF' : 'IMG'}</Text></View>
      <View style={styles.documentCopy}>
        <Text numberOfLines={1} style={styles.documentTitle}>{document.title}</Text>
        <Text numberOfLines={1} style={styles.documentMeta}>{document.seller_name || 'Merchant not added'} · {formatDate(document.purchase_date)}</Text>
      </View>
      <View style={styles.categoryBadge}><Text style={styles.categoryText}>{CATEGORY_LABELS[document.document_type] ?? 'Other'}</Text></View>
    </Pressable>
  );
}

export default function DocumentsDashboard() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const desktop = width >= 1050;
  const { session } = useAuth();
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<DocumentFilter>('all');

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
  const metadata = session?.user.user_metadata;
  const firstName = typeof metadata?.full_name === 'string' ? metadata.full_name.split(' ')[0] : null;

  function openDocument(id: string) {
    router.push({ pathname: '/(app)/document/[id]', params: { id } });
  }

  async function handleSignOut() {
    try {
      const result = await signOut();
      if (result.error) showMessage('Could not sign out', result.error);
    } catch (cause) {
      showMessage('Could not sign out', cause instanceof Error ? cause.message : 'Please try again.');
    }
  }

  const header = (
    <View>
      <View style={styles.topBar}>
        <View><Text style={styles.brand}>LIFELEDGER</Text><Text style={styles.brandSub}>Your important things, together.</Text></View>
        <Pressable accessibilityRole="button" accessibilityLabel="Sign out" onPress={() => void handleSignOut()} style={styles.avatar}><Text style={styles.avatarText}>{(firstName ?? session?.user.email ?? 'Y').slice(0, 1).toUpperCase()}</Text></Pressable>
      </View>
      <View style={styles.welcomeRow}>
        <View style={styles.welcomeCopy}>
          <Text style={styles.eyebrow}>YOUR DOCUMENTS</Text>
          <Text style={styles.heading}>Good to see you{firstName ? `, ${firstName}` : ''}.</Text>
          <Text style={styles.subtitle}>Keep every receipt and record close at hand.</Text>
        </View>
        <View style={styles.countCard}><Text style={styles.countNumber}>{documents.length}</Text><Text style={styles.countLabel}>SAVED</Text></View>
      </View>
      <Pressable accessibilityRole="button" onPress={() => router.push('/(app)/new-document')} style={({ pressed }) => [styles.addButton, pressed && styles.pressed]}>
        <Text style={styles.addIcon}>＋</Text><Text style={styles.addButtonText}>Add a document</Text>
      </Pressable>
      <View style={styles.moduleLinks}>
        <Pressable accessibilityRole="button" onPress={() => router.replace('/(app)')} style={styles.moduleLink}><Text style={styles.moduleLinkText}>Overview</Text></Pressable>
        <Pressable accessibilityRole="button" onPress={() => router.push('/(app)/coverage')} style={styles.moduleLink}><Text style={styles.moduleLinkText}>Warranty dashboard</Text></Pressable>
        <Pressable accessibilityRole="button" onPress={() => router.push('/(app)/products')} style={styles.moduleLink}><Text style={styles.moduleLinkText}>Products</Text></Pressable>
        <Pressable accessibilityRole="button" onPress={() => router.push('/(app)/warranties')} style={styles.moduleLink}><Text style={styles.moduleLinkText}>Warranties</Text></Pressable>
      </View>
      <View style={styles.sectionHeader}><Text style={styles.sectionTitle}>Recent documents</Text><Text style={styles.sectionCount}>{documents.length} total</Text></View>
      <View style={styles.searchBox}><Text style={styles.searchIcon}>⌕</Text><TextInput accessibilityLabel="Search documents" onChangeText={setQuery} placeholder="Search title, store, or notes" placeholderTextColor="#89958f" returnKeyType="search" style={styles.searchInput} value={query} /><Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => setQuery('')}><Text style={styles.clearSearch}>{query ? '×' : ''}</Text></Pressable></View>
      <FlatList
        contentContainerStyle={styles.filterList}
        data={FILTERS}
        horizontal
        keyExtractor={(item) => item.value}
        showsHorizontalScrollIndicator={false}
        renderItem={({ item }) => (
          <Pressable accessibilityRole="button" accessibilityState={{ selected: filter === item.value }} onPress={() => setFilter(item.value)} style={[styles.filterChip, filter === item.value && styles.filterChipSelected]}>
            <Text style={[styles.filterText, filter === item.value && styles.filterTextSelected]}>{item.label}</Text>
          </Pressable>
        )}
      />
    </View>
  );

  let emptyContent = null;
  if (listState === 'loading') emptyContent = <View style={styles.stateCard}><ActivityIndicator color={COLORS.green} /><Text style={styles.stateText}>Gathering your documents…</Text></View>;
  if (listState === 'error') emptyContent = <View style={styles.stateCard}><Text style={styles.stateEmoji}>↻</Text><Text style={styles.stateTitle}>We couldn’t load your documents</Text><Text style={styles.stateText}>{error}</Text><Pressable onPress={() => void loadDocuments()} style={styles.inlineButton}><Text style={styles.inlineButtonText}>Try again</Text></Pressable></View>;
  if (listState === 'empty') emptyContent = <View style={styles.stateCard}><Text style={styles.stateEmoji}>▤</Text><Text style={styles.stateTitle}>A little more room in your drawer</Text><Text style={styles.stateText}>Add your first invoice, receipt, or warranty document to keep it safe and easy to find.</Text><Pressable onPress={() => router.push('/(app)/new-document')} style={styles.inlineButton}><Text style={styles.inlineButtonText}>Add your first document</Text></Pressable></View>;
  if (listState === 'no-results') emptyContent = <View style={styles.stateCard}><Text style={styles.stateEmoji}>⌕</Text><Text style={styles.stateTitle}>No matches found</Text><Text style={styles.stateText}>Try a different title, store name, or category.</Text></View>;

  return (
    <SafeAreaView edges={['top']} style={styles.screen}>
      <View style={styles.shell}>
        <FlatList
          style={styles.feed}
          data={visibleDocuments}
          numColumns={desktop ? 2 : 1}
          columnWrapperStyle={desktop ? styles.columnWrapper : undefined}
          keyExtractor={(item) => item.id}
          ListHeaderComponent={header}
          ListEmptyComponent={emptyContent ?? undefined}
          contentContainerStyle={[styles.listContent, width >= 720 && styles.tabletListContent, desktop && styles.desktopListContent]}
          refreshControl={<RefreshControl onRefresh={() => void loadDocuments(true)} refreshing={refreshing} tintColor={COLORS.green} />}
          renderItem={({ item }) => <DocumentCard document={item} desktop={desktop} onPress={() => openDocument(item.id)} />}
          showsVerticalScrollIndicator={false}
        />
      </View>
    </SafeAreaView>
  );
}

const COLORS = { green: '#176b5b' };
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f5f7f3' }, shell: { flex: 1 }, feed: { flex: 1 }, listContent: { paddingHorizontal: 20, paddingBottom: 36 }, tabletListContent: { width: '100%', maxWidth: 980, alignSelf: 'center' }, desktopListContent: { maxWidth: 1280, paddingHorizontal: 38, paddingBottom: 50 }, columnWrapper: { gap: 13 },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 14, paddingBottom: 24 }, brand: { color: '#176b5b', letterSpacing: 2.5, fontWeight: '800', fontSize: 12 }, brandSub: { marginTop: 4, fontSize: 12, color: '#718078' }, avatar: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: '#dceae3' }, avatarText: { color: '#176b5b', fontWeight: '700', fontSize: 16 },
  welcomeRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 20 }, welcomeCopy: { flex: 1 }, eyebrow: { fontSize: 10, letterSpacing: 1.8, fontWeight: '700', color: '#688177', marginBottom: 8 }, heading: { color: '#1e3029', fontSize: 25, lineHeight: 31, fontWeight: '700' }, subtitle: { marginTop: 6, color: '#6c7a73', fontSize: 13, lineHeight: 19 }, countCard: { borderRadius: 18, backgroundColor: '#e5eee8', width: 74, height: 78, alignItems: 'center', justifyContent: 'center' }, countNumber: { fontSize: 25, fontWeight: '700', color: '#176b5b' }, countLabel: { marginTop: 2, fontSize: 9, letterSpacing: 1.3, color: '#648075', fontWeight: '700' },
  addButton: { minHeight: 56, borderRadius: 16, backgroundColor: '#176b5b', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, shadowColor: '#176b5b', shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 3 }, addIcon: { color: '#fff', fontSize: 22, lineHeight: 25 }, addButtonText: { color: '#fff', fontWeight: '700', fontSize: 15 }, pressed: { opacity: 0.82 }, moduleLinks: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }, moduleLink: { borderRadius: 12, backgroundColor: '#e5eee8', paddingHorizontal: 12, paddingVertical: 10 }, moduleLinkText: { color: '#176b5b', fontSize: 11, fontWeight: '700' },
  sectionHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 29, marginBottom: 13 }, sectionTitle: { color: '#26372f', fontSize: 18, fontWeight: '700' }, sectionCount: { color: '#86928b', fontSize: 12 },
  searchBox: { height: 48, backgroundColor: '#fff', borderRadius: 14, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 13, borderWidth: 1, borderColor: '#e6ebe7' }, searchIcon: { color: '#6f8278', fontSize: 25, marginRight: 8, lineHeight: 28 }, searchInput: { flex: 1, paddingVertical: 0, color: '#27372f', fontSize: 13 }, clearSearch: { color: '#73837a', fontSize: 20, width: 24, textAlign: 'right' },
  filterList: { paddingTop: 12, paddingBottom: 10, gap: 8 }, filterChip: { paddingHorizontal: 15, paddingVertical: 9, borderRadius: 20, backgroundColor: '#e9eeea' }, filterChipSelected: { backgroundColor: '#d6e8df' }, filterText: { fontSize: 12, color: '#66756d', fontWeight: '600' }, filterTextSelected: { color: '#176b5b' },
  documentCard: { minHeight: 77, backgroundColor: '#fff', borderRadius: 16, marginTop: 10, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 11, borderWidth: 1, borderColor: '#edf0ed' }, desktopDocumentCard: { flex: 1 }, documentIcon: { width: 45, height: 49, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: '#edf4ef' }, documentIconText: { color: '#457563', fontSize: 10, letterSpacing: 0.5, fontWeight: '800' }, documentCopy: { flex: 1 }, documentTitle: { color: '#293a32', fontSize: 14, fontWeight: '700' }, documentMeta: { marginTop: 5, color: '#829087', fontSize: 11 }, categoryBadge: { backgroundColor: '#f3f5f2', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 6 }, categoryText: { color: '#6f7c74', fontSize: 10, fontWeight: '600' },
  stateCard: { minHeight: 220, marginTop: 10, paddingHorizontal: 24, paddingVertical: 26, backgroundColor: '#fff', borderRadius: 18, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#edf0ed' }, stateEmoji: { color: '#60917d', fontSize: 30, marginBottom: 10 }, stateTitle: { textAlign: 'center', color: '#293a32', fontSize: 16, fontWeight: '700' }, stateText: { textAlign: 'center', color: '#7a8980', fontSize: 13, lineHeight: 19, marginTop: 8 }, inlineButton: { marginTop: 17, borderRadius: 12, backgroundColor: '#176b5b', paddingHorizontal: 17, paddingVertical: 11 }, inlineButtonText: { color: '#fff', fontWeight: '700', fontSize: 13 },
});
