import { File } from 'expo-file-system';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';

import { createDocumentWithFile, updateDocument, validateDocumentFile, type DocumentRecord, type NewDocumentInput } from '@/lib/supabase/services/documents';

type PickedFile = { uri: string; name: string; mimeType: string; size?: number; browserFile?: Blob };
type Props = { initial?: DocumentRecord; onSaved: (document: DocumentRecord) => void; onCancel: () => void };

const CATEGORIES = [
  { id: 'invoice', label: 'Invoice' },
  { id: 'receipt', label: 'Receipt' },
  { id: 'warranty', label: 'Warranty' },
  { id: 'other', label: 'Other' },
] as const;

function mimeFromName(name: string): string {
  const extension = name.split('.').pop()?.toLowerCase();
  if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg';
  if (extension === 'png') return 'image/png';
  if (extension === 'webp') return 'image/webp';
  if (extension === 'heic' || extension === 'heif') return 'image/heic';
  if (extension === 'pdf') return 'application/pdf';
  return 'application/octet-stream';
}

function validateForm(title: string, date: string, amount: string, pickedFile: PickedFile | null, editing: boolean): string | null {
  if (!title.trim()) return 'Add a title for this document.';
  if (!editing && !pickedFile) return 'Choose a document image or PDF first.';
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return 'Enter the purchase date as YYYY-MM-DD.';
  if (date) {
    const parsedDate = new Date(`${date}T00:00:00`);
    if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) return 'Enter a valid purchase date.';
  }
  if (amount && (!/^\d{1,10}(\.\d{1,2})?$/.test(amount) || Number(amount) < 0)) return 'Enter a positive amount with up to two decimal places.';
  return null;
}

export default function DocumentEditor({ initial, onSaved, onCancel }: Props) {
  const { width } = useWindowDimensions();
  const [title, setTitle] = useState(initial?.title ?? '');
  const [category, setCategory] = useState<DocumentRecord['document_type']>(initial?.document_type ?? 'invoice');
  const [merchant, setMerchant] = useState(initial?.seller_name ?? '');
  const [purchaseDate, setPurchaseDate] = useState(initial?.purchase_date ?? '');
  const [amount, setAmount] = useState(initial?.total_amount == null ? '' : String(initial.total_amount));
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [pickedFile, setPickedFile] = useState<PickedFile | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitInFlight = useRef(false);
  const editing = Boolean(initial);

  function acceptImage(asset: ImagePicker.ImagePickerAsset) {
    const name = asset.fileName || `document.${asset.mimeType?.split('/')[1] ?? 'jpg'}`;
    setPickedFile({ uri: asset.uri, name, mimeType: asset.mimeType || asset.file?.type || mimeFromName(name), size: asset.fileSize ?? asset.file?.size, browserFile: asset.file });
    setError(null);
  }

  async function pickGallery() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setError('Allow photo library access to choose an image.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsEditing: false });
    if (!result.canceled && result.assets[0]) acceptImage(result.assets[0]);
  }

  async function takePhoto() {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      setError('Allow camera access to take a document photo.');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1, allowsEditing: false });
    if (!result.canceled && result.assets[0]) acceptImage(result.assets[0]);
  }

  async function pickPdf() {
    const result = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true, multiple: false });
    if (!result.canceled && result.assets[0]) {
      const asset = result.assets[0];
      setPickedFile({ uri: asset.uri, name: asset.name, mimeType: asset.mimeType || asset.file?.type || mimeFromName(asset.name), size: asset.size ?? asset.file?.size, browserFile: asset.file });
      setError(null);
    }
  }

  async function runPicker(picker: () => Promise<void>) {
    try {
      await picker();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The file picker could not be opened.');
    }
  }

  async function handleSubmit() {
    if (submitInFlight.current) return;
    const formError = validateForm(title, purchaseDate, amount, pickedFile, editing);
    if (formError) { setError(formError); return; }
    submitInFlight.current = true;
    setBusy(true);
    setError(null);
    const metadata: NewDocumentInput = {
      title: title.trim(),
      document_type: category,
      seller_name: merchant.trim() || null,
      purchase_date: purchaseDate.trim() || null,
      total_amount: amount ? Number(amount) : null,
      notes: notes.trim() || null,
    };
    try {
      let result;
      if (initial) {
        result = await updateDocument(initial.id, metadata);
      } else if (pickedFile) {
        if (typeof pickedFile.size === 'number' && pickedFile.size > 20 * 1024 * 1024) {
          setError('Files must be 20 MB or smaller.');
          return;
        }
        const content = await readPickedContent(pickedFile);
        const validation = validateDocumentFile(content, pickedFile.mimeType);
        if (validation.error) { setError(validation.error); return; }
        result = await createDocumentWithFile(metadata, content, pickedFile.mimeType, pickedFile.name);
      }
      if (!result) return;
      if (result.error !== null) setError(result.error);
      else if (result.data !== null) onSaved(result.data);
      else setError('The document could not be saved. Please try again.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'We could not save this document. Please try again.');
    } finally {
      submitInFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
      <ScrollView contentContainerStyle={[styles.content, width >= 720 && styles.wideContent]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={styles.headingBlock}>
          <Text style={styles.eyebrow}>{editing ? 'DOCUMENT DETAILS' : 'NEW DOCUMENT'}</Text>
          <Text style={styles.heading}>{editing ? 'Make it yours.' : 'Save it for later.'}</Text>
          <Text style={styles.subheading}>{editing ? 'Keep the details current and easy to find.' : 'Add a clear photo or PDF, then fill in what you know.'}</Text>
        </View>

        {!editing && <View style={styles.pickerCard}>
          <Text style={styles.fieldLabel}>DOCUMENT FILE <Text style={styles.required}>*</Text></Text>
          <View style={styles.pickerActions}>
            <Pressable accessibilityRole="button" onPress={() => void runPicker(pickGallery)} style={styles.pickerButton}><Text style={styles.pickerIcon}>▧</Text><Text style={styles.pickerLabel}>Gallery</Text></Pressable>
            <Pressable accessibilityRole="button" onPress={() => void runPicker(takePhoto)} style={styles.pickerButton}><Text style={styles.pickerIcon}>◉</Text><Text style={styles.pickerLabel}>Camera</Text></Pressable>
            <Pressable accessibilityRole="button" onPress={() => void runPicker(pickPdf)} style={styles.pickerButton}><Text style={styles.pickerIcon}>PDF</Text><Text style={styles.pickerLabel}>Choose PDF</Text></Pressable>
          </View>
          <Text numberOfLines={1} style={styles.fileHint}>{pickedFile ? `${pickedFile.name}${pickedFile.size ? ` · ${(pickedFile.size / (1024 * 1024)).toFixed(1)} MB` : ''}` : 'JPG, PNG, WebP, HEIC or PDF · up to 20 MB'}</Text>
        </View>}

        <View style={styles.formCard}>
          <FieldLabel label="TITLE" required />
          <TextInput accessibilityLabel="Document title" onChangeText={setTitle} placeholder="e.g. Coffee machine receipt" placeholderTextColor="#a0aaa4" returnKeyType="next" style={styles.input} value={title} />

          <FieldLabel label="CATEGORY" required />
          <View style={styles.categories}>
            {CATEGORIES.map((item) => <Pressable key={item.id} accessibilityRole="button" accessibilityState={{ selected: category === item.id }} onPress={() => setCategory(item.id)} style={[styles.categoryChoice, category === item.id && styles.categoryChoiceSelected]}><Text style={[styles.categoryChoiceText, category === item.id && styles.categoryChoiceTextSelected]}>{item.label}</Text></Pressable>)}
          </View>

          <FieldLabel label="STORE OR MERCHANT" />
          <TextInput accessibilityLabel="Store or merchant" autoCapitalize="words" onChangeText={setMerchant} placeholder="e.g. Northstar Home" placeholderTextColor="#a0aaa4" returnKeyType="next" style={styles.input} value={merchant} />

          <FieldLabel label="PURCHASE DATE" />
          <TextInput accessibilityLabel="Purchase date" keyboardType="numbers-and-punctuation" onChangeText={setPurchaseDate} placeholder="YYYY-MM-DD" placeholderTextColor="#a0aaa4" style={styles.input} value={purchaseDate} />

          <FieldLabel label="AMOUNT" />
          <TextInput accessibilityLabel="Purchase amount" keyboardType="decimal-pad" onChangeText={setAmount} placeholder="0.00" placeholderTextColor="#a0aaa4" style={styles.input} value={amount} />

          <FieldLabel label="NOTES" />
          <TextInput accessibilityLabel="Notes" multiline onChangeText={setNotes} placeholder="Add a reminder or a useful detail" placeholderTextColor="#a0aaa4" style={[styles.input, styles.notesInput]} textAlignVertical="top" value={notes} />
        </View>

        {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => void handleSubmit()} style={({ pressed }) => [styles.saveButton, pressed && styles.pressed, busy && styles.disabled]}>
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.saveButtonText}>{editing ? 'Save changes' : 'Save document'}</Text>}
        </Pressable>
        <Pressable accessibilityRole="button" disabled={busy} onPress={onCancel} style={styles.cancelButton}><Text style={styles.cancelText}>Cancel</Text></Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

async function readPickedContent(pickedFile: PickedFile): Promise<ArrayBuffer> {
  if (Platform.OS === 'web') {
    if (pickedFile.browserFile) return pickedFile.browserFile.arrayBuffer();
    const response = await fetch(pickedFile.uri);
    if (!response.ok) throw new Error('The selected browser file could not be read.');
    return response.arrayBuffer();
  }
  return new File(pickedFile.uri).arrayBuffer();
}

function FieldLabel({ label, required = false }: { label: string; required?: boolean }) {
  return <Text style={styles.fieldLabel}>{label}{required && <Text style={styles.required}> *</Text>}</Text>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 }, content: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 34 }, wideContent: { width: '100%', maxWidth: 760, alignSelf: 'center' },
  headingBlock: { marginBottom: 21 }, eyebrow: { color: '#668277', letterSpacing: 1.8, fontSize: 10, fontWeight: '800', marginBottom: 7 }, heading: { color: '#20332a', fontSize: 27, fontWeight: '700' }, subheading: { color: '#748179', fontSize: 13, lineHeight: 19, marginTop: 5 },
  pickerCard: { borderRadius: 17, backgroundColor: '#e9f0eb', padding: 15, marginBottom: 13 }, pickerActions: { flexDirection: 'row', gap: 9, marginTop: 11 }, pickerButton: { flex: 1, minHeight: 72, borderRadius: 13, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', gap: 4 }, pickerIcon: { color: '#34745f', fontSize: 18, fontWeight: '800' }, pickerLabel: { color: '#52685c', fontSize: 11, fontWeight: '700' }, fileHint: { color: '#718078', marginTop: 12, fontSize: 11 },
  formCard: { backgroundColor: '#fff', borderRadius: 17, padding: 16, borderWidth: 1, borderColor: '#e9eeea' }, fieldLabel: { marginTop: 13, marginBottom: 7, color: '#6b7c72', fontSize: 10, letterSpacing: 1.2, fontWeight: '800' }, required: { color: '#c56a4d' }, input: { minHeight: 47, borderRadius: 12, borderWidth: 1, borderColor: '#e2e9e3', backgroundColor: '#fbfcfa', paddingHorizontal: 12, paddingVertical: 10, color: '#27372f', fontSize: 14 }, notesInput: { minHeight: 92, paddingTop: 12 },
  categories: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, categoryChoice: { paddingHorizontal: 12, paddingVertical: 9, borderRadius: 18, backgroundColor: '#f1f4f1', borderWidth: 1, borderColor: '#edf0ed' }, categoryChoiceSelected: { backgroundColor: '#dcebe2', borderColor: '#c7dfd2' }, categoryChoiceText: { color: '#708078', fontSize: 12, fontWeight: '600' }, categoryChoiceTextSelected: { color: '#176b5b' }, error: { color: '#ac3f32', backgroundColor: '#fff1ed', padding: 12, borderRadius: 12, marginTop: 12, fontSize: 12, lineHeight: 18 },
  saveButton: { minHeight: 53, alignItems: 'center', justifyContent: 'center', backgroundColor: '#176b5b', borderRadius: 15, marginTop: 17 }, saveButtonText: { color: '#fff', fontWeight: '700', fontSize: 14 }, disabled: { opacity: 0.65 }, pressed: { opacity: 0.82 }, cancelButton: { minHeight: 44, justifyContent: 'center', alignItems: 'center', marginTop: 4 }, cancelText: { color: '#718078', fontSize: 13, fontWeight: '600' },
});
