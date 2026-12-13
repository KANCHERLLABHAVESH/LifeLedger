import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, ScrollView, StyleSheet, View } from 'react-native';
import { listProducts, type ProductRecord } from '@/lib/supabase/services/products';
import { listWarranties, type WarrantyRecord } from '@/lib/supabase/services/warranties';
import { getWarrantyStatus, type WarrantyStatus } from '@/lib/warranties/logic';
import { Button, Card, Chip, ChipRow, Field, ListRow, PageHeader, Screen, SearchField, SkeletonList, StateView, StatusBadge, usePageLayout } from '@/src/components/ui';
import { warrantyStatusMeta } from '@/lib/ui/status';
import { space } from '@/lib/ui/tokens';
import { useRegionalSettings } from '@/lib/settings/regional';
import { calendarToday } from '@/lib/settings/model';

const FILTERS = ['all', 'active', 'expiring_soon', 'expired', 'unknown', 'no_warranty'] as const;
function productStatus(warranties: WarrantyRecord[], productId: string, today: Date): WarrantyStatus | 'no_warranty' {
  const records = warranties.filter(w => w.product_id === productId);
  if (!records.length) return 'no_warranty';
  for (const status of ['active', 'expiring_soon', 'expired'] as const) if (records.some(w => getWarrantyStatus(w.expiry_date, today) === status)) return status;
  return 'unknown';
}
export default function ProductsScreen() {
  const { contentStyle } = usePageLayout(1050);
  const [showFilters, setShowFilters] = useState(false);
  const regional = useRegionalSettings();
  const router = useRouter(); const params = useLocalSearchParams<{ filter?: string }>(); const filter = (FILTERS as readonly string[]).includes(params.filter ?? '') ? params.filter as (typeof FILTERS)[number] : 'all'; const setFilter = (next: (typeof FILTERS)[number]) => router.setParams({ filter: next === 'all' ? undefined : next }); const [items, setItems] = useState<ProductRecord[]>([]); const [warranties, setWarranties] = useState<WarrantyRecord[]>([]); const [query, setQuery] = useState(''); const [category, setCategory] = useState('all'); const [sort, setSort] = useState<'purchase' | 'expiry'>('purchase'); const [dateFrom, setDateFrom] = useState(''); const [dateTo, setDateTo] = useState(''); const [loading, setLoading] = useState(true); const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => { setLoading(true); try { const [p, w] = await Promise.all([listProducts(), listWarranties()]); setError(p.error ?? w.error); if (p.data) setItems(p.data); if (w.data) setWarranties(w.data); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Products could not be loaded.'); } finally { setLoading(false); } }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const filtered = useMemo(() => items.filter(p => {
    const term = query.trim().toLocaleLowerCase(); const match = [p.product_name, p.brand ?? '', p.model_number ?? '', p.merchant_name ?? ''].join(' ').toLocaleLowerCase().includes(term);
    const ws = warranties.filter(w => w.product_id === p.id); const status = productStatus(warranties, p.id, calendarToday(regional.timeZone));
    const dates = ws.map(w => w.expiry_date).filter((v): v is string => Boolean(v));
    const rangeMatch = (!dateFrom && !dateTo) || dates.some(d => (!dateFrom || d >= dateFrom) && (!dateTo || d <= dateTo));
    return match && (category === 'all' || p.category === category) && (filter === 'all' || status === filter) && rangeMatch;
  }).sort((a, b) => sort === 'purchase' ? (b.purchase_date ?? '').localeCompare(a.purchase_date ?? '') : (warranties.find(w => w.product_id === a.id)?.expiry_date ?? '9999').localeCompare(warranties.find(w => w.product_id === b.id)?.expiry_date ?? '9999')), [items, warranties, query, category, filter, sort, dateFrom, dateTo, regional.timeZone]);
  const categories = Array.from(new Set(items.map(p => p.category).filter((x): x is string => Boolean(x))));
  const filtersActive = category !== 'all' || Boolean(dateFrom) || Boolean(dateTo) || sort !== 'purchase';
  const clearAll = () => { setQuery(''); setFilter('all'); setCategory('all'); setDateFrom(''); setDateTo(''); setSort('purchase'); };
  return <Screen><FlatList data={loading && !items.length ? [] : filtered} keyExtractor={p => p.id} contentContainerStyle={[contentStyle, styles.list]} keyboardShouldPersistTaps="handled" ListHeaderComponent={<>
    <PageHeader eyebrow="Coverage" title="Products" subtitle={`${items.length} registered ${items.length === 1 ? 'product' : 'products'}`}
      actions={<><Button label="Search all" icon="search-outline" variant="secondary" onPress={() => router.push('/(app)/search')} /><Button label="Add product" icon="add" onPress={() => router.push('/(app)/new-product')} /></>} />
    <View style={styles.searchRow}>
      <View style={styles.flex}><SearchField value={query} onChangeText={setQuery} placeholder="Search name, brand, model, store" accessibilityLabel="Search products" /></View>
      <Button label={showFilters ? 'Hide' : filtersActive ? 'Filters on' : 'Filters'} icon="options-outline" variant={showFilters || filtersActive ? 'ghost' : 'secondary'} onPress={() => setShowFilters(v => !v)} />
    </View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>{FILTERS.map(f => <Chip key={f} label={f === 'all' ? 'All' : warrantyStatusMeta(f).label} selected={filter === f} onPress={() => setFilter(f)} />)}</ScrollView>
    {showFilters ? <Card style={styles.filters}>
      <ChipRow label="Category"><Chip label="All categories" selected={category === 'all'} onPress={() => setCategory('all')} />{categories.map(c => <Chip key={c} label={c} selected={category === c} onPress={() => setCategory(c)} />)}</ChipRow>
      <ChipRow label="Sort"><Chip label="Purchase date" icon="calendar-outline" selected={sort === 'purchase'} onPress={() => setSort('purchase')} /><Chip label="Expiry date" icon="time-outline" selected={sort === 'expiry'} onPress={() => setSort('expiry')} /></ChipRow>
      <View style={styles.dateRow}>
        <Field style={styles.dateField} label="Expiry from" accessibilityLabel="Expiry from date" value={dateFrom} onChangeText={setDateFrom} placeholder="YYYY-MM-DD" />
        <Field style={styles.dateField} label="Expiry through" accessibilityLabel="Expiry through date" value={dateTo} onChangeText={setDateTo} placeholder="YYYY-MM-DD" />
      </View>
      <View style={styles.clear}><Button size="sm" variant="secondary" icon="close" label="Clear all filters" onPress={clearAll} /></View>
    </Card> : null}
  </>} ListEmptyComponent={loading ? <SkeletonList rows={4} label="Loading products" /> : error ? <Card><StateView kind="error" title="Products unavailable" message={error} actionLabel="Try again" onAction={() => void load()} /></Card>
    : <Card><StateView kind="empty" icon="cube-outline" title={items.length ? 'No matching products' : 'No products yet'} message={items.length ? 'No products match these filters.' : 'No products yet. Add the things you want to track.'}
      actionLabel={items.length ? 'Clear filters' : 'Add product'} onAction={items.length ? clearAll : () => router.push('/(app)/new-product')} /></Card>}
  renderItem={({ item }) => { const meta = warrantyStatusMeta(productStatus(warranties, item.id, calendarToday(regional.timeZone))); return <Card padded={false} style={styles.card}><ListRow first icon="cube-outline" iconTone={meta.tone === 'success' ? 'primary' : meta.tone === 'danger' ? 'danger' : meta.tone === 'warning' ? 'warning' : 'neutral'} title={item.product_name}
    meta={[item.brand, item.model_number, item.category, item.purchase_date ? regional.formatDate(item.purchase_date) : null].filter(Boolean).join(' · ') || 'Product details'}
    onPress={() => router.push({ pathname: '/(app)/product/[id]', params: { id: item.id } })} trailing={<StatusBadge meta={meta} />} /></Card>; }} /></Screen>;
}
const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  list: { gap: space.sm },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  chips: { gap: space.sm, paddingVertical: space.md },
  filters: { marginBottom: space.md },
  dateRow: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md },
  dateField: { flex: 1, minWidth: 160 },
  clear: { alignItems: 'flex-end', marginTop: space.md },
  card: { paddingHorizontal: space.sm },
});
