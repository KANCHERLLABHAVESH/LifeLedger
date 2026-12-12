import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { validateInvoiceExtraction, type EvidenceValue, type InvoiceExtraction, type ProductExtraction, isLowConfidence } from '@/lib/ai-extraction/schema';
import { cancelInvoiceExtraction, confirmInvoiceExtraction } from '@/lib/supabase/services/ai-extraction';
import { getDocument } from '@/lib/supabase/services/documents';
import { showMessage } from '@/lib/platform/feedback';

type ValueField = EvidenceValue<string | number | boolean>;
const isAmount = (key: string) => ['subtotal', 'tax_amount', 'discount', 'total_amount', 'quantity', 'unit_price', 'product_total', 'warranty_duration'].includes(key);
const isDate = (key: string) => key.endsWith('_date');

export default function ExtractionReviewScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [value, setValue] = useState<InvoiceExtraction | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void (async () => {
      const result = id ? await getDocument(id) : { data: null, error: 'Document not found.' };
      if (!active) return;
      if (result.error || !result.data) setError(result.error ?? 'Document not found.');
      else if (result.data.ai_extraction_status !== 'review' || !result.data.ai_extraction_data) setError('This extraction is no longer awaiting review.');
      else {
        try { setValue(validateInvoiceExtraction(result.data.ai_extraction_data)); }
        catch { setError('The saved extraction draft is invalid. Retry extraction from the document.'); }
      }
      setLoading(false);
    })();
    return () => { active = false; };
  }, [id]);

  function update<K extends keyof InvoiceExtraction>(key: K, next: InvoiceExtraction[K]) {
    setValue(current => current ? { ...current, [key]: next } : current);
  }
  function updateProduct(index: number, key: keyof ProductExtraction, next: ValueField) {
    setValue(current => {
      if (!current) return current;
      const products = current.products.slice();
      products[index] = { ...products[index], [key]: next };
      return { ...current, products };
    });
  }
  function fieldInput(label: string, key: keyof InvoiceExtraction, kind: 'text' | 'number' | 'date' = 'text') {
    const field = value?.[key] as EvidenceValue<string | number> | undefined;
    return <Field key={String(key)} label={label} field={field} kind={kind} onChange={next => update(key, next as InvoiceExtraction[typeof key])} />;
  }
  function productInput(index: number, key: keyof ProductExtraction, label: string) {
    const field = value?.products[index]?.[key] as ValueField | undefined;
    const kind = key === 'warranty_duration_unit' ? 'text' : isDate(String(key)) ? 'date' : isAmount(String(key)) ? 'number' : 'text';
    return <Field key={`${index}-${String(key)}`} label={label} field={field} kind={kind} onChange={next => updateProduct(index, key, next)} />;
  }

  async function cancel() {
    if (!id || busy) return;
    setBusy(true);
    const result = await cancelInvoiceExtraction(id);
    setBusy(false);
    if (result.error) { showMessage('Could not cancel extraction', result.error); return; }
    router.back();
  }
  async function confirm() {
    if (!id || !value || busy) return;
    let valid: InvoiceExtraction;
    try { valid = validateInvoiceExtraction(numbersFromDrafts(value)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Check the entered values.'); return; }
    setBusy(true); setError(null);
    const result = await confirmInvoiceExtraction(id, valid);
    setBusy(false);
    if (result.error) { setError(result.error); return; }
    showMessage('Invoice details saved', 'Your reviewed product and warranty information has been saved.');
    router.replace(`/(app)/document/${id}`);
  }

  if (loading) return <SafeAreaView style={styles.center}><ActivityIndicator color="#176b5b" /><Text style={styles.muted}>Loading extraction…</Text></SafeAreaView>;
  if (!value) return <SafeAreaView style={styles.center}><Text style={styles.title}>Review unavailable</Text><Text style={styles.muted}>{error}</Text><Pressable onPress={() => router.back()} style={styles.primary}><Text style={styles.primaryText}>Back to document</Text></Pressable></SafeAreaView>;

  return <SafeAreaView edges={['top']} style={styles.screen}><ScrollView contentContainerStyle={styles.content}>
    <Text style={styles.eyebrow}>INVOICE EXTRACTION</Text><Text style={styles.title}>Review before saving</Text><Text style={styles.muted}>Check every value. Blank a field to remove it. Estimates are model-generated and not calibrated. Existing product and document details are preserved.</Text>
    <View style={styles.card}><Text style={styles.section}>Invoice details</Text>
      {fieldInput('Merchant/store', 'merchant_name')}{fieldInput('Merchant address', 'merchant_address')}{fieldInput('Invoice number', 'invoice_number')}
      {fieldInput('Invoice date (YYYY-MM-DD)', 'invoice_date', 'date')}{fieldInput('Purchase date (YYYY-MM-DD)', 'purchase_date', 'date')}{fieldInput('Currency (ISO code)', 'currency')}
      {fieldInput('Subtotal', 'subtotal', 'number')}{fieldInput('Tax amount', 'tax_amount', 'number')}{fieldInput('Discount', 'discount', 'number')}{fieldInput('Total amount', 'total_amount', 'number')}
    </View>
    {value.products.map((product, index) => <View key={`product-${index}`} style={styles.card}>
      <View style={styles.row}><Text style={styles.section}>Product {index + 1}</Text><Pressable accessibilityRole="button" onPress={() => update('products', value.products.filter((_, i) => i !== index))}><Text style={styles.remove}>Remove</Text></Pressable></View>
      {productInput(index, 'product_name', 'Product name')}{productInput(index, 'brand', 'Brand')}{productInput(index, 'model_number', 'Model number')}{productInput(index, 'serial_number', 'Serial number')}{productInput(index, 'sku', 'SKU / product code')}
      {productInput(index, 'quantity', 'Quantity')}{productInput(index, 'unit_price', 'Unit price')}{productInput(index, 'product_total', 'Product total')}
      <View style={styles.switchRow}><Text style={styles.label}>Warranty explicitly stated in source</Text><Switch value={product.warranty_explicit.value === true} onValueChange={checked => setValue(current => {
        if (!current) return current;
        const products = current.products.slice();
        const old = products[index];
        products[index] = { ...old, warranty_explicit: { value: checked, confidence: null, evidence: null }, ...(checked ? {} : { warranty_provider: blank(), warranty_duration: blank(), warranty_duration_unit: blank(), warranty_start_date: blank(), warranty_expiry_date: blank(), warranty_terms: blank() }) };
        return { ...current, products };
      })} /></View>
      {product.warranty_explicit.value === true ? <>{productInput(index, 'warranty_provider', 'Warranty provider')}{productInput(index, 'warranty_duration', 'Duration')}{productInput(index, 'warranty_duration_unit', 'Duration unit (months/years)')}{productInput(index, 'warranty_start_date', 'Warranty start date')}{productInput(index, 'warranty_expiry_date', 'Warranty expiry date')}{productInput(index, 'warranty_terms', 'Warranty terms')}</> : null}
    </View>)}
    <Pressable accessibilityRole="button" onPress={() => update('products', [...value.products, blankProduct()])} style={styles.secondary}><Text style={styles.secondaryText}>Add product</Text></Pressable>
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    <View style={styles.actions}><Pressable disabled={busy} onPress={() => void cancel()} style={styles.secondary}><Text style={styles.secondaryText}>Cancel extraction</Text></Pressable><Pressable disabled={busy} onPress={() => void confirm()} style={styles.primary}>{busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>Confirm and save</Text>}</Pressable></View>
  </ScrollView></SafeAreaView>;
}

function blank<T>(): EvidenceValue<T> { return { value: null, confidence: null, evidence: null }; }
function blankProduct(): ProductExtraction {
  return { product_name: blank(), brand: blank(), model_number: blank(), serial_number: blank(), sku: blank(), quantity: blank(), unit_price: blank(), product_total: blank(), warranty_explicit: blank(), warranty_provider: blank(), warranty_duration: blank(), warranty_duration_unit: blank(), warranty_start_date: blank(), warranty_expiry_date: blank(), warranty_terms: blank() };
}
/** Converts numeric fields still held as typed text (e.g. "12.") to numbers before validation. */
function numbersFromDrafts(data: InvoiceExtraction): InvoiceExtraction {
  const fix = <T,>(field: EvidenceValue<T>): EvidenceValue<T> => {
    if (typeof field.value !== 'string') return field;
    const text = (field.value as string).replace(/,/g, '').trim();
    if (!/^\d*\.?\d*$/.test(text) || text === '' || text === '.') throw new Error('Enter amounts as numbers, for example 1299.50.');
    return { ...field, value: Number(text) as unknown as T };
  };
  const productNumbers = ['quantity', 'unit_price', 'product_total', 'warranty_duration'] as const;
  return {
    ...data,
    subtotal: fix(data.subtotal), tax_amount: fix(data.tax_amount), discount: fix(data.discount), total_amount: fix(data.total_amount),
    products: data.products.map(product => {
      const next = { ...product };
      for (const key of productNumbers) (next as Record<string, unknown>)[key] = fix(product[key] as EvidenceValue<number>);
      return next;
    }),
  };
}

function Field({ label, field, kind, onChange }: { label: string; field?: ValueField; kind: 'text' | 'number' | 'date'; onChange: (value: ValueField) => void }) {
  const current = field ?? blank<string | number>();
  const input = current.value == null ? '' : String(current.value);
  const uncertain = isLowConfidence(current);
  return <View style={styles.field}><View style={styles.row}><Text style={styles.label}>{label}</Text><Text style={uncertain ? styles.low : styles.confidence}>{current.value == null ? 'Not found' : current.confidence == null ? 'Review' : `Model estimate ${Math.round(current.confidence * 100)}%`}</Text></View>
    <TextInput accessibilityLabel={label} value={input} keyboardType={kind === 'number' ? 'decimal-pad' : 'default'} autoCapitalize="none" placeholder="Not provided" onChangeText={text => {
      if (kind === 'number') {
        // Keep partial input such as "1299." or "1,299" as text while typing; it is converted on confirm.
        const cleaned = text.replace(/,/g, '').trim();
        if (cleaned !== '' && !/^\d*\.?\d*$/.test(cleaned)) return;
        // Decimal input stays text until confirm so "12.0" → "12.05" is not collapsed to 12 mid-typing.
        onChange({ value: cleaned === '' ? null : cleaned.includes('.') ? cleaned : Number(cleaned), confidence: null, evidence: null });
        return;
      }
      onChange({ value: text === '' ? null : text, confidence: null, evidence: null });
    }} style={styles.input} />
    {current.evidence ? <Text style={styles.evidence}>Source: {current.evidence}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: '#f5f7f3' }, content: { width: '100%', maxWidth: 820, alignSelf: 'center', padding: 20, paddingBottom: 48 }, center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12, backgroundColor: '#f5f7f3' }, eyebrow: { color: '#718078', fontSize: 10, fontWeight: '800', letterSpacing: 1.8 }, title: { marginTop: 8, color: '#23372d', fontSize: 25, fontWeight: '700' }, muted: { marginTop: 8, color: '#75847b', fontSize: 13, lineHeight: 20 }, card: { marginTop: 16, padding: 16, backgroundColor: '#fff', borderRadius: 17, borderWidth: 1, borderColor: '#ebefeb' }, section: { color: '#2b3e33', fontSize: 17, fontWeight: '700', marginBottom: 8 }, field: { marginTop: 12 }, row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }, label: { color: '#718078', fontSize: 12, fontWeight: '700' }, confidence: { color: '#40806b', fontSize: 10, fontWeight: '700' }, low: { color: '#a96b28', fontSize: 10, fontWeight: '700' }, input: { minHeight: 44, marginTop: 6, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: '#dfe7e0', color: '#26392f', backgroundColor: '#fbfcfa' }, evidence: { marginTop: 4, color: '#89948d', fontSize: 11, lineHeight: 16 }, switchRow: { marginTop: 14, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, remove: { color: '#a94437', fontSize: 12, fontWeight: '700' }, actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 18 }, primary: { minHeight: 46, paddingHorizontal: 16, borderRadius: 12, backgroundColor: '#176b5b', alignItems: 'center', justifyContent: 'center' }, primaryText: { color: '#fff', fontWeight: '700', fontSize: 13 }, secondary: { minHeight: 44, paddingHorizontal: 14, borderRadius: 12, backgroundColor: '#e5eee8', alignItems: 'center', justifyContent: 'center' }, secondaryText: { color: '#176b5b', fontWeight: '700', fontSize: 12 }, error: { marginTop: 14, color: '#a94437', fontSize: 13 } });
