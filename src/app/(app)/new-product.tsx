import { useAppRouter as useRouter } from '@/lib/platform/app-router';
import { showMessage } from '@/lib/platform/feedback';
import ProductEditor from '@/src/components/product-editor';
export default function NewProduct(){const router=useRouter();return <ProductEditor onCancel={()=>router.back()} onSaved={p=>{showMessage('Product saved',`${p.product_name} was added to your inventory.`);router.replace({pathname:'/(app)/product/[id]',params:{id:p.id}});}}/>;}
