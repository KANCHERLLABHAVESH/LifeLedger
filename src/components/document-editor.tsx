import { File } from 'expo-file-system';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { useRef, useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { createDocumentWithFile, updateDocument, validateDocumentFile, type DocumentRecord, type NewDocumentInput } from '@/lib/supabase/services/documents';
import { useAppTheme } from '@/lib/settings/theme';
import { documentTypeMeta } from '@/lib/ui/status';
import { layout, radius, space, type, webTransition } from '@/lib/ui/tokens';
import { BackButton, Button, Card, Chip, Field, Icon, Notice, PageHeader, ProgressBar, usePageLayout, type IconName } from './ui';

type PickedFile = { uri: string; name: string; mimeType: string; size?: number; browserFile?: Blob };
type Props = { initial?: DocumentRecord; onSaved: (document: DocumentRecord) => void; onCancel: () => void };

const CATEGORIES = [
  { id: 'invoice', label: 'Invoice' },
  { id: 'receipt', label: 'Receipt' },
  { id: 'warranty', label: 'Warranty' },
  { id: 'other', label: 'Other' },
] as const;
type Stage = 'reading' | 'uploading' | 'saving' | null;
const STAGE_LABEL: Record<Exclude<Stage, null>, string> = { reading: 'Reading the file…', uploading: 'Uploading to your private storage…', saving: 'Saving changes…' };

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
  const { colors } = useAppTheme();
  const { contentStyle } = usePageLayout(layout.formMaxWidth);
  const [stage, setStage] = useState<Stage>(null);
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
        setStage('saving');
        result = await updateDocument(initial.id, metadata);
      } else if (pickedFile) {
        if (typeof pickedFile.size === 'number' && pickedFile.size > 20 * 1024 * 1024) {
          setError('Files must be 20 MB or smaller.');
          return;
        }
        setStage('reading');
        const content = await readPickedContent(pickedFile);
        const validation = validateDocumentFile(content, pickedFile.mimeType);
        if (validation.error) { setError(validation.error); return; }
        setStage('uploading');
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
      setStage(null);
    }
  }

  const isImage = pickedFile?.mimeType.startsWith('image/') ?? false;
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
      <ScrollView contentContainerStyle={contentStyle} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <BackButton label={editing ? 'Back to document' : 'Back'} onPress={onCancel} />
        <PageHeader eyebrow={editing ? 'Edit document' : 'New document'} title={editing ? 'Document details' : 'Add a document'}
          subtitle={editing ? 'Keep the details current and easy to find. The stored file is unchanged.' : 'Add a clear photo or PDF, then fill in what you know. Files are stored privately in your account.'} />

        {!editing && <Card style={styles.section}>
          <Text style={[type.heading, { color: colors.text }]}>File <Text style={{ color: colors.danger }}>*</Text></Text>
          {pickedFile ? <View style={[styles.preview, { borderColor: colors.border, backgroundColor: colors.background }]}>
            {isImage ? <Image accessibilityLabel="Selected image preview" source={{ uri: pickedFile.uri }} resizeMode="cover" style={[styles.thumb, { backgroundColor: colors.surfaceMuted }]} />
              : <View style={[styles.thumb, styles.thumbIcon, { backgroundColor: colors.primarySoft }]}><Icon name="document-text" size={28} color={colors.primary} /></View>}
            <View style={styles.previewCopy}>
              <Text numberOfLines={2} style={[type.label, { color: colors.text }]}>{pickedFile.name}</Text>
              <Text style={[type.caption, { color: colors.textMuted, marginTop: 2 }]}>{isImage ? 'Image' : 'PDF'}{pickedFile.size ? ` · ${(pickedFile.size / (1024 * 1024)).toFixed(1)} MB` : ''}</Text>
              <View style={styles.previewActions}><Button size="sm" variant="secondary" icon="swap-horizontal" label="Replace" disabled={busy} onPress={() => setPickedFile(null)} /></View>
            </View>
          </View> : <>
            <View style={styles.pickerActions}>
              <PickerTile icon="images-outline" label="Gallery" hint="Choose an image" onPress={() => void runPicker(pickGallery)} />
              <PickerTile icon="camera-outline" label="Camera" hint="Take a photo" onPress={() => void runPicker(takePhoto)} />
              <PickerTile icon="document-attach-outline" label="PDF" hint="Choose a PDF" onPress={() => void runPicker(pickPdf)} />
            </View>
            <Text style={[type.caption, { color: colors.textSubtle, marginTop: space.sm }]}>JPG, PNG, WebP, HEIC or PDF · up to 20 MB</Text>
          </>}
        </Card>}

        <Card style={styles.section}>
          <Text style={[type.heading, { color: colors.text }]}>Details</Text>
          <Field label="Title *" accessibilityLabel="Document title" onChangeText={setTitle} placeholder="e.g. Coffee machine receipt" returnKeyType="next" value={title} />
          <Text style={[type.caption, styles.label, { color: colors.textMuted }]}>Category *</Text>
          <View style={styles.categories}>
            {CATEGORIES.map((item) => <Chip key={item.id} role="radio" icon={documentTypeMeta(item.id).icon as IconName} label={item.label} selected={category === item.id} onPress={() => setCategory(item.id)} />)}
          </View>
          <Field label="Store or merchant" accessibilityLabel="Store or merchant" autoCapitalize="words" onChangeText={setMerchant} placeholder="e.g. Northstar Home" returnKeyType="next" value={merchant} />
          <View style={styles.row}>
            <Field style={styles.rowField} label="Purchase date" accessibilityLabel="Purchase date" hint="YYYY-MM-DD" keyboardType="numbers-and-punctuation" onChangeText={setPurchaseDate} placeholder="YYYY-MM-DD" value={purchaseDate} />
            <Field style={styles.rowField} label="Amount" accessibilityLabel="Purchase amount" keyboardType="decimal-pad" onChangeText={setAmount} placeholder="0.00" value={amount} />
          </View>
          <Field label="Notes" accessibilityLabel="Notes" multiline onChangeText={setNotes} placeholder="Add a reminder or a useful detail" textAlignVertical="top" value={notes} />
        </Card>

        {stage ? <Card style={styles.section}><ProgressBar progress={null} label={STAGE_LABEL[stage]} /></Card> : null}
        {error ? <View style={styles.section}><Notice tone="danger" message={error} /></View> : null}
        <View style={styles.actions}>
          <Button label="Cancel" variant="secondary" disabled={busy} onPress={onCancel} />
          <Button label={editing ? 'Save changes' : 'Save document'} icon={editing ? 'checkmark' : 'cloud-upload-outline'} busy={busy} onPress={() => void handleSubmit()} />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function PickerTile({ icon, label, hint, onPress }: { icon: IconName; label: string; hint: string; onPress: () => void }) {
  const { colors } = useAppTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={hint} onPress={onPress}
    style={(state) => { const hovered = (state as { hovered?: boolean }).hovered; return [styles.pickerButton, webTransition, { borderColor: hovered || state.pressed ? colors.primary : colors.border, backgroundColor: hovered || state.pressed ? colors.primarySoft : colors.background }]; }}>
    <Icon name={icon} size={24} color={colors.primary} />
    <Text style={[type.label, { color: colors.text }]}>{label}</Text>
    <Text style={[type.caption, { color: colors.textMuted }]}>{hint}</Text>
  </Pressable>;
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

const styles = StyleSheet.create({
  flex: { flex: 1 },
  section: { marginBottom: space.lg },
  pickerActions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.md },
  pickerButton: { flexGrow: 1, flexBasis: 140, minHeight: 104, borderRadius: radius.lg, borderWidth: 1, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center', gap: space.xs, padding: space.md },
  preview: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.md, padding: space.md, borderRadius: radius.lg, borderWidth: 1 },
  thumb: { width: 72, height: 88, borderRadius: radius.md },
  thumbIcon: { alignItems: 'center', justifyContent: 'center' },
  previewCopy: { flex: 1, minWidth: 0 },
  previewActions: { flexDirection: 'row', marginTop: space.sm },
  label: { fontWeight: '700', marginTop: space.md, marginBottom: space.xs },
  categories: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  row: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md },
  rowField: { flex: 1, minWidth: 150 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.sm },
});
