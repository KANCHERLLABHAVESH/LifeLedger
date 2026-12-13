import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { StyleSheet, View } from 'react-native';
import { listProducts, type ProductRecord } from '@/lib/supabase/services/products';
import { listWarranties, type WarrantyRecord } from '@/lib/supabase/services/warranties';
import { EXPIRING_SOON_DAYS } from '@/lib/warranties/logic';
import { useRegionalSettings } from '@/lib/settings/regional';
import { Badge, Button, Card, Grid, ListRow, PageHeader, ScrollScreen, Section, SkeletonList, StateView, StatCard, usePageLayout, type StatTone, type IconName } from '@/src/components/ui';
import { daysRemainingLabel } from '@/lib/ui/status';
import { space } from '@/lib/ui/tokens';

const METRIC_META: Record<string, { icon: IconName; tone: StatTone; hint: string }> = {
  all: { icon: 'cube-outline', tone: 'info', hint: 'Registered items' },
  active: { icon: 'shield-checkmark-outline', tone: 'primary', hint: 'Current coverage' },
  expiring_soon: { icon: 'time-outline', tone: 'warning', hint: `Within ${EXPIRING_SOON_DAYS} days` },
  expired: { icon: 'close-circle-outline', tone: 'danger', hint: 'Past expiry date' },
  no_warranty: { icon: 'remove-circle-outline', tone: 'neutral', hint: 'Products uncovered' },
};

export default function CoverageDashboard(){const regional=useRegionalSettings();const router=useRouter();const { isTablet: wide } = usePageLayout();const [products,setProducts]=useState<ProductRecord[]>([]);const [warranties,setWarranties]=useState<WarrantyRecord[]>([]);const [loading,setLoading]=useState(true);const [error,setError]=useState<string|null>(null);const load=useCallback(async()=>{setLoading(true);try{const [p,w]=await Promise.all([listProducts(),listWarranties()]);setError(p.error??w.error);if(p.data)setProducts(p.data);if(w.data)setWarranties(w.data);}catch(cause){setError(cause instanceof Error?cause.message:'Coverage could not be loaded.');}finally{setLoading(false);}},[]);useFocusEffect(useCallback(()=>{void load();},[load]));
const active=warranties.filter(w=>regional.warrantyStatus(w.expiry_date)==='active');const soon=warranties.filter(w=>regional.warrantyStatus(w.expiry_date)==='expiring_soon');const expired=warranties.filter(w=>regional.warrantyStatus(w.expiry_date)==='expired');const covered=new Set(warranties.map(w=>w.product_id));const without=products.filter(p=>!covered.has(p.id));const upcoming=useMemo(()=>[...warranties].filter(w=>['active','expiring_soon'].includes(regional.warrantyStatus(w.expiry_date))).sort((a,b)=>(a.expiry_date??'').localeCompare(b.expiry_date??'')).slice(0,5),[warranties,regional]);const metrics=[['Products',products.length,'all'],['Active',active.length,'active'],['Expiring soon',soon.length,'expiring_soon'],['Expired',expired.length,'expired'],['No warranty',without.length,'no_warranty']] as const;
const open=(status:string)=>status==='all'?router.push('/(app)/products'):status==='no_warranty'?router.push({pathname:'/(app)/products',params:{filter:status}}):router.push({pathname:'/(app)/warranties',params:{status}});
return <ScrollScreen>
  <PageHeader eyebrow="Coverage" title="Warranty dashboard" subtitle="See what’s protected and what needs attention."
    actions={<><Button label="Add warranty" icon="ribbon-outline" variant="secondary" onPress={()=>router.push('/(app)/new-warranty')} /><Button label="Add product" icon="add" onPress={()=>router.push('/(app)/new-product')} /></>} />
  {loading&&!products.length&&!warranties.length?<SkeletonList rows={4} label="Loading coverage" />
  :error&&!products.length?<Card><StateView kind="error" title="Coverage unavailable" message={error} actionLabel="Try again" onAction={()=>void load()} /></Card>
  :<>
    <Grid min={wide?180:150}>{metrics.map(([label,value,status])=>{const meta=METRIC_META[status];return <StatCard key={label} label={label} value={value.toLocaleString()} icon={meta.icon} tone={status==='expiring_soon'&&!value?'neutral':meta.tone} hint={meta.hint} onPress={()=>open(status)} accessibilityLabel={`${label}: ${value}`} />;})}</Grid>
    {!products.length?<Card style={styles.block}><StateView kind="empty" icon="shield-outline" title="Nothing covered yet" message="Register a product, then attach its warranty to track coverage and get reminders before it ends." actionLabel="Add product" onAction={()=>router.push('/(app)/new-product')} /></Card>:null}
    <View style={[styles.columns,wide&&styles.columnsWide]}>
      <Section style={[styles.column,wide&&styles.columnWide]} icon="cube-outline" title="Recently added products" action="View all" onAction={()=>router.push('/(app)/products')}>
        {products.slice(0,5).map((p,index)=><ListRow key={p.id} first={index===0} icon="cube-outline" iconTone="info" title={p.product_name} meta={p.brand??p.category??'Product'} onPress={()=>router.push({pathname:'/(app)/product/[id]',params:{id:p.id}})} trailing={<Badge label={regional.formatDate(p.created_at)} tone="neutral" />} />)}
        {!products.length?<StateView compact kind="empty" icon="cube-outline" message="Your registered products will appear here." />:null}
      </Section>
      <Section style={[styles.column,wide&&styles.columnWide]} icon="time-outline" title="Upcoming expiry" action="View all" onAction={()=>router.push('/(app)/warranties')}>
        {upcoming.map((w,index)=>{const p=products.find(x=>x.id===w.product_id);const days=regional.daysRemaining(w.expiry_date);const soon=days!==null&&days<=EXPIRING_SOON_DAYS;return <ListRow key={w.id} first={index===0} icon="ribbon-outline" iconTone={soon?'warning':'primary'} title={p?.product_name??'Product'} meta={`${w.provider_name??'Warranty'} · ${regional.formatDate(w.expiry_date)}`} onPress={()=>router.push({pathname:'/(app)/warranty/[id]',params:{id:w.id}})} trailing={<Badge label={days===null?'Unknown':daysRemainingLabel(days)} tone={soon?'warning':'success'} />} />;})}
        {!upcoming.length?<StateView compact kind="empty" icon="shield-checkmark-outline" message="No upcoming warranty expiries." />:null}
      </Section>
    </View>
  </>}
</ScrollScreen>}

const styles = StyleSheet.create({
  block: { marginTop: space.lg },
  columns: { gap: space.lg, marginTop: space.lg },
  columnsWide: { flexDirection: 'row', alignItems: 'flex-start' },
  column: { minWidth: 0 },
  columnWide: { flex: 1 },
});
