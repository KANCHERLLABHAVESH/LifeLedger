import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, ScrollView, StyleSheet } from 'react-native';
import { type WarrantyStatus } from '@/lib/warranties/logic';
import { listWarranties, type WarrantyRecord } from '@/lib/supabase/services/warranties';
import { listProducts, type ProductRecord } from '@/lib/supabase/services/products';
import { useRegionalSettings } from '@/lib/settings/regional';
import { Button, Card, Chip, ListRow, PageHeader, Screen, SearchField, SkeletonList, StateView, StatusBadge, usePageLayout } from '@/src/components/ui';
import { daysRemainingLabel, warrantyStatusMeta } from '@/lib/ui/status';
import { space } from '@/lib/ui/tokens';

const FILTERS: (WarrantyStatus | 'all')[] = ['all', 'active', 'expiring_soon', 'expired', 'unknown'];
export default function WarrantiesScreen() {
 const { contentStyle } = usePageLayout(1050);
 const regional = useRegionalSettings();
 const router=useRouter(); const params=useLocalSearchParams<{ status?: string }>(); const [items,setItems]=useState<WarrantyRecord[]>([]); const [products,setProducts]=useState<ProductRecord[]>([]); const [filter,setFilter]=useState<string>(params.status ?? 'all'); const [query,setQuery]=useState(''); const [loading,setLoading]=useState(true); const [error,setError]=useState<string|null>(null);
 const load=useCallback(async()=>{setLoading(true);try{const [w,p]=await Promise.all([listWarranties(),listProducts()]);setError(w.error??p.error);if(w.data)setItems(w.data);if(p.data)setProducts(p.data);}catch(cause){setError(cause instanceof Error?cause.message:'Warranties could not be loaded.');}finally{setLoading(false);}},[]);
 useFocusEffect(useCallback(()=>{void load();},[load]));
 const visible=useMemo(()=>items.filter(w=>{const status=regional.warrantyStatus(w.expiry_date);const product=products.find(p=>p.id===w.product_id);return (filter==='all'||status===filter)&&[product?.product_name??'',w.provider_name??'',w.warranty_type??''].join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());}),[items,products,filter,query,regional]);
 const statusLabel=(s:string)=>s==='expiring_soon'?'Expiring soon':s.replace('_',' ');
 const counts=useMemo(()=>Object.fromEntries(FILTERS.map(f=>[f,f==='all'?items.length:items.filter(w=>regional.warrantyStatus(w.expiry_date)===f).length])),[items,regional]);
 return <Screen><FlatList data={loading&&!items.length?[]:visible} keyExtractor={w=>w.id} contentContainerStyle={[contentStyle,styles.list]} keyboardShouldPersistTaps="handled" ListHeaderComponent={<>
  <PageHeader eyebrow="Coverage" title="Warranties" subtitle={`${items.length} ${items.length===1?'warranty':'warranties'} tracked`}
   actions={<><Button label="Search all" icon="search-outline" variant="secondary" onPress={()=>router.push('/(app)/search')} /><Button label="Add warranty" icon="add" onPress={()=>router.push('/(app)/new-warranty')} /></>} />
  <SearchField value={query} onChangeText={setQuery} placeholder="Search product or provider" accessibilityLabel="Search warranties" />
  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>{FILTERS.map(f=><Chip key={f} label={`${f==='all'?'All':statusLabel(f)} · ${counts[f]??0}`} selected={filter===f} onPress={()=>setFilter(f)} />)}</ScrollView>
 </>} ListEmptyComponent={loading?<SkeletonList rows={4} label="Loading warranties" />:error?<Card><StateView kind="error" title="Warranties unavailable" message={error} actionLabel="Try again" onAction={()=>void load()} /></Card>
  :<Card><StateView kind="empty" icon="ribbon-outline" title={items.length?'No matching warranties':'No warranties yet'} message={items.length?'No warranties match this filter.':'No warranties yet. Products can be registered without coverage.'} actionLabel={items.length?'Show all':'Add warranty'} onAction={items.length?()=>{setFilter('all');setQuery('');}:()=>router.push('/(app)/new-warranty')} /></Card>}
  renderItem={({item})=>{const product=products.find(p=>p.id===item.product_id);const status=regional.warrantyStatus(item.expiry_date);const days=regional.daysRemaining(item.expiry_date);const meta=warrantyStatusMeta(status);
   return <Card padded={false} style={styles.card}><ListRow first icon="ribbon-outline" iconTone={meta.tone==='success'?'primary':meta.tone==='danger'?'danger':meta.tone==='warning'?'warning':'neutral'} title={product?.product_name??'Product'}
    meta={`${item.provider_name||'Provider not added'} · ${item.expiry_date?`${regional.formatDate(item.expiry_date)} · ${daysRemainingLabel(days)}`:'Expiry unknown'}`} onPress={()=>router.push({pathname:'/(app)/warranty/[id]',params:{id:item.id}})}
    trailing={<StatusBadge meta={meta} />} /></Card>}}/></Screen>;
}
const styles = StyleSheet.create({
  list: { gap: space.sm },
  chips: { gap: space.sm, paddingVertical: space.md },
  card: { paddingHorizontal: space.sm },
});
