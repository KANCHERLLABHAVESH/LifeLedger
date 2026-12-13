import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { listDocuments, type DocumentRecord } from '@/lib/supabase/services/documents';
import { createProduct, createProductImageSignedUrl, updateProduct, uploadProductImage, type ProductRecord } from '@/lib/supabase/services/products';
import { useAppTheme } from '@/lib/settings/theme';
import { layout, radius, space, type } from '@/lib/ui/tokens';
import { BackButton, Button, Card, Chip, Field as UiField, Icon, Notice, PageHeader, usePageLayout } from './ui';
import { SafeAreaView } from 'react-native-safe-area-context';

type Props = { initial?: ProductRecord; onSaved: (product: ProductRecord) => void; onCancel: () => void };
type ImagePick = { uri: string; name: string; mime: string; file?: Blob };
const dateValid = (v: string) => !v || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime()) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v);

export default function ProductEditor({ initial, onSaved, onCancel }: Props) {
  const { colors } = useAppTheme();
  const { contentStyle } = usePageLayout(layout.formMaxWidth);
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
  const linkable = docs.filter(d => d.document_type === 'invoice' || d.document_type === 'receipt' || d.id === docId);
  return <SafeAreaView edges={['top']} style={[styles.flex, { backgroundColor: colors.background }]}><KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}><ScrollView contentContainerStyle={contentStyle} keyboardShouldPersistTaps="handled">
    <BackButton label="Back" onPress={onCancel} />
    <PageHeader eyebrow={initial ? 'Edit product' : 'Register product'} title={initial ? 'Update your item' : 'Add a product'} subtitle="Record the details you know. Invoice attachment is optional." />
    <Card style={styles.section}>
      <Text style={[type.heading, { color: colors.text }]}>Product</Text>
      <Field label="Product name *" value={name} set={setName} placeholder="e.g. Espresso machine" />
      <View style={styles.row}><Field half label="Brand" value={brand} set={setBrand} placeholder="Brand" /><Field half label="Model number" value={model} set={setModel} placeholder="Model" /></View>
      <View style={styles.row}><Field half label="Serial number" value={serial} set={setSerial} placeholder="Serial number" /><Field half label="Category" value={category} set={setCategory} placeholder="Appliances, electronics…" /></View>
      <Field label="Description" value={description} set={setDescription} placeholder="Useful product details" multiline />
    </Card>
    <Card style={styles.section}>
      <Text style={[type.heading, { color: colors.text }]}>Purchase</Text>
      <View style={styles.row}><Field half label="Purchase date" value={purchaseDate} set={setPurchaseDate} placeholder="YYYY-MM-DD" /><Field half label="Purchase price" value={price} set={setPrice} placeholder="0.00" keyboardType="decimal-pad" /></View>
      <Field label="Merchant / store" value={merchant} set={setMerchant} placeholder="Store name" />
      <Text style={[type.caption, styles.label, { color: colors.textMuted }]}>Invoice or receipt (optional)</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}><Chip role="radio" label="None" selected={!docId} onPress={() => setDocId(null)} />{linkable.map(d => <Chip role="radio" key={d.id} icon="document-text-outline" label={d.title} selected={docId === d.id} onPress={() => setDocId(d.id)} />)}</ScrollView>
      {!linkable.length ? <Text style={[type.caption, { color: colors.textSubtle, marginTop: space.xs }]}>Upload an invoice or receipt to link it here.</Text> : null}
    </Card>
    <Card style={styles.section}>
      <Text style={[type.heading, { color: colors.text }]}>Photo (optional)</Text>
      <View style={styles.photoRow}>
        {(image?.uri || imageUrl) ? <Image accessibilityLabel="Product photo preview" source={{ uri: image?.uri ?? imageUrl ?? undefined }} style={[styles.image, { backgroundColor: colors.surfaceMuted }]} />
          : <View style={[styles.image, styles.imagePlaceholder, { backgroundColor: colors.surfaceMuted }]}><Icon name="image-outline" size={26} color={colors.textSubtle} /></View>}
        <Button variant="secondary" icon="images-outline" label={image || imageUrl ? 'Choose a different image' : 'Choose product image'} onPress={() => void pickImage()} />
      </View>
    </Card>
    {error ? <Notice tone="danger" message={error} /> : null}
    <View style={styles.actions}><Button variant="secondary" label="Cancel" disabled={busy} onPress={onCancel} /><Button icon="checkmark" label={initial ? 'Save changes' : 'Add product'} busy={busy} onPress={() => void save()} /></View>
  </ScrollView></KeyboardAvoidingView></SafeAreaView>;
}
function Field({ label, value, set, placeholder, keyboardType, multiline, half }: { label: string; value: string; set: (v: string) => void; placeholder: string; keyboardType?: 'default' | 'decimal-pad'; multiline?: boolean; half?: boolean }) {
  return <UiField style={half ? styles.half : undefined} label={label} value={value} onChangeText={set} placeholder={placeholder} keyboardType={keyboardType} multiline={multiline} textAlignVertical={multiline ? 'top' : 'center'} />;
}
const styles = StyleSheet.create({
  flex: { flex: 1 },
  section: { marginBottom: space.lg },
  row: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md },
  half: { flex: 1, minWidth: 160 },
  label: { fontWeight: '700', marginTop: space.md, marginBottom: space.xs },
  chips: { gap: space.sm },
  photoRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.md, marginTop: space.md },
  image: { width: 112, height: 96, borderRadius: radius.md },
  imagePlaceholder: { alignItems: 'center', justifyContent: 'center' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.sm },
});
