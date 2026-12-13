import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { showMessage } from '@/lib/platform/feedback';
import { getWarranty, deleteWarranty, type WarrantyRecord } from '@/lib/supabase/services/warranties';
import { getProduct, type ProductRecord } from '@/lib/supabase/services/products';
import { useAppTheme } from '@/lib/settings/theme';
import { useRegionalSettings } from '@/lib/settings/regional';
import { BackButton, Button, Card, DetailRow, Icon, Screen, ScrollScreen, StateView, StatusBadge, toneColors, useConfirm, usePageLayout, type IconName } from '@/src/components/ui';
import { daysRemainingLabel, warrantyStatusMeta } from '@/lib/ui/status';
import { radius, space, type } from '@/lib/ui/tokens';

export default function WarrantyDetails(){const regional=useRegionalSettings(); const { colors } = useAppTheme(); const confirm = useConfirm(); const { isTablet } = usePageLayout(); const {id}=useLocalSearchParams<{id:string}>();const router=useRouter();const [item,setItem]=useState<WarrantyRecord|null>(null);const [product,setProduct]=useState<ProductRecord|null>(null);const [loading,setLoading]=useState(true);const [error,setError]=useState<string|null>(null);const [deleting,setDeleting]=useState(false);const load=useCallback(async()=>{setLoading(true);const w=await getWarranty(id);setItem(w.data);setError(w.error);if(w.data){const p=await getProduct(w.data.product_id);setProduct(p.data);}setLoading(false);},[id]);useFocusEffect(useCallback(()=>{void load();},[load]));async function remove(){if(!await confirm({title:'Delete warranty?',message:'This warranty record will be removed.',confirmLabel:'Delete warranty'}))return;setDeleting(true);const r=await deleteWarranty(id);setDeleting(false);if(r.error)showMessage('Could not delete warranty',r.error);else router.replace('/(app)/warranties');}
if(loading)return <Screen><StateView kind="loading" message="Loading warranty…" /></Screen>;
if(error||!item)return <Screen><StateView kind="error" icon="ribbon-outline" title="Warranty unavailable" message={error??'Warranty not found.'} actionLabel="Back to warranties" onAction={()=>router.replace('/(app)/warranties')} /></Screen>;
const status=regional.warrantyStatus(item.expiry_date);const days=regional.daysRemaining(item.expiry_date);const meta=warrantyStatusMeta(status);const tint=toneColors(colors,meta.tone==='success'?'primary':meta.tone);
const rows=([['Type',item.warranty_type?item.warranty_type[0].toUpperCase()+item.warranty_type.slice(1):null],['Start date',item.warranty_start_date?regional.formatDate(item.warranty_start_date):null],['Duration',item.warranty_duration_months==null?'Unknown':`${item.duration_unit==='years'?item.warranty_duration_months/12:item.warranty_duration_months} ${item.duration_unit}`],['Expiry date',item.expiry_date?regional.formatDate(item.expiry_date):null],['Terms',item.terms],['Notes',item.notes]] as const).filter(([,v])=>v);
return <ScrollScreen maxWidth={900}>
 <BackButton label="Warranties" onPress={()=>router.back()} />
 <View style={styles.titleRow}>
  <View style={styles.flex}>
   <Text style={[type.overline,{color:colors.primary}]}>WARRANTY</Text>
   <Text accessibilityRole="header" style={[isTablet?type.display:type.title,{color:colors.text}]}>{item.provider_name||'Product warranty'}</Text>
   {product?<Text style={[type.body,{color:colors.textMuted}]}>For {product.product_name}</Text>:null}
  </View>
  <View style={styles.actions}><Button label="Edit" icon="create-outline" variant="secondary" onPress={()=>router.push({pathname:'/(app)/warranty/[id]/edit',params:{id}})} /><Button label="Delete" icon="trash-outline" variant="dangerGhost" busy={deleting} onPress={()=>void remove()} /></View>
 </View>
 <View accessibilityRole="summary" style={[styles.status,{backgroundColor:tint.soft,borderColor:tint.strong}]}>
  <View style={[styles.statusIcon,{backgroundColor:colors.surface}]}><Icon name={meta.icon as IconName} size={24} color={tint.strong} /></View>
  <View style={styles.flex}>
   <Text style={[type.heading,{color:tint.strong}]}>{meta.label}</Text>
   <Text style={[type.body,{color:colors.text}]}>{days===null?'Expiry unknown':days<0?daysRemainingLabel(days):`${days} ${days===1?'day':'days'} remaining`}</Text>
  </View>
  <StatusBadge meta={meta} />
 </View>
 <Card>
  <Text style={[type.heading,{color:colors.text}]}>Coverage details</Text>
  <DetailRow first label="Product" value={product?<Button size="sm" variant="ghost" icon="cube-outline" label={product.product_name} onPress={()=>router.push({pathname:'/(app)/product/[id]',params:{id:product.id}})} />:'Unknown'} />
  {rows.map(([k,v])=><DetailRow key={k} label={k} value={String(v)} />)}
  <DetailRow label="Document" value={item.document_id?<Button size="sm" variant="ghost" icon="document-text-outline" label="Open attached document" onPress={()=>router.push({pathname:'/(app)/document/[id]',params:{id:item.document_id!}})} />:'None'} />
 </Card>
</ScrollScreen>;
}
const styles = StyleSheet.create({
 flex:{flex:1,minWidth:0},
 titleRow:{flexDirection:'row',flexWrap:'wrap',alignItems:'flex-end',gap:space.md,marginBottom:space.lg},
 actions:{flexDirection:'row',gap:space.sm},
 status:{flexDirection:'row',alignItems:'center',gap:space.md,padding:space.lg,borderRadius:radius.lg,borderWidth:1,marginBottom:space.lg},
 statusIcon:{width:44,height:44,borderRadius:22,alignItems:'center',justifyContent:'center'},
});
