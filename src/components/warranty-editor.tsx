import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View, KeyboardAvoidingView, Platform } from 'react-native';
import { listDocuments, type DocumentRecord } from '@/lib/supabase/services/documents';
import { listProducts, type ProductRecord } from '@/lib/supabase/services/products';
import { createWarranty, updateWarranty, type WarrantyRecord } from '@/lib/supabase/services/warranties';
import { calculateExpiryDate, isValidDateOnly } from '@/lib/warranties/logic';
import { useAppTheme } from '@/lib/settings/theme';
import { useRegionalSettings } from '@/lib/settings/regional';
import { layout, radius, space, type as typeScale } from '@/lib/ui/tokens';
import { BackButton, Button, Card, Chip, ChipRow, Field as UiField, Icon, Notice, PageHeader, usePageLayout } from './ui';
import { SafeAreaView } from 'react-native-safe-area-context';

export default function WarrantyEditor({ initial, productId, onSaved, onCancel }: { initial?: WarrantyRecord; productId?: string; onSaved: (w: WarrantyRecord) => void; onCancel: () => void }) {
  const { colors } = useAppTheme();
  const regional = useRegionalSettings();
  const { contentStyle } = usePageLayout(layout.formMaxWidth);
  const [products, setProducts] = useState<ProductRecord[]>([]); const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [selectedProduct, setSelectedProduct] = useState(initial?.product_id ?? productId ?? ''); const [documentId, setDocumentId] = useState<string | null>(initial?.document_id ?? null);
  const [provider, setProvider] = useState(initial?.provider_name ?? ''); const [type, setType] = useState<WarrantyRecord['warranty_type']>(initial?.warranty_type ?? 'manufacturer');
  const [start, setStart] = useState(initial?.warranty_start_date ?? ''); const [duration, setDuration] = useState(initial?.warranty_duration_months == null ? '' : String(initial.duration_unit === 'years' ? initial.warranty_duration_months / 12 : initial.warranty_duration_months));
  const [unit, setUnit] = useState<'months' | 'years'>(initial?.duration_unit ?? 'months'); const [manual, setManual] = useState(initial?.warranty_duration_months == null);
  const [expiry, setExpiry] = useState(initial?.expiry_date ?? ''); const [terms, setTerms] = useState(initial?.terms ?? ''); const [notes, setNotes] = useState(initial?.notes ?? '');
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  useEffect(() => { void Promise.all([listProducts(), listDocuments()]).then(([p, d]) => { if (p.data) setProducts(p.data); if (d.data) setDocs(d.data); }); }, []);
  const computedExpiry = !manual && start && duration && Number.isInteger(Number(duration)) ? calculateExpiryDate(start, Number(duration), unit) : null;
  async function save() {
    if (!selectedProduct) { setError('Select a product for this warranty.'); return; }
    if (start && !isValidDateOnly(start)) { setError('Enter a valid start date as YYYY-MM-DD.'); return; }
    if (manual && expiry && !isValidDateOnly(expiry)) { setError('Enter a valid expiry date as YYYY-MM-DD.'); return; }
    if (!manual && (!duration || !Number.isInteger(Number(duration)) || Number(duration) < 1)) { setError('Enter a positive whole warranty duration.'); return; }
    if (!manual && !start) { setError('A start date is required to calculate expiry.'); return; }
    if (manual && !expiry) { setError('Enter an expiry date or provide a duration.'); return; }
    const finalExpiry = manual ? expiry : computedExpiry;
    if (start && finalExpiry && finalExpiry < start) { setError('Expiry date cannot be before the start date.'); return; }
    setBusy(true); setError(null);
    const durationMonths = manual ? null : Number(duration) * (unit === 'years' ? 12 : 1);
    const input = { product_id: selectedProduct, document_id: documentId, provider_name: provider.trim() || null, warranty_type: type, warranty_start_date: start || null, warranty_duration_months: durationMonths, duration_unit: unit, expiry_date: finalExpiry, terms: terms.trim() || null, notes: notes.trim() || null, status: initial?.status === 'cancelled' ? 'cancelled' : 'active' };
    try { const result = initial ? await updateWarranty(initial.id, input) : await createWarranty(input); if (result.error) setError(result.error); else if (result.data) onSaved(result.data); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Warranty could not be saved.'); }
    finally { setBusy(false); }
  }
  const warrantyDocs = docs.filter(d => d.document_type === 'warranty' || d.id === documentId);
  return <SafeAreaView edges={['top']} style={[styles.flex, { backgroundColor: colors.background }]}><KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}><ScrollView contentContainerStyle={contentStyle} keyboardShouldPersistTaps="handled">
    <BackButton label="Back" onPress={onCancel} />
    <PageHeader eyebrow={initial ? 'Edit warranty' : 'New warranty'} title={initial ? 'Update coverage' : 'Add warranty'} subtitle="Track coverage and get reminded before it ends." />
    <Card style={styles.section}>
      <Text style={[typeScale.heading, { color: colors.text }]}>Product *</Text>
      {products.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>{products.map(p => <Chip role="radio" key={p.id} icon="cube-outline" label={p.product_name} selected={selectedProduct === p.id} onPress={() => setSelectedProduct(p.id)} />)}</ScrollView>
        : <Text style={[typeScale.caption, { color: colors.textMuted, marginTop: space.sm }]}>Register a product first; warranties are attached to products.</Text>}
      <Field label="Provider / manufacturer" value={provider} set={setProvider} placeholder="Provider name" />
      <ChipRow label="Warranty type">{(['manufacturer', 'extended', 'additional'] as const).map(t => <Chip role="radio" key={t} label={t[0].toUpperCase() + t.slice(1)} selected={type === t} onPress={() => setType(t)} />)}</ChipRow>
    </Card>
    <Card style={styles.section}>
      <Text style={[typeScale.heading, { color: colors.text }]}>Coverage period</Text>
      <Field label="Start date" value={start} set={setStart} placeholder="YYYY-MM-DD" />
      <ChipRow label="Expiry entry"><Chip role="radio" icon="calculator-outline" label="By duration" selected={!manual} onPress={() => setManual(false)} /><Chip role="radio" icon="calendar-outline" label="Manual expiry" selected={manual} onPress={() => setManual(true)} /></ChipRow>
      {!manual && <>
        <View style={styles.row}>
          <Field half label="Duration" value={duration} set={setDuration} placeholder="e.g. 2" numeric />
          <View style={[styles.half, styles.unit]}><Chip role="radio" label="Months" selected={unit === 'months'} onPress={() => setUnit('months')} /><Chip role="radio" label="Years" selected={unit === 'years'} onPress={() => setUnit('years')} /></View>
        </View>
        <View style={[styles.computed, { backgroundColor: computedExpiry ? colors.primarySoft : colors.surfaceMuted }]}>
          <Icon name={computedExpiry ? 'calendar' : 'calendar-outline'} size={18} color={computedExpiry ? colors.primary : colors.textMuted} />
          <Text style={[typeScale.label, { color: computedExpiry ? colors.primary : colors.textMuted, flex: 1 }]}>Calculated expiry: {computedExpiry ? regional.formatDate(computedExpiry) : 'Enter a valid start date and duration'}</Text>
        </View>
      </>}
      {manual && <Field label="Expiry date" value={expiry} set={setExpiry} placeholder="YYYY-MM-DD" />}
    </Card>
    <Card style={styles.section}>
      <Text style={[typeScale.heading, { color: colors.text }]}>Documents and terms</Text>
      <Text style={[typeScale.caption, styles.label, { color: colors.textMuted }]}>Warranty document (optional)</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}><Chip role="radio" label="None" selected={!documentId} onPress={() => setDocumentId(null)} />{warrantyDocs.map(d => <Chip role="radio" key={d.id} icon="document-text-outline" label={d.title} selected={documentId === d.id} onPress={() => setDocumentId(d.id)} />)}</ScrollView>
      {!warrantyDocs.length ? <Text style={[typeScale.caption, { color: colors.textSubtle, marginTop: space.xs }]}>Upload a document with the Warranty category to link it here.</Text> : null}
      <Field label="Warranty terms" value={terms} set={setTerms} placeholder="Coverage terms" multiline />
      <Field label="Notes" value={notes} set={setNotes} placeholder="Additional details" multiline />
    </Card>
    {error ? <Notice tone="danger" message={error} /> : null}
    <View style={styles.actions}><Button variant="secondary" label="Cancel" disabled={busy} onPress={onCancel} /><Button icon="checkmark" label={initial ? 'Save changes' : 'Add warranty'} busy={busy} onPress={() => void save()} /></View>
  </ScrollView></KeyboardAvoidingView></SafeAreaView>;
}
function Field({ label, value, set, placeholder, multiline, half, numeric }: { label: string; value: string; set: (x: string) => void; placeholder: string; multiline?: boolean; half?: boolean; numeric?: boolean }) {
  return <UiField style={half ? styles.half : undefined} label={label} value={value} onChangeText={set} placeholder={placeholder} multiline={multiline} keyboardType={numeric ? 'number-pad' : 'default'} />;
}
const styles = StyleSheet.create({
  flex: { flex: 1 },
  section: { marginBottom: space.lg },
  row: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md, alignItems: 'flex-end' },
  half: { flex: 1, minWidth: 150 },
  unit: { flexDirection: 'row', gap: space.sm, minHeight: 46, alignItems: 'center' },
  label: { fontWeight: '700', marginTop: space.md, marginBottom: space.xs },
  chips: { gap: space.sm, marginTop: space.sm },
  computed: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.md, marginTop: space.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.sm },
});
