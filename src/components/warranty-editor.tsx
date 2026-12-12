import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { listDocuments, type DocumentRecord } from '@/lib/supabase/services/documents';
import { listProducts, type ProductRecord } from '@/lib/supabase/services/products';
import { createWarranty, updateWarranty, type WarrantyRecord } from '@/lib/supabase/services/warranties';
import { calculateExpiryDate, isValidDateOnly } from '@/lib/warranties/logic';

export default function WarrantyEditor({ initial, productId, onSaved, onCancel }: { initial?: WarrantyRecord; productId?: string; onSaved: (w: WarrantyRecord) => void; onCancel: () => void }) {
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
  return <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
    <Text style={s.eyebrow}>{initial ? 'EDIT WARRANTY' : 'NEW WARRANTY'}</Text><Text style={s.title}>{initial ? 'Update coverage' : 'Add warranty'}</Text>
    <View style={s.card}>
      <Text style={s.label}>PRODUCT *</Text><ScrollView horizontal contentContainerStyle={s.row}>{products.map(p => <Choice key={p.id} label={p.product_name} selected={selectedProduct === p.id} onPress={() => setSelectedProduct(p.id)} />)}</ScrollView>
      <Field label="PROVIDER / MANUFACTURER" value={provider} set={setProvider} placeholder="Provider name" />
      <Text style={s.label}>WARRANTY TYPE</Text><View style={s.row}>{(['manufacturer', 'extended', 'additional'] as const).map(t => <Choice key={t} label={t[0].toUpperCase() + t.slice(1)} selected={type === t} onPress={() => setType(t)} />)}</View>
      <Field label="START DATE" value={start} set={setStart} placeholder="YYYY-MM-DD" />
      <Text style={s.label}>EXPIRY ENTRY</Text><View style={s.row}><Choice label="By duration" selected={!manual} onPress={() => setManual(false)} /><Choice label="Manual expiry" selected={manual} onPress={() => setManual(true)} /></View>
      {!manual && <><Field label="DURATION" value={duration} set={setDuration} placeholder="e.g. 2" /><View style={s.row}><Choice label="Months" selected={unit === 'months'} onPress={() => setUnit('months')} /><Choice label="Years" selected={unit === 'years'} onPress={() => setUnit('years')} /></View><Text style={s.hint}>Calculated expiry: {computedExpiry ?? 'Enter a valid start date and duration'}</Text></>}
      {manual && <Field label="EXPIRY DATE" value={expiry} set={setExpiry} placeholder="YYYY-MM-DD" />}
      <Text style={s.label}>WARRANTY DOCUMENT (OPTIONAL)</Text><ScrollView horizontal contentContainerStyle={s.row}><Choice label="None" selected={!documentId} onPress={() => setDocumentId(null)} />{docs.filter(d => d.document_type === 'warranty' || d.id === documentId).map(d => <Choice key={d.id} label={d.title} selected={documentId === d.id} onPress={() => setDocumentId(d.id)} />)}</ScrollView>
      <Field label="WARRANTY TERMS" value={terms} set={setTerms} placeholder="Coverage terms" multiline /><Field label="NOTES" value={notes} set={setNotes} placeholder="Additional details" multiline />
    </View>
    {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}<Pressable disabled={busy} onPress={() => void save()} style={s.primary}>{busy ? <ActivityIndicator color="white" /> : <Text style={s.primaryText}>{initial ? 'Save changes' : 'Add warranty'}</Text>}</Pressable><Pressable onPress={onCancel} style={s.cancel}><Text style={s.cancelText}>Cancel</Text></Pressable>
  </ScrollView>;
}
function Field({ label, value, set, placeholder, multiline }: { label: string; value: string; set: (x: string) => void; placeholder: string; multiline?: boolean }) { return <><Text style={s.label}>{label}</Text><TextInput accessibilityLabel={label} value={value} onChangeText={set} placeholder={placeholder} multiline={multiline} style={[s.input, multiline && { minHeight: 80 }]} /></>; }
function Choice({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) { return <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress} style={[s.choice, selected && s.choiceOn]}><Text style={{ color: selected ? '#176b5b' : '#66756d', fontSize: 12 }}>{label}</Text></Pressable>; }
const s = StyleSheet.create({ content: { padding: 20, paddingBottom: 40, width: '100%', maxWidth: 760, alignSelf: 'center' }, eyebrow: { color: '#668277', fontSize: 10, letterSpacing: 1.8, fontWeight: '800' }, title: { fontSize: 27, fontWeight: '700', color: '#20332a', marginVertical: 12 }, card: { backgroundColor: '#fff', borderRadius: 17, padding: 16, borderWidth: 1, borderColor: '#e9eeea' }, label: { marginTop: 13, marginBottom: 7, color: '#6b7c72', fontSize: 10, letterSpacing: 1.1, fontWeight: '800' }, input: { minHeight: 46, borderRadius: 12, borderWidth: 1, borderColor: '#e2e9e3', backgroundColor: '#fbfcfa', paddingHorizontal: 12, paddingVertical: 10, color: '#27372f' }, row: { flexDirection: 'row', gap: 8, alignItems: 'center' }, choice: { padding: 10, borderRadius: 10, backgroundColor: '#f1f4f1' }, choiceOn: { backgroundColor: '#dcebe2' }, hint: { color: '#63746b', marginTop: 9 }, error: { color: '#ac3f32', backgroundColor: '#fff1ed', padding: 12, borderRadius: 12, marginTop: 12 }, primary: { minHeight: 52, alignItems: 'center', justifyContent: 'center', backgroundColor: '#176b5b', borderRadius: 14, marginTop: 15 }, primaryText: { color: '#fff', fontWeight: '700' }, cancel: { minHeight: 45, justifyContent: 'center', alignItems: 'center' }, cancelText: { color: '#718078' } });
