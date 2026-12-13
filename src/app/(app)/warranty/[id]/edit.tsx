import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Screen, StateView } from '@/src/components/ui';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { useCallback, useState } from 'react';
import WarrantyEditor from '@/src/components/warranty-editor';
import { getWarranty, type WarrantyRecord } from '@/lib/supabase/services/warranties';
import { showMessage } from '@/lib/platform/feedback';
export default function EditWarranty(){const {id}=useLocalSearchParams<{id:string}>();const router=useRouter();const [item,setItem]=useState<WarrantyRecord|null>(null);const [loading,setLoading]=useState(true);const [error,setError]=useState<string|null>(null);const load=useCallback(async()=>{const r=await getWarranty(id);setItem(r.data);setError(r.error);setLoading(false);},[id]);useFocusEffect(useCallback(()=>{void load();},[load]));if(loading)return <Screen><StateView kind="loading" message="Loading…" /></Screen>;if(!item)return <Screen><StateView kind="error" title="Warranty unavailable" message={error??'Warranty not found.'} actionLabel="Go back" onAction={()=>router.back()} /></Screen>;return <WarrantyEditor initial={item} onCancel={()=>router.back()} onSaved={w=>{showMessage('Warranty updated','Your warranty details were saved.');router.replace({pathname:'/(app)/warranty/[id]',params:{id:w.id}});}}/>;}
