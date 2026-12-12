import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { listProducts, type ProductRecord } from '@/lib/supabase/services/products';
import { listWarranties, type WarrantyRecord } from '@/lib/supabase/services/warranties';
import { getWarrantyStatus, type WarrantyStatus } from '@/lib/warranties/logic';

const FILTERS = ['all', 'active', 'expiring_soon', 'expired', 'unknown', 'no_warranty'] as const;
function productStatus(warranties: WarrantyRecord[], productId: string): WarrantyStatus | 'no_warranty' {
  const records = warranties.filter(w => w.product_id === productId);
  if (!records.length) return 'no_warranty';
  for (const status of ['active', 'expiring_soon', 'expired'] as const) if (records.some(w => getWarrantyStatus(w.expiry_date) === status)) return status;
  return 'unknown';
}
export default function ProductsScreen() {
  const router = useRouter(); const params = useLocalSearchParams<{ filter?: string }>(); const filter = (FILTERS as readonly string[]).includes(params.filter ?? '') ? params.filter as (typeof FILTERS)[number] : 'all'; const setFilter = (next: (typeof FILTERS)[number]) => router.setParams({ filter: next === 'all' ? undefined : next }); const [items, setItems] = useState<ProductRecord[]>([]); const [warranties, setWarranties] = useState<WarrantyRecord[]>([]); const [query, setQuery] = useState(''); const [category, setCategory] = useState('all'); const [sort, setSort] = useState<'purchase' | 'expiry'>('purchase'); const [dateFrom, setDateFrom] = useState(''); const [dateTo, setDateTo] = useState(''); const [loading, setLoading] = useState(true); const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => { setLoading(true); try { const [p, w] = await Promise.all([listProducts(), listWarranties()]); setError(p.error ?? w.error); if (p.data) setItems(p.data); if (w.data) setWarranties(w.data); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Products could not be loaded.'); } finally { setLoading(false); } }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  const filtered = useMemo(() => items.filter(p => {
    const term = query.trim().toLocaleLowerCase(); const match = [p.product_name, p.brand ?? '', p.model_number ?? '', p.merchant_name ?? ''].join(' ').toLocaleLowerCase().includes(term);
    const ws = warranties.filter(w => w.product_id === p.id); const status = productStatus(warranties, p.id);
    const dates = ws.map(w => w.expiry_date).filter((v): v is string => Boolean(v));
    const rangeMatch = (!dateFrom && !dateTo) || dates.some(d => (!dateFrom || d >= dateFrom) && (!dateTo || d <= dateTo));
    return match && (category === 'all' || p.category === category) && (filter === 'all' || status === filter) && rangeMatch;
  }).sort((a, b) => sort === 'purchase' ? (b.purchase_date ?? '').localeCompare(a.purchase_date ?? '') : (warranties.find(w => w.product_id === a.id)?.expiry_date ?? '9999').localeCompare(warranties.find(w => w.product_id === b.id)?.expiry_date ?? '9999')), [items, warranties, query, category, filter, sort, dateFrom, dateTo]);
  const categories = Array.from(new Set(items.map(p => p.category).filter((x): x is string => Boolean(x))));
  return <View style={s.screen}><FlatList data={filtered} keyExtractor={p => p.id} contentContainerStyle={s.content} ListHeaderComponent={<>
    <Text style={s.eyebrow}>YOUR INVENTORY</Text><Text style={s.title}>Products</Text><Text style={s.sub}>{items.length} registered products</Text>
    <Pressable onPress={() => router.push('/(app)/new-product')} style={s.primary}><Text style={s.primaryText}>＋  Add a product</Text></Pressable>
    <TextInput accessibilityLabel="Search products" value={query} onChangeText={setQuery} placeholder="Search name, brand, model, store" style={s.search} />
    <View style={s.row}>{FILTERS.map(f => <Pressable key={f} onPress={() => setFilter(f)} style={[s.chip, filter === f && s.selected]}><Text style={filter === f ? s.selectedText : s.chipText}>{f.replace('_', ' ')}</Text></Pressable>)}</View>
    <View style={s.row}><Pressable onPress={() => setCategory('all')} style={[s.chip, category === 'all' && s.selected]}><Text>All categories</Text></Pressable>{categories.map(c => <Pressable key={c} onPress={() => setCategory(c)} style={[s.chip, category === c && s.selected]}><Text>{c}</Text></Pressable>)}</View>
    <View style={s.row}><Pressable onPress={() => setSort('purchase')} style={[s.chip, sort === 'purchase' && s.selected]}><Text>Sort: purchase date</Text></Pressable><Pressable onPress={() => setSort('expiry')} style={[s.chip, sort === 'expiry' && s.selected]}><Text>Sort: expiry date</Text></Pressable></View>
    <View style={s.row}><TextInput accessibilityLabel="Expiry from date" value={dateFrom} onChangeText={setDateFrom} placeholder="Expiry from YYYY-MM-DD" style={s.dateInput}/><TextInput accessibilityLabel="Expiry through date" value={dateTo} onChangeText={setDateTo} placeholder="Expiry through YYYY-MM-DD" style={s.dateInput}/></View>
    <Pressable onPress={() => { setQuery(''); setFilter('all'); setCategory('all'); setDateFrom(''); setDateTo(''); setSort('purchase'); }}><Text style={s.clear}>Clear all filters</Text></Pressable>
  </>} ListEmptyComponent={loading ? <ActivityIndicator color="#176b5b" /> : error ? <Text style={s.state}>{error}</Text> : <Text style={s.state}>{items.length ? 'No products match these filters.' : 'No products yet. Add the things you want to track.'}</Text>}
  renderItem={({ item }) => <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/(app)/product/[id]', params: { id: item.id } })} style={s.card}><View style={{ flex: 1 }}><Text style={s.name}>{item.product_name}</Text><Text style={s.meta}>{[item.brand, item.model_number, item.category].filter(Boolean).join(' · ') || 'Product details'}</Text></View><Text style={s.badge}>{productStatus(warranties, item.id).replace('_', ' ')}</Text></Pressable>} /></View>;
}
const s = StyleSheet.create({ screen: { flex: 1, backgroundColor: '#f5f7f3' }, content: { width: '100%', maxWidth: 1050, alignSelf: 'center', padding: 22, paddingBottom: 40 }, eyebrow: { color: '#668277', letterSpacing: 1.8, fontSize: 10, fontWeight: '800' }, title: { color: '#20332a', fontSize: 28, fontWeight: '700', marginTop: 7 }, sub: { color: '#748179', marginTop: 5, marginBottom: 18 }, primary: { minHeight: 50, borderRadius: 14, backgroundColor: '#176b5b', alignItems: 'center', justifyContent: 'center' }, primaryText: { color: 'white', fontWeight: '700' }, search: { height: 47, marginTop: 16, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: '#e2e9e3', backgroundColor: 'white' }, dateInput: { minWidth: 165, flex: 1, height: 43, paddingHorizontal: 10, borderRadius: 11, borderWidth: 1, borderColor: '#e2e9e3', backgroundColor: 'white' }, row: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 10 }, chip: { paddingHorizontal: 11, paddingVertical: 9, borderRadius: 20, backgroundColor: '#e9eeea' }, selected: { backgroundColor: '#d6e8df' }, chipText: { color: '#66756d', textTransform: 'capitalize' }, selectedText: { color: '#176b5b', textTransform: 'capitalize' }, clear: { color: '#176b5b', marginVertical: 11 }, card: { backgroundColor: 'white', borderRadius: 15, padding: 15, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 10 }, name: { color: '#293a32', fontWeight: '700', fontSize: 15 }, meta: { color: '#829087', fontSize: 12, marginTop: 5 }, badge: { textTransform: 'capitalize', color: '#176b5b', backgroundColor: '#edf4ef', padding: 8, borderRadius: 10, fontSize: 11 }, state: { textAlign: 'center', color: '#718078', padding: 30 } });
