import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button, Card, Chip, Field, ListRow, PageHeader, ScrollScreen, SearchField, SkeletonList, StateView, type IconName } from '@/src/components/ui';
import { documentTypeMeta } from '@/lib/ui/status';
import { space, type } from '@/lib/ui/tokens';
import { EMPTY_SEARCH_FILTERS, type SearchCategory, type SearchFilters, type SearchSort } from '@/lib/search/model';
import { searchLifeLedger, type LifeLedgerSearchResult, type SearchDocument, type SearchProduct, type SearchWarranty } from '@/lib/supabase/services/search';
import { useAppTheme } from '@/lib/settings/theme';
import { useRegionalSettings } from '@/lib/settings/regional';

const CATEGORIES: { key: SearchCategory; label: string }[] = [
  { key: 'all', label: 'All' }, { key: 'documents', label: 'Documents' },
  { key: 'products', label: 'Products' }, { key: 'warranties', label: 'Warranties' },
];
const SORTS: { key: SearchSort; label: string }[] = [
  { key: 'newest', label: 'Newest' }, { key: 'oldest', label: 'Oldest' },
  { key: 'alphabetical', label: 'A–Z' }, { key: 'expiry', label: 'Expiry' },
  { key: 'purchase', label: 'Purchase' }, { key: 'amount', label: 'Amount' },
];
function sortOptionsFor(category: SearchCategory) {
  if (category === 'documents') return SORTS.filter((item) => item.key !== 'expiry');
  if (category === 'products') return SORTS.filter((item) => item.key !== 'expiry' && item.key !== 'amount');
  if (category === 'warranties') return SORTS.filter((item) => item.key !== 'purchase' && item.key !== 'amount');
  return SORTS;
}

export default function UnifiedSearchScreen() {
  const { colors } = useAppTheme();
  const regional = useRegionalSettings();
  const router = useRouter();
  // Optional ?q= from the overview search box.
  const params = useLocalSearchParams<{ q?: string }>();
  const initialQuery = typeof params.q === 'string' ? params.q.slice(0, 200) : '';
  const [query, setQuery] = useState(initialQuery);
  const [debounced, setDebounced] = useState<{ query: string; filters: SearchFilters }>({ query: initialQuery, filters: { ...EMPTY_SEARCH_FILTERS } });
  const [category, setCategory] = useState<SearchCategory>('all');
  const [sort, setSort] = useState<SearchSort>('newest');
  const [filters, setFilters] = useState<SearchFilters>({ ...EMPTY_SEARCH_FILTERS });
  const [advanced, setAdvanced] = useState(false);
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<LifeLedgerSearchResult | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [settledRequestKey, setSettledRequestKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const pageSize = 20;
  // Text and filter fields are debounced together, so typing a seller or date does not query on every keystroke.
  const request = useMemo(() => ({ query: debounced.query, filters: debounced.filters, sort, page, pageSize }), [debounced, sort, page]);
  const requestKey = JSON.stringify({ ...request, retryKey });
  const loading = settledRequestKey !== requestKey;
  const visibleSorts = sortOptionsFor(category);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced({ query, filters }), 300);
    return () => clearTimeout(timer);
  }, [query, filters]);

  useEffect(() => {
    let active = true;
    void searchLifeLedger(request, { timeZone: regional.timeZone }).then((response) => {
      if (!active) return;
      if (response.error) { setError(response.error); setResult(null); }
      else { setError(null); setResult(response.data); }
    }).catch((cause) => {
      if (active) { setError(cause instanceof Error ? cause.message : 'Search could not be completed.'); setResult(null); }
    }).finally(() => { if (active) setSettledRequestKey(requestKey); });
    return () => { active = false; };
  }, [request, requestKey, regional.timeZone]);

  const counts = result ? {
    documents: result.documents.count,
    products: result.products.count,
    warranties: result.warranties.count,
    all: result.documents.count + result.products.count + result.warranties.count,
  } : null;
  const visibleCount = counts?.[category] ?? 0;
  const hasMore = result ? category === 'all'
    ? result.documents.items.length + page * pageSize < result.documents.count || result.products.items.length + page * pageSize < result.products.count || result.warranties.items.length + page * pageSize < result.warranties.count
    : result[category].items.length + page * pageSize < result[category].count : false;
  const dateFiltersActive = useMemo(() => filters.documentType !== 'all' || filters.warrantyStatus !== 'all' || filters.uncoveredOnly ||
    Object.entries(filters).some(([key, value]) => key !== 'documentType' && key !== 'warrantyStatus' && key !== 'uncoveredOnly' && value !== '' && value !== false), [filters]);

  function changeFilter<K extends keyof SearchFilters>(key: K, value: SearchFilters[K]) {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(0);
  }
  function clearAll() {
    setQuery(''); setFilters({ ...EMPTY_SEARCH_FILTERS }); setDebounced({ query: '', filters: { ...EMPTY_SEARCH_FILTERS } }); setSort('newest'); setPage(0);
  }
  function openDocument(item: SearchDocument) { router.push({ pathname: '/(app)/document/[id]', params: { id: item.id } }); }
  function openProduct(item: SearchProduct) { router.push({ pathname: '/(app)/product/[id]', params: { id: item.id } }); }
  function openWarranty(item: SearchWarranty) { router.push({ pathname: '/(app)/warranty/[id]', params: { id: item.id } }); }

  // A new ?q= (e.g. another search from the overview) replaces the current text; adjusted during render, not in an effect.
  const [seenQuery, setSeenQuery] = useState(params.q);
  if (params.q !== seenQuery) {
    setSeenQuery(params.q);
    if (typeof params.q === 'string') { setQuery(params.q.slice(0, 200)); setPage(0); }
  }

  return <ScrollScreen maxWidth={1000}>
    <PageHeader eyebrow="Unified search" title="Search everything" subtitle="Find documents, products and warranty coverage in one place." />
    <SearchField value={query} onChangeText={(value) => { setQuery(value); setPage(0); }} placeholder="Name, seller, invoice, brand, serial, provider…" accessibilityLabel="Search documents, products, and warranties" />

    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
      {CATEGORIES.map((item) => <Chip key={item.key} label={`${item.label}${counts ? ` · ${counts[item.key]}` : ''}`} selected={category === item.key}
        onPress={() => { setCategory(item.key); if (!sortOptionsFor(item.key).some((option) => option.key === sort)) setSort('newest'); setPage(0); }} />)}
    </ScrollView>

    <View style={styles.toolbar}>
      <Text style={[type.label, { color: colors.textMuted }]}>{counts ? `${visibleCount} ${visibleCount === 1 ? 'result' : 'results'}` : 'Search results'}</Text>
      <Button size="sm" variant={advanced || dateFiltersActive ? 'ghost' : 'secondary'} icon="options-outline" label={advanced ? 'Hide filters' : dateFiltersActive ? 'Filters on' : 'Filters'} onPress={() => setAdvanced((value) => !value)} />
    </View>
    {advanced ? <Card style={styles.filterPanel}>
      {category === 'all' || category === 'documents' ? <FilterGroup title="Documents">
        <View style={styles.chips}>{[['all','All types'],['invoice','Invoice'],['receipt','Receipt'],['warranty','Warranty'],['other','Other']].map(([value,label]) => <Chip key={value} label={label} selected={filters.documentType === value} onPress={() => changeFilter('documentType', value)} />)}</View>
        <FilterInput label="Seller" value={filters.seller} onChange={(value) => changeFilter('seller', value)} placeholder="Seller name" />
        <View style={styles.inputRow}><FilterInput label="Purchase from" value={filters.purchaseFrom} onChange={(value) => changeFilter('purchaseFrom', value)} placeholder="YYYY-MM-DD" /><FilterInput label="Purchase to" value={filters.purchaseTo} onChange={(value) => changeFilter('purchaseTo', value)} placeholder="YYYY-MM-DD" /></View>
        <View style={styles.inputRow}><FilterInput label="Minimum amount" value={filters.amountMin} onChange={(value) => changeFilter('amountMin', value)} placeholder="0.00" numeric /><FilterInput label="Maximum amount" value={filters.amountMax} onChange={(value) => changeFilter('amountMax', value)} placeholder="0.00" numeric /></View>
        <View style={styles.inputRow}><FilterInput label="Created from" value={filters.documentCreatedFrom} onChange={(value) => changeFilter('documentCreatedFrom', value)} placeholder="YYYY-MM-DD" /><FilterInput label="Created to" value={filters.documentCreatedTo} onChange={(value) => changeFilter('documentCreatedTo', value)} placeholder="YYYY-MM-DD" /></View>
      </FilterGroup> : null}
      {category === 'all' || category === 'products' ? <FilterGroup title="Products">
        <View style={styles.inputRow}><FilterInput label="Brand" value={filters.brand} onChange={(value) => changeFilter('brand', value)} placeholder="Brand" /><FilterInput label="Category" value={filters.productCategory} onChange={(value) => changeFilter('productCategory', value)} placeholder="Category" /></View>
        <View style={styles.inputRow}><FilterInput label="Created from" value={filters.productCreatedFrom} onChange={(value) => changeFilter('productCreatedFrom', value)} placeholder="YYYY-MM-DD" /><FilterInput label="Created to" value={filters.productCreatedTo} onChange={(value) => changeFilter('productCreatedTo', value)} placeholder="YYYY-MM-DD" /></View>
        <View style={styles.chips}><Chip label="Only uncovered products" icon={filters.uncoveredOnly ? 'checkbox' : 'square-outline'} selected={filters.uncoveredOnly} onPress={() => changeFilter('uncoveredOnly', !filters.uncoveredOnly)} /></View>
      </FilterGroup> : null}
      {category === 'all' || category === 'warranties' ? <FilterGroup title="Warranties">
        <View style={styles.chips}>{[['all','All'],['active','Active'],['expiring_soon','Expiring soon'],['expired','Expired']].map(([value,label]) => <Chip key={value} label={label} selected={filters.warrantyStatus === value} onPress={() => changeFilter('warrantyStatus', value as SearchFilters['warrantyStatus'])} />)}</View>
        <View style={styles.inputRow}><FilterInput label="Expiry from" value={filters.expiryFrom} onChange={(value) => changeFilter('expiryFrom', value)} placeholder="YYYY-MM-DD" /><FilterInput label="Expiry to" value={filters.expiryTo} onChange={(value) => changeFilter('expiryTo', value)} placeholder="YYYY-MM-DD" /></View>
        <FilterInput label="Linked product" value={filters.linkedProduct} onChange={(value) => changeFilter('linkedProduct', value)} placeholder="Product name" />
      </FilterGroup> : null}
      <View style={styles.clearAll}><Button size="sm" variant="secondary" icon="close" label="Clear all filters" onPress={clearAll} /></View>
    </Card> : null}

    <View style={styles.sortRow}><Text style={[type.overline, { color: colors.textSubtle }]}>SORT</Text><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.sortOptions}>{visibleSorts.map((item) => <Chip key={item.key} label={item.label} selected={sort === item.key} onPress={() => { setSort(item.key); setPage(0); }} />)}</ScrollView></View>

    {loading ? <SkeletonList rows={4} label="Loading search results" />
      : error ? <Card><StateView kind="error" title="Search failed" message={error} actionLabel="Try again" onAction={() => setRetryKey((value) => value + 1)} /></Card>
      : !visibleCount ? <Card><StateView kind="empty" icon="search-outline" title={query || dateFiltersActive ? 'No matching records' : 'Nothing to show yet'} message={query || dateFiltersActive ? 'Try another search or clear some filters.' : 'Your documents, products, and warranties will appear here.'}
          actionLabel={query || dateFiltersActive ? 'Clear search' : undefined} onAction={clearAll} /></Card>
      : <>
        {(category === 'all' || category === 'documents') && result?.documents.items.length ? <ResultGroup title="Documents" count={result.documents.count}>
          {result.documents.items.map((item, index) => <ListRow key={`document-${item.id}`} first={index === 0} icon={documentTypeMeta(item.document_type).icon as IconName} title={item.title} meta={[documentTypeMeta(item.document_type).label, item.seller_name, item.invoice_number, item.purchase_date ? regional.formatDate(item.purchase_date) : null, item.total_amount == null ? null : regional.formatAmount(item.total_amount, null).text].filter(Boolean).join(' · ') || 'No additional details'} onPress={() => openDocument(item)} />)}
        </ResultGroup> : null}
        {(category === 'all' || category === 'products') && result?.products.items.length ? <ResultGroup title="Products" count={result.products.count}>
          {result.products.items.map((item, index) => <ListRow key={`product-${item.id}`} first={index === 0} icon="cube-outline" iconTone="info" title={item.product_name} meta={[item.brand, item.model_number, item.serial_number, item.category].filter(Boolean).join(' · ') || 'No additional details'} onPress={() => openProduct(item)} />)}
        </ResultGroup> : null}
        {(category === 'all' || category === 'warranties') && result?.warranties.items.length ? <ResultGroup title="Warranties" count={result.warranties.count}>
          {result.warranties.items.map((item, index) => <ListRow key={`warranty-${item.id}`} first={index === 0} icon="ribbon-outline" title={item.products?.product_name ?? 'Product warranty'} meta={[item.provider_name, item.warranty_type, item.expiry_date ? `expires ${regional.formatDate(item.expiry_date)}` : null].filter(Boolean).join(' · ') || 'No additional details'} onPress={() => openWarranty(item)} />)}
        </ResultGroup> : null}
        <View style={styles.pagination}>
          <Button size="sm" variant="secondary" icon="chevron-back" label="Previous" disabled={page === 0} onPress={() => setPage((value) => Math.max(0, value - 1))} />
          <Text style={[type.caption, { color: colors.textMuted }]}>Page {page + 1}</Text>
          <Button size="sm" variant="secondary" label="Next" disabled={!hasMore} onPress={() => setPage((value) => value + 1)} />
        </View>
      </>}
  </ScrollScreen>;
}

function FilterGroup({ title, children }: { title: string; children: ReactNode }) {
  const { colors } = useAppTheme();
  return <View style={styles.group}><Text style={[type.overline, { color: colors.textSubtle }]}>{title.toUpperCase()}</Text>{children}</View>;
}
function FilterInput({ label, value, onChange, placeholder, numeric = false }: { label: string; value: string; onChange: (value: string) => void; placeholder: string; numeric?: boolean }) {
  return <Field label={label} keyboardType={numeric ? 'decimal-pad' : 'default'} value={value} onChangeText={onChange} placeholder={placeholder} autoCapitalize="none" style={styles.filterField} />;
}
function ResultGroup({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  const { colors } = useAppTheme();
  return <Card style={styles.resultGroup}>
    <Text accessibilityRole="header" style={[type.heading, { color: colors.text }]}>{title}<Text style={[type.body, { color: colors.textMuted }]}> · {count}</Text></Text>
    <View style={styles.resultList}>{children}</View>
  </Card>;
}

const styles = StyleSheet.create({
  tabs: { gap: space.sm, paddingVertical: space.md },
  toolbar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm, marginBottom: space.sm },
  filterPanel: { marginBottom: space.sm },
  group: { marginBottom: space.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.sm },
  inputRow: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md },
  filterField: { flex: 1, minWidth: 140 },
  clearAll: { alignItems: 'flex-end' },
  sortRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.xs, marginBottom: space.md },
  sortOptions: { gap: space.xs, alignItems: 'center' },
  resultGroup: { marginBottom: space.md },
  resultList: { marginTop: space.xs },
  pagination: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: space.lg, paddingVertical: space.lg },
});
