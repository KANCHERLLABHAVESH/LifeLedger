import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { listDocuments, type DocumentRecord } from '@/lib/supabase/services/documents';
import { createProduct, createProductImageSignedUrl, updateProduct, uploadProductImage, type ProductRecord } from '@/lib/supabase/services/products';

type Props = { initial?: ProductRecord; onSaved: (product: ProductRecord) => void; onCancel: () => void };
type ImagePick = { uri: string; name: string; mime: string; file?: Blob };
const dateValid = (v: string) => !v || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime()) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v);

export default function ProductEditor({ initial, onSaved, onCancel }: Props) {
  const { width } = useWindowDimensions();
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [name, setName] = useState(initial?.product_name ?? ''); const [brand, setBrand] = useState(initial?.brand ?? '');
  const [model, setModel] = useState(initial?.model_number ?? ''); const [serial, setSerial] = useState(initial?.serial_number ?? '');
  const [category, setCategory] = useState(initial?.category ?? ''); const [purchaseDate, setPurchaseDate] = useState(initial?.purchase_date ?? '');
  const [price, setPrice] = useState(initial?.purchase_price == null ? '' : String(initial.purchase_price)); const [merchant, setMerchant] = useState(initial?.merchant_name ?? '');
  const [description, setDescription] = useState(initial?.description ?? ''); const [docId, setDocId] = useState<string | null>(initial?.document_id ?? null);
  const [image, setImage] = useState<ImagePick | null>(null); const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { void listDocuments().then(r => { if (r.data) setDocs(r.data); }); }, []);
  useEffect(() => { if (initial?.product_image_path) void createProductImageSignedUrl(initial.product_image_path).then(r => { if (r.data) setImageUrl(r.data); }); }, [initial?.product_image_path]);
  async function pickImage() {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9 });
      if (!result.canceled && result.assets[0]) {
        const asset = result.assets[0]; setImage({ uri: asset.uri, name: asset.fileName ?? 'product.jpg', mime: asset.mimeType ?? asset.file?.type ?? 'image/jpeg', file: asset.file });
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Image picker failed.'); }
  }
  async function save() {
    if (!name.trim()) { setError('Product name is required.'); return; }
    if (!dateValid(purchaseDate)) { setError('Enter purchase date as a valid YYYY-MM-DD date.'); return; }
    if (price && (!/^\d{1,10}(\.\d{1,2})?$/.test(price) || Number(price) < 0)) { setError('Enter a non-negative price with up to two decimal places.'); return; }
    setBusy(true); setError(null);
    try {
      let imagePath = initial?.product_image_path ?? null;
      if (image) {
        const bytes = Platform.OS === 'web' && image.file ? await image.file.arrayBuffer() : await new File(image.uri).arrayBuffer();
        const uploaded = await uploadProductImage(bytes, image.mime, image.name);
        if (uploaded.error || !uploaded.data) { setError(uploaded.error ?? 'Product image upload failed.'); return; }
        imagePath = uploaded.data;
      }
      const metadata = { product_name: name.trim(), brand: brand.trim() || null, model_number: model.trim() || null, serial_number: serial.trim() || null, category: category.trim() || null, purchase_date: purchaseDate || null, purchase_price: price ? Number(price) : null, merchant_name: merchant.trim() || null, description: description.trim() || null, document_id: docId, product_image_path: imagePath };
      const result = initial ? await updateProduct(initial.id, metadata) : await createProduct(metadata);
      if (result.error) { setError(result.error); return; }
      if (result.data) onSaved(result.data);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The product could not be saved.'); }
    finally { setBusy(false); }
  }
  return <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}><ScrollView contentContainerStyle={[s.content, width >= 720 && s.wide]} keyboardShouldPersistTaps="handled">
    <Text style={s.eyebrow}>{initial ? 'EDIT PRODUCT' : 'REGISTER PRODUCT'}</Text><Text style={s.title}>{initial ? 'Update your item' : 'Add a product'}</Text><Text style={s.sub}>Record the details you know. Invoice attachment is optional.</Text>
    <View style={s.card}>
      <Field label="PRODUCT NAME *" value={name} set={setName} placeholder="e.g. Espresso machine" />
      <Field label="BRAND" value={brand} set={setBrand} placeholder="Brand" /><Field label="MODEL NUMBER" value={model} set={setModel} placeholder="Model" />
      <Field label="SERIAL NUMBER" value={serial} set={setSerial} placeholder="Serial number" /><Field label="CATEGORY" value={category} set={setCategory} placeholder="Appliances, electronics…" />
      <Field label="PURCHASE DATE" value={purchaseDate} set={setPurchaseDate} placeholder="YYYY-MM-DD" /><Field label="PURCHASE PRICE" value={price} set={setPrice} placeholder="0.00" keyboardType="decimal-pad" />
      <Field label="MERCHANT / STORE" value={merchant} set={setMerchant} placeholder="Store name" /><Field label="DESCRIPTION" value={description} set={setDescription} placeholder="Useful product details" multiline />
      <Text style={s.label}>INVOICE OR RECEIPT (OPTIONAL)</Text><ScrollView horizontal contentContainerStyle={{ gap: 8 }}><Choice label="None" selected={!docId} onPress={() => setDocId(null)} />{docs.filter(d => d.document_type === 'invoice' || d.document_type === 'receipt' || d.id === docId).map(d => <Choice key={d.id} label={d.title} selected={docId === d.id} onPress={() => setDocId(d.id)} />)}</ScrollView>
      <Text style={s.label}>PRODUCT IMAGE (OPTIONAL)</Text>{(image?.uri || imageUrl) ? <Image source={{ uri: image?.uri ?? imageUrl ?? undefined }} style={s.image} /> : null}<Pressable onPress={() => void pickImage()} style={s.secondary}><Text style={s.secondaryText}>{image ? 'Choose a different image' : 'Choose product image'}</Text></Pressable>
    </View>
    {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
    <Pressable disabled={busy} onPress={() => void save()} style={[s.primary, busy && { opacity: .6 }]}>{busy ? <ActivityIndicator color="white" /> : <Text style={s.primaryText}>{initial ? 'Save changes' : 'Add product'}</Text>}</Pressable><Pressable onPress={onCancel} style={s.cancel}><Text style={s.cancelText}>Cancel</Text></Pressable>
  </ScrollView></KeyboardAvoidingView>;
}
function Field({ label, value, set, placeholder, keyboardType, multiline }: { label: string; value: string; set: (v: string) => void; placeholder: string; keyboardType?: 'default' | 'decimal-pad'; multiline?: boolean }) { return <><Text style={s.label}>{label}</Text><TextInput accessibilityLabel={label} value={value} onChangeText={set} placeholder={placeholder} keyboardType={keyboardType} multiline={multiline} textAlignVertical={multiline ? 'top' : 'center'} style={[s.input, multiline && { minHeight: 90 }]} /></>; }
function Choice({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) { return <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress} style={[s.choice, selected && s.choiceOn]}><Text style={{ color: selected ? '#176b5b' : '#66756d' }}>{label}</Text></Pressable>; }
const s = StyleSheet.create({ content: { padding: 20, paddingBottom: 40 }, wide: { width: '100%', maxWidth: 760, alignSelf: 'center' }, eyebrow: { color: '#668277', letterSpacing: 1.8, fontSize: 10, fontWeight: '800' }, title: { color: '#20332a', fontSize: 27, fontWeight: '700', marginTop: 7 }, sub: { color: '#748179', fontSize: 13, marginTop: 5, marginBottom: 18 }, card: { backgroundColor: 'white', borderRadius: 17, padding: 16, borderWidth: 1, borderColor: '#e9eeea' }, label: { marginTop: 13, marginBottom: 7, color: '#6b7c72', fontSize: 10, letterSpacing: 1.1, fontWeight: '800' }, input: { minHeight: 46, borderRadius: 12, borderWidth: 1, borderColor: '#e2e9e3', backgroundColor: '#fbfcfa', paddingHorizontal: 12, paddingVertical: 10, color: '#27372f' }, choice: { padding: 10, borderRadius: 10, backgroundColor: '#f1f4f1', maxWidth: 200 }, choiceOn: { backgroundColor: '#dcebe2' }, image: { width: 120, height: 100, borderRadius: 12, marginTop: 6 }, secondary: { padding: 12, alignItems: 'center', backgroundColor: '#edf4ef', borderRadius: 12 }, secondaryText: { color: '#176b5b', fontWeight: '700' }, primary: { minHeight: 52, alignItems: 'center', justifyContent: 'center', backgroundColor: '#176b5b', borderRadius: 14, marginTop: 15 }, primaryText: { color: 'white', fontWeight: '700' }, cancel: { minHeight: 45, alignItems: 'center', justifyContent: 'center' }, cancelText: { color: '#718078' }, error: { color: '#ac3f32', backgroundColor: '#fff1ed', padding: 12, borderRadius: 12, marginTop: 12 } });
