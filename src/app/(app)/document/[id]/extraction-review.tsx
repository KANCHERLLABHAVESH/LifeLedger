import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { BackButton, Badge, Button, Card, Notice, PageHeader, Screen, ScrollScreen, StateView } from '../../../../components/ui';
import { radius, space, type } from '@/lib/ui/tokens';
import { validateInvoiceExtraction, type EvidenceValue, type InvoiceExtraction, type ProductExtraction, isLowConfidence } from '@/lib/ai-extraction/schema';
import { cancelInvoiceExtraction, confirmInvoiceExtraction } from '@/lib/supabase/services/ai-extraction';
import { getDocument } from '@/lib/supabase/services/documents';
import { showMessage } from '@/lib/platform/feedback';
import { useAppTheme } from '@/lib/settings/theme';

type ValueField = EvidenceValue<string | number | boolean>;
const isAmount = (key: string) => ['subtotal', 'tax_amount', 'discount', 'total_amount', 'quantity', 'unit_price', 'product_total', 'warranty_duration'].includes(key);
const isDate = (key: string) => key.endsWith('_date');

export default function ExtractionReviewScreen() {
  const { colors } = useAppTheme();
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
    // The confirmation RPC skips products without a name, which would silently drop their details and warranty.
    const unnamed = value.products.findIndex(product => !String(product.product_name.value ?? '').trim() && Object.values(product).some(field => field.value !== null && field.value !== ''));
    if (unnamed !== -1) { setError(`Enter a name for product ${unnamed + 1}, or remove it. Unnamed products are not saved.`); return; }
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

  if (loading) return <Screen><StateView kind="loading" message="Loading extraction…" /></Screen>;
  if (!value) return <Screen><StateView kind="error" title="Review unavailable" message={error} actionLabel="Back to document" onAction={() => router.back()} /></Screen>;

  return <ScrollScreen maxWidth={860} keyboard>
    <BackButton label="Back to document" onPress={() => router.back()} />
    <PageHeader eyebrow="Invoice extraction" title="Review before saving" subtitle="Check every value before it is saved. Nothing is stored until you confirm." />
    <Notice tone="info" message="Values were found by matching printed labels and patterns in the extracted text; anything missing or unclear was left blank. Fields marked “Check” were inferred and need your attention. Blank a field to remove it. If a warranty expiry is blank, it is calculated from the start or purchase date and the duration when you confirm. Existing product and document details are preserved." />
    <Card style={styles.card}>
      <Text style={[type.heading, { color: colors.text }]}>Invoice details</Text>
      <View style={styles.grid}>
        {fieldInput('Merchant/store', 'merchant_name')}{fieldInput('Merchant address', 'merchant_address')}{fieldInput('Invoice number', 'invoice_number')}
        {fieldInput('Invoice date (YYYY-MM-DD)', 'invoice_date', 'date')}{fieldInput('Purchase date (YYYY-MM-DD)', 'purchase_date', 'date')}{fieldInput('Currency (ISO code)', 'currency')}
        {fieldInput('Subtotal', 'subtotal', 'number')}{fieldInput('Tax amount', 'tax_amount', 'number')}{fieldInput('Discount', 'discount', 'number')}{fieldInput('Total amount', 'total_amount', 'number')}
      </View>
    </Card>
    {value.products.map((product, index) => <Card key={`product-${index}`} style={styles.card}>
      <View style={styles.row}>
        <Text style={[type.heading, { color: colors.text, flex: 1 }]}>Product {index + 1}</Text>
        <Button size="sm" variant="dangerGhost" icon="trash-outline" label="Remove" onPress={() => update('products', value.products.filter((_, i) => i !== index))} />
      </View>
      <View style={styles.grid}>
        {productInput(index, 'product_name', 'Product name')}{productInput(index, 'brand', 'Brand')}{productInput(index, 'model_number', 'Model number')}{productInput(index, 'serial_number', 'Serial number')}{productInput(index, 'sku', 'SKU / product code')}
        {productInput(index, 'quantity', 'Quantity')}{productInput(index, 'unit_price', 'Unit price')}{productInput(index, 'product_total', 'Product total')}
      </View>
      <View style={[styles.switchRow, { borderColor: colors.border, backgroundColor: colors.background }]}>
        <Text style={[type.label, { color: colors.text, flex: 1 }]}>Warranty explicitly stated in source</Text>
        <Switch accessibilityLabel="Warranty explicitly stated in source" trackColor={{ true: colors.primary, false: colors.borderStrong }} thumbColor={colors.surface} value={product.warranty_explicit.value === true} onValueChange={checked => setValue(current => {
          if (!current) return current;
          const products = current.products.slice();
          const old = products[index];
          products[index] = { ...old, warranty_explicit: { value: checked, confidence: null, evidence: null }, ...(checked ? {} : { warranty_provider: blank(), warranty_duration: blank(), warranty_duration_unit: blank(), warranty_start_date: blank(), warranty_expiry_date: blank(), warranty_terms: blank() }) };
          return { ...current, products };
        })} />
      </View>
      {product.warranty_explicit.value === true ? <View style={styles.grid}>{productInput(index, 'warranty_provider', 'Warranty provider')}{productInput(index, 'warranty_duration', 'Duration')}{productInput(index, 'warranty_duration_unit', 'Duration unit (months/years)')}{productInput(index, 'warranty_start_date', 'Warranty start date')}{productInput(index, 'warranty_expiry_date', 'Warranty expiry date')}{productInput(index, 'warranty_terms', 'Warranty terms')}</View> : null}
    </Card>)}
    <View style={styles.addRow}><Button variant="ghost" icon="add" label="Add product" onPress={() => update('products', [...value.products, blankProduct()])} /></View>
    {error ? <Notice tone="danger" message={error} /> : null}
    <View style={styles.actions}>
      <Button variant="secondary" label="Cancel extraction" disabled={busy} onPress={() => void cancel()} />
      <Button icon="checkmark-done" label="Confirm and save" busy={busy} onPress={() => void confirm()} />
    </View>
  </ScrollScreen>;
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
  const { colors } = useAppTheme();
  const current = field ?? blank<string | number>();
  const input = current.value == null ? '' : String(current.value);
  const uncertain = isLowConfidence(current);
  const status = current.value == null ? 'Not found' : current.confidence == null ? 'Review' : `${uncertain ? 'Check' : 'Found'} · ${Math.round(current.confidence * 100)}%`;
  return <View style={styles.field}>
    <View style={styles.row}>
      <Text style={[type.caption, { color: colors.textMuted, fontWeight: '700', flex: 1 }]}>{label}</Text>
      <Badge label={status} tone={current.value == null ? 'neutral' : uncertain ? 'warning' : current.confidence == null ? 'info' : 'success'} />
    </View>
    <TextInput placeholderTextColor={colors.textSubtle} accessibilityLabel={label} value={input} keyboardType={kind === 'number' ? 'decimal-pad' : 'default'} autoCapitalize="none" placeholder="Not provided" onChangeText={text => {
      if (kind === 'number') {
        // Keep partial input such as "1299." or "1,299" as text while typing; it is converted on confirm.
        const cleaned = text.replace(/,/g, '').trim();
        if (cleaned !== '' && !/^\d*\.?\d*$/.test(cleaned)) return;
        // Decimal input stays text until confirm so "12.0" → "12.05" is not collapsed to 12 mid-typing.
        onChange({ value: cleaned === '' ? null : cleaned.includes('.') ? cleaned : Number(cleaned), confidence: null, evidence: null });
        return;
      }
      onChange({ value: text === '' ? null : text, confidence: null, evidence: null });
    }} style={[styles.input, type.body, { color: colors.text, backgroundColor: colors.inputBackground, borderColor: uncertain ? colors.warning : colors.inputBorder }]} />
    {current.evidence ? <Text numberOfLines={3} style={[type.caption, styles.evidence, { color: colors.textSubtle }]}>Source: {current.evidence}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  card: { marginTop: space.lg },
  grid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md },
  field: { flexGrow: 1, flexBasis: 240, minWidth: 0, marginTop: space.md },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  input: { minHeight: 44, marginTop: space.xs, paddingHorizontal: space.md, borderRadius: radius.md, borderWidth: 1 },
  evidence: { marginTop: space.xs },
  switchRow: { marginTop: space.lg, padding: space.md, flexDirection: 'row', alignItems: 'center', gap: space.md, borderRadius: radius.md, borderWidth: 1 },
  addRow: { flexDirection: 'row', marginVertical: space.lg },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.sm, marginTop: space.sm },
});
