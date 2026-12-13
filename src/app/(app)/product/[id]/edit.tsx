import { useLocalSearchParams, useFocusEffect } from 'expo-router';
import { Screen, StateView } from '@/src/components/ui';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { useCallback, useState } from 'react';
import ProductEditor from '@/src/components/product-editor';
import { getProduct, type ProductRecord } from '@/lib/supabase/services/products';
import { showMessage } from '@/lib/platform/feedback';
export default function EditProduct(){const {id}=useLocalSearchParams<{id:string}>();const router=useRouter();const [item,setItem]=useState<ProductRecord|null>(null);const [loading,setLoading]=useState(true);const [error,setError]=useState<string|null>(null);const load=useCallback(async()=>{const r=await getProduct(id);setItem(r.data);setError(r.error);setLoading(false);},[id]);useFocusEffect(useCallback(()=>{void load();},[load]));if(loading)return <Screen><StateView kind="loading" message="Loading…" /></Screen>;if(!item)return <Screen><StateView kind="error" title="Product unavailable" message={error??'Product not found.'} actionLabel="Go back" onAction={()=>router.back()} /></Screen>;return <ProductEditor initial={item} onCancel={()=>router.back()} onSaved={p=>{showMessage('Product updated',p.product_name);router.replace({pathname:'/(app)/product/[id]',params:{id:p.id}});}}/>;}
