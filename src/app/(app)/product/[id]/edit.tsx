import { useLocalSearchParams, useFocusEffect } from 'expo-router';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import ProductEditor from '@/src/components/product-editor';
import { getProduct, type ProductRecord } from '@/lib/supabase/services/products';
import { showMessage } from '@/lib/platform/feedback';
export default function EditProduct(){const {id}=useLocalSearchParams<{id:string}>();const router=useRouter();const [item,setItem]=useState<ProductRecord|null>(null);const [loading,setLoading]=useState(true);const [error,setError]=useState<string|null>(null);const load=useCallback(async()=>{const r=await getProduct(id);setItem(r.data);setError(r.error);setLoading(false);},[id]);useFocusEffect(useCallback(()=>{void load();},[load]));if(loading)return <View style={{flex:1,alignItems:'center',justifyContent:'center'}}><ActivityIndicator/></View>;if(!item)return <View style={{flex:1,alignItems:'center',justifyContent:'center',padding:24}}><Text>{error??'Product not found.'}</Text></View>;return <ProductEditor initial={item} onCancel={()=>router.back()} onSaved={p=>{showMessage('Product updated',p.product_name);router.replace({pathname:'/(app)/product/[id]',params:{id:p.id}});}}/>;}
