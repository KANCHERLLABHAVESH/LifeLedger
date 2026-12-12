import { useLocalSearchParams } from 'expo-router';
import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import WarrantyEditor from '@/src/components/warranty-editor';
import { showMessage } from '@/lib/platform/feedback';
export default function NewWarranty(){const router=useRouter();const {productId}=useLocalSearchParams<{productId?:string}>();return <WarrantyEditor productId={productId} onCancel={()=>router.back()} onSaved={w=>{showMessage('Warranty saved','Your product coverage was added.');router.replace({pathname:'/(app)/warranty/[id]',params:{id:w.id}});}}/>;}
