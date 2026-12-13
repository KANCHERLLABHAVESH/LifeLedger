import { useLocalSearchParams, useFocusEffect } from 'expo-router';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { useCallback, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { showMessage } from '@/lib/platform/feedback';
import { getProduct, deleteProduct, createProductImageSignedUrl, type ProductRecord } from '@/lib/supabase/services/products';
import { listWarranties, type WarrantyRecord } from '@/lib/supabase/services/warranties';
import { useAppTheme } from '@/lib/settings/theme';
import { useRegionalSettings } from '@/lib/settings/regional';
import { BackButton, Button, Card, DetailRow, Icon, ListRow, Screen, ScrollScreen, Section, StateView, StatusBadge, useConfirm, usePageLayout } from '@/src/components/ui';
import { daysRemainingLabel, warrantyStatusMeta } from '@/lib/ui/status';
import { radius, space, type } from '@/lib/ui/tokens';

export default function ProductDetails(){const regional=useRegionalSettings();const { colors } = useAppTheme(); const confirm = useConfirm(); const { isTablet } = usePageLayout(); const {id}=useLocalSearchParams<{id:string}>();const router=useRouter();const [item,setItem]=useState<ProductRecord|null>(null);const [warranties,setWarranties]=useState<WarrantyRecord[]>([]);const [image,setImage]=useState<string|null>(null);const [loading,setLoading]=useState(true);const [error,setError]=useState<string|null>(null);const [deleting,setDeleting]=useState(false);
 const load=useCallback(async()=>{setLoading(true);const [p,w]=await Promise.all([getProduct(id),listWarranties()]);setError(p.error??w.error);if(p.data){setItem(p.data);if(p.data.product_image_path){const signed=await createProductImageSignedUrl(p.data.product_image_path);setImage(signed.data);}}if(w.data)setWarranties(w.data.filter(x=>x.product_id===id));setLoading(false);},[id]);useFocusEffect(useCallback(()=>{void load();},[load]));
 async function remove(){if(!await confirm({title:'Delete product?',message:'This also removes its warranties. This cannot be undone.',confirmLabel:'Delete product'}))return;setDeleting(true);const result=await deleteProduct(id);setDeleting(false);if(result.error)showMessage('Could not delete product',result.error);else router.replace('/(app)/products');}
 if(loading)return <Screen><StateView kind="loading" message="Loading product…" /></Screen>;
 if(error||!item)return <Screen><StateView kind="error" icon="cube-outline" title="Product unavailable" message={error??'Product not found.'} actionLabel="Back to products" onAction={()=>router.replace('/(app)/products')} /></Screen>;
 const rows=([['Brand',item.brand],['Model',item.model_number],['Serial number',item.serial_number],['Category',item.category],['Purchase date',item.purchase_date?regional.formatDate(item.purchase_date):null],['Purchase price',item.purchase_price==null?null:regional.formatAmount(item.purchase_price,null).text],['Merchant',item.merchant_name],['Created',regional.formatDate(item.created_at)],['Description',item.description]] as const).filter(([,v])=>v);
 return <ScrollScreen maxWidth={900}>
  <BackButton label="Products" onPress={()=>router.back()} />
  <View style={styles.header}>
   {image?<Image accessibilityLabel={`${item.product_name} photo`} source={{uri:image}} style={[styles.image,{backgroundColor:colors.surfaceMuted}]}/>:<View style={[styles.image,styles.placeholder,{backgroundColor:colors.infoSoft}]}><Icon name="cube-outline" size={34} color={colors.info} /></View>}
   <View style={styles.headerCopy}>
    <Text style={[type.overline,{color:colors.primary}]}>PRODUCT</Text>
    <Text accessibilityRole="header" style={[isTablet?type.display:type.title,{color:colors.text}]}>{item.product_name}</Text>
    <Text style={[type.body,{color:colors.textMuted}]}>{[item.brand,item.model_number].filter(Boolean).join(' · ')||'Details below'}</Text>
    <View style={styles.actions}><Button label="Edit" icon="create-outline" variant="secondary" onPress={()=>router.push({pathname:'/(app)/product/[id]/edit',params:{id}})} /><Button label="Delete" icon="trash-outline" variant="dangerGhost" busy={deleting} onPress={()=>void remove()} /></View>
   </View>
  </View>
  <Card>
   <Text style={[type.heading,{color:colors.text}]}>Details</Text>
   {rows.map(([k,v],index)=><DetailRow key={k} first={index===0} label={k} value={String(v)} />)}
   <DetailRow first={!rows.length} label="Invoice" value={item.document_id?<Button size="sm" variant="ghost" icon="document-text-outline" label="Open linked document" onPress={()=>router.push({pathname:'/(app)/document/[id]',params:{id:item.document_id!}})} />:'No invoice attached'} />
  </Card>
  <Section style={styles.block} icon="shield-checkmark-outline" title="Warranties" description={warranties.length?`${warranties.length} on record`:undefined}>
   {warranties.length?warranties.map((w,index)=>{const meta=warrantyStatusMeta(regional.warrantyStatus(w.expiry_date));return <ListRow key={w.id} first={index===0} icon="ribbon-outline" iconTone={meta.tone==='success'?'primary':meta.tone==='danger'?'danger':meta.tone==='warning'?'warning':'neutral'} title={w.provider_name??'Warranty'} meta={w.expiry_date?`Expires ${regional.formatDate(w.expiry_date)} · ${daysRemainingLabel(regional.daysRemaining(w.expiry_date))}`:'Expiry date unknown'} onPress={()=>router.push({pathname:'/(app)/warranty/[id]',params:{id:w.id}})} trailing={<StatusBadge meta={meta} />} />;})
    :<StateView compact kind="empty" icon="shield-outline" message="No warranty registered for this product." />}
   <View style={styles.addRow}><Button variant="ghost" icon="add" label="Add warranty" onPress={()=>router.push({pathname:'/(app)/new-warranty',params:{productId:item.id}})} /></View>
  </Section>
 </ScrollScreen>;
}
const styles = StyleSheet.create({
 header:{flexDirection:'row',flexWrap:'wrap',gap:space.lg,alignItems:'flex-start',marginBottom:space.xl},
 image:{width:112,height:112,borderRadius:radius.lg},
 placeholder:{alignItems:'center',justifyContent:'center'},
 headerCopy:{flex:1,minWidth:220,gap:space.xs},
 actions:{flexDirection:'row',flexWrap:'wrap',gap:space.sm,marginTop:space.sm},
 block:{marginTop:space.lg},
 addRow:{flexDirection:'row',marginTop:space.md},
});
