import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import WarrantyEditor from '@/src/components/warranty-editor';
import { getWarranty, type WarrantyRecord } from '@/lib/supabase/services/warranties';
import { showMessage } from '@/lib/platform/feedback';
export default function EditWarranty(){const {id}=useLocalSearchParams<{id:string}>();const router=useRouter();const [item,setItem]=useState<WarrantyRecord|null>(null);const [loading,setLoading]=useState(true);const [error,setError]=useState<string|null>(null);const load=useCallback(async()=>{const r=await getWarranty(id);setItem(r.data);setError(r.error);setLoading(false);},[id]);useFocusEffect(useCallback(()=>{void load();},[load]));if(loading)return <View style={{flex:1,alignItems:'center',justifyContent:'center'}}><ActivityIndicator/></View>;if(!item)return <View style={{padding:24}}><Text>{error??'Warranty not found.'}</Text></View>;return <WarrantyEditor initial={item} onCancel={()=>router.back()} onSaved={w=>{showMessage('Warranty updated','Your warranty details were saved.');router.replace({pathname:'/(app)/warranty/[id]',params:{id:w.id}});}}/>;}
