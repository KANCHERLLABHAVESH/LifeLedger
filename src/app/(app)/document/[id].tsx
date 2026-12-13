import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import * as Clipboard from 'expo-clipboard';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import DocumentEditor from '../../../components/document-editor';
import { BackButton, Badge, Button, Card, DetailRow, Icon, Notice, ProgressBar, Screen, ScrollScreen, StateView, StatusBadge, useConfirm, usePageLayout, type IconName } from '../../../components/ui';
import { showMessage } from '@/lib/platform/feedback';
import { documentTypeMeta, extractionStatusMeta, fileKindLabel, ocrStatusMeta } from '@/lib/ui/status';
import { radius, space, type } from '@/lib/ui/tokens';
import { deleteDocument, getDocument, createDocumentSignedUrl, type DocumentRecord } from '@/lib/supabase/services/documents';
import { documentOcrSupport, requestDocumentOcr } from '@/lib/supabase/services/ocr';
import { requestInvoiceExtraction } from '@/lib/supabase/services/ai-extraction';
import { canStartOcr, validateOcrRequest } from '@/lib/ocr/validation';
import { useAuth } from '@/lib/auth/auth-provider';
import { useAppTheme } from '@/lib/settings/theme';
import { useRegionalSettings } from '@/lib/settings/regional';

/** Currency from a confirmed AI extraction; null when it was never confirmed (shown as assumed). */
function confirmedCurrency(document: { ai_extraction_status: string; ai_extraction_data: unknown }): string | null {
  if (document.ai_extraction_status !== 'confirmed') return null;
  const value = (document.ai_extraction_data as { currency?: { value?: unknown } } | null)?.currency?.value;
  return typeof value === 'string' ? value : null;
}

export default function DocumentDetailScreen() {
  const { colors } = useAppTheme();
  const confirm = useConfirm();
  const regional = useRegionalSettings();
  const displayDate = (date: string | null) => date ? regional.formatDate(date) : 'Not added';
  // The amount is shown exactly as saved; its currency is known only once AI extraction is confirmed.
  const displayAmount = (amount: number | null, currency: string | null) => amount == null ? 'Not added' : regional.formatAmount(amount, currency).text;
  const { id } = useLocalSearchParams<{ id: string }>();
  const { width } = usePageLayout();
  const wide = width >= 900;
  const [document, setDocument] = useState<DocumentRecord | null>(null);
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [imagePreviewFailed, setImagePreviewFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrActionError, setOcrActionError] = useState<string | null>(null);
  const [ocrProgress, setOcrProgress] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [clockNow, setClockNow] = useState<number | null>(null);
  const { session } = useAuth();
  const processingDocumentId = document?.extraction_status === 'processing' ? document.id : null;
  const aiProcessingDocumentId = document?.ai_extraction_status === 'processing' ? document.id : null;

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const result = await (id ? getDocument(id) : Promise.resolve({ data: null, error: 'Document not found.' }));
        if (!active) return;
        if (result.error !== null) { setError(result.error); setDocument(null); return; }
        if (result.data === null) { setError('Document not found.'); setDocument(null); return; }
        setDocument(result.data);
        const preview = await createDocumentSignedUrl(result.data.storage_path, 300);
        if (!active) return;
        if (preview.error !== null) setPreviewError(preview.error);
        else if (preview.data !== null) setSignedUrl(preview.data);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'This document could not be loaded.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [id]);

  useEffect(() => {
    if (!processingDocumentId) return;
    let active = true;
    const timer = setInterval(() => {
      void getDocument(processingDocumentId).then(result => { if (active && result.data) setDocument(result.data); });
    }, 2500);
    return () => { active = false; clearInterval(timer); };
  }, [processingDocumentId]);

  useEffect(() => {
    if (!aiProcessingDocumentId) return;
    let active = true;
    const timer = setInterval(() => { setClockNow(Date.now()); void getDocument(aiProcessingDocumentId).then(result => { if (active && result.data) setDocument(result.data); }); }, 2500);
    return () => { active = false; clearInterval(timer); };
  }, [aiProcessingDocumentId]);

  async function confirmDelete() {
    if (!document || deleting) return;
    setDeleting(true);
    try {
      const result = await deleteDocument(document.id);
      if (result.error) {
        if (result.error.startsWith('Document details were deleted')) {
          showMessage('Document removed', result.error);
          router.back();
        } else showMessage('Could not delete document', result.error);
      } else {
        showMessage('Document removed', 'The document and its private file were deleted.');
        router.back();
      }
    } catch (cause) {
      showMessage('Could not delete document', cause instanceof Error ? cause.message : 'Please try again.');
    } finally {
      setDeleting(false);
    }
  }

  async function askToDelete() {
    const confirmed = await confirm({ title: 'Delete this document?', message: 'Its details and private file will be removed. This cannot be undone.', confirmLabel: 'Delete document' });
    if (confirmed) void confirmDelete();
  }

  async function extractText() {
    if (!document || ocrBusy || !session?.user.id) return;
    setOcrBusy(true);
    setOcrActionError(null);
    try {
      const result = await requestDocumentOcr(document.id, setOcrProgress);
      if (result.data) setDocument(result.data);
      if (result.error) {
        setOcrActionError(result.error);
        const latest = await getDocument(document.id);
        if (latest.data) setDocument(latest.data);
      }
    } catch (cause) {
      setOcrActionError(cause instanceof Error ? cause.message : 'Text extraction could not be started.');
      const latest = await getDocument(document.id);
      if (latest.data) setDocument(latest.data);
    } finally {
      setOcrBusy(false);
      setOcrProgress(null);
    }
  }

  async function copyExtractedText() {
    if (!document?.extracted_text) return;
    try {
      await Clipboard.setStringAsync(document.extracted_text);
      showMessage('Text copied', 'Extracted text was copied to the clipboard.');
    } catch (cause) {
      showMessage('Could not copy text', cause instanceof Error ? cause.message : 'Please try again.');
    }
  }

  async function extractInvoiceData() {
    if (!document || aiBusy) return;
    setAiBusy(true); setAiError(null);
    try {
      const result = await requestInvoiceExtraction(document.id);
      if (result.error) setAiError(result.error);
      const latest = await getDocument(document.id);
      if (latest.data) setDocument(latest.data);
    } catch (cause) { setAiError(cause instanceof Error ? cause.message : 'Invoice extraction failed.'); }
    finally { setAiBusy(false); }
  }

  if (editing && document) {
    return <Screen><DocumentEditor initial={document} onCancel={() => setEditing(false)} onSaved={(updated: DocumentRecord) => { setDocument(updated); setEditing(false); }} /></Screen>;
  }

  if (loading) return <Screen><StateView kind="loading" message="Opening your document…" /></Screen>;
  if (error || !document) return <Screen><StateView kind="error" icon="document-outline" title="This document isn’t available" message={error ?? 'It may have been removed.'} actionLabel="Go back" onAction={() => router.back()} /></Screen>;

  const isImage = document.file_type.startsWith('image/');
  const aiStatus = document.ai_extraction_status ?? 'not_requested';
  const aiStartedAt = document.ai_extraction_started_at ? Date.parse(document.ai_extraction_started_at) : Number.NaN;
  const aiStalled = aiStatus === 'processing' && clockNow !== null && (!Number.isFinite(aiStartedAt) || clockNow - aiStartedAt >= 5 * 60 * 1000);
  const ocrOwnedAndTyped = Boolean(session?.user.id && validateOcrRequest({ userId: session.user.id, storagePath: document.storage_path, fileType: document.file_type }).valid);
  // OCR runs on this device; some platforms cannot read some types (ML Kit on Android/iOS reads images, not PDFs).
  const ocrSupport = documentOcrSupport(document.file_type);
  const ocrEligible = ocrOwnedAndTyped && ocrSupport.supported;
  const ocrUnavailableHint = ocrOwnedAndTyped && !ocrSupport.supported ? ocrSupport.reason : 'OCR is available for JPEG, PNG, WebP, and PDF files.';
  const typeMeta = documentTypeMeta(document.document_type);

  return (
    <ScrollScreen maxWidth={1120}>
      <BackButton label="Documents" onPress={() => router.back()} />
      <View style={styles.titleRow}>
        <View style={[styles.typeTile, { backgroundColor: colors.primarySoft }]}><Icon name={typeMeta.icon as IconName} size={22} color={colors.primary} /></View>
        <View style={styles.titleCopy}>
          <Text accessibilityRole="header" style={[wide ? type.display : type.title, { color: colors.text }]}>{document.title}</Text>
          <Text style={[type.body, { color: colors.textMuted, marginTop: 2 }]}>{document.seller_name || 'Merchant not added'}</Text>
          <View style={styles.badges}>
            <Badge label={typeMeta.label} tone="primary" />
            <StatusBadge meta={ocrStatusMeta(document.extraction_status)} />
            {['invoice', 'receipt'].includes(document.document_type) ? <StatusBadge meta={extractionStatusMeta(aiStatus)} /> : null}
          </View>
        </View>
        <View style={styles.headerActions}>
          <Button label="Edit" icon="create-outline" variant="secondary" onPress={() => setEditing(true)} />
          <Button label="Delete" icon="trash-outline" variant="dangerGhost" busy={deleting} onPress={() => void askToDelete()} />
        </View>
      </View>

      <View style={[styles.columns, wide && styles.wideColumns]}>
        <View style={[styles.previewColumn, wide && styles.wideColumn]}>
          <Card padded={false} style={styles.previewCard}>
            {signedUrl && isImage && !imagePreviewFailed ? <Image accessibilityLabel="Document preview" onError={() => setImagePreviewFailed(true)} resizeMode="contain" source={{ uri: signedUrl }} style={[styles.imagePreview, { backgroundColor: colors.surfaceMuted }]} /> : (
              <Pressable accessibilityRole="button" disabled={!signedUrl} onPress={() => signedUrl && void openPreview(signedUrl)} style={[styles.filePreview, { backgroundColor: colors.surfaceMuted }]}>
                <View style={[styles.fileIcon, { backgroundColor: colors.surface }]}><Icon name={document.file_type === 'application/pdf' ? 'document-text' : 'document'} size={30} color={colors.primary} /></View>
                <Text style={[type.heading, { color: colors.text, textAlign: 'center' }]}>{signedUrl ? (document.file_type === 'application/pdf' ? 'Open PDF' : imagePreviewFailed ? 'Image preview is unavailable here' : 'Preview unavailable') : 'Preview unavailable'}</Text>
                <Text style={[type.caption, { color: colors.textMuted, textAlign: 'center' }]}>{previewError ?? (imagePreviewFailed ? 'Tap to open the private original file' : 'Private, time-limited file access')}</Text>
              </Pressable>
            )}
            {signedUrl && isImage && !imagePreviewFailed ? <View style={[styles.previewFooter, { borderTopColor: colors.border }]}>
              <Text style={[type.caption, { color: colors.textMuted, flex: 1 }]}>Private link · expires in 5 minutes</Text>
              <Button size="sm" variant="ghost" icon="open-outline" label="Open original" onPress={() => void openPreview(signedUrl)} />
            </View> : null}
          </Card>
        </View>

        <View style={[styles.detailsColumn, wide && styles.wideColumn]}>
          <Card>
            <Text style={[type.heading, { color: colors.text }]}>Details</Text>
            <DetailRow first label="Purchase date" value={displayDate(document.purchase_date)} />
            <DetailRow label="Purchase amount" value={displayAmount(document.total_amount, confirmedCurrency(document))} />
            <DetailRow label="File" value={`${fileKindLabel(document.file_type)} · ${document.file_type.replace('image/', '').replace('application/', '').toUpperCase()}`} />
            <DetailRow label="Added" value={displayDate(document.created_at)} />
            {document.notes ? <DetailRow label="Notes" value={document.notes} /> : null}
          </Card>

          <Card style={styles.block}>
            <View style={styles.cardHead}><Text style={[type.heading, styles.flex, { color: colors.text }]}>Extracted text</Text><StatusBadge meta={ocrStatusMeta(document.extraction_status)} /></View>
            {document.extraction_status === 'complete' && document.extracted_text ? <>
              <Text selectable style={[styles.extractedText, { backgroundColor: colors.background, borderColor: colors.border, color: colors.text }]}>{document.extracted_text}</Text>
              <View style={styles.cardActions}><Button size="sm" variant="ghost" icon="copy-outline" label="Copy text" onPress={() => void copyExtractedText()} /></View>
            </> : document.extraction_status === 'complete' ? <Text style={[type.caption, styles.hint, { color: colors.textMuted }]}>No readable text was saved for this document.</Text>
              : document.extraction_status === 'processing' || ocrBusy ? <View style={styles.hint}>
                <ProgressBar progress={null} label={ocrProgress ?? 'Reading your document…'} />
                {!ocrBusy && canStartOcr('processing', document.extraction_started_at) ? <View style={styles.cardActions}><Button size="sm" variant="ghost" icon="refresh" label="Retry stalled OCR" onPress={() => void extractText()} /></View> : null}
              </View>
              : document.extraction_status === 'failed' ? <>
                <View style={styles.hint}><Notice tone="danger" message={document.extraction_error || ocrActionError || 'Text extraction failed. Try again.'} /></View>
                {ocrEligible ? <Button label="Retry OCR" icon="refresh" busy={ocrBusy} onPress={() => void extractText()} /> : <Text style={[type.caption, { color: colors.textMuted }]}>{ocrUnavailableHint}</Text>}
              </>
              : <>
                <Text style={[type.caption, styles.hint, { color: colors.textMuted }]}>{ocrEligible ? 'Recognise text on this device. Your file is not sent to any OCR service, and your document details stay unchanged.' : ocrUnavailableHint}</Text>
                {ocrEligible ? <Button label="Extract text" icon="scan-outline" busy={ocrBusy} onPress={() => void extractText()} /> : null}
              </>}
            {ocrActionError && document.extraction_status !== 'failed' ? <View style={styles.hint}><Notice tone="danger" message={ocrActionError} /></View> : null}
          </Card>

          {['invoice', 'receipt'].includes(document.document_type) ? <Card style={styles.block}>
            <View style={styles.cardHead}><Text style={[type.heading, styles.flex, { color: colors.text }]}>Invoice data</Text><StatusBadge meta={extractionStatusMeta(aiStatus)} /></View>
            {document.extraction_status !== 'complete' ? <Text style={[type.caption, styles.hint, { color: colors.textMuted }]}>Complete text extraction before extracting invoice details.</Text>
              : aiStatus === 'processing' || aiBusy ? <View style={styles.hint}>
                <ProgressBar progress={null} label="Reading invoice details from the extracted text…" />
                {aiStalled && !aiBusy ? <View style={styles.cardActions}><Button size="sm" variant="ghost" icon="refresh" label="Retry stalled extraction" onPress={() => void extractInvoiceData()} /></View> : null}
              </View>
              : aiStatus === 'review' ? <>
                <Text style={[type.caption, styles.hint, { color: colors.textMuted }]}>Extraction is ready. Review and confirm every value before it is saved.</Text>
                <Button label="Review extracted data" icon="eye-outline" onPress={() => router.push(`/(app)/document/${document.id}/extraction-review`)} />
              </>
              : aiStatus === 'confirmed' ? <Text style={[type.caption, styles.hint, { color: colors.textMuted }]}>Reviewed extraction was confirmed and saved. Existing document and product details were preserved.</Text>
              : aiStatus === 'failed' ? <>
                <View style={styles.hint}><Notice tone="danger" message={document.ai_extraction_error || aiError || 'Extraction failed. Try again.'} /></View>
                <Button label="Retry extraction" icon="refresh" busy={aiBusy} onPress={() => void extractInvoiceData()} />
              </>
              : <>
                <Text style={[type.caption, styles.hint, { color: colors.textMuted }]}>Find invoice, product and explicitly printed warranty details in the extracted text. Anything missing or unclear is left blank, and you review everything before saving.</Text>
                <Button label="Extract invoice data" icon="sparkles-outline" busy={aiBusy} onPress={() => void extractInvoiceData()} />
              </>}
            {aiError && aiStatus !== 'failed' ? <View style={styles.hint}><Notice tone="danger" message={aiError} /></View> : null}
          </Card> : null}
          {deleting ? <View style={styles.block}><ActivityIndicator color={colors.danger} /></View> : null}
        </View>
      </View>
    </ScrollScreen>
  );
}

async function openPreview(url: string) {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined') window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  await WebBrowser.openBrowserAsync(url);
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  titleRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: space.md, marginBottom: space.xl },
  typeTile: { width: 48, height: 48, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  titleCopy: { flex: 1, minWidth: 220 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginTop: space.sm },
  headerActions: { flexDirection: 'row', gap: space.sm },
  columns: { gap: space.lg },
  wideColumns: { flexDirection: 'row', alignItems: 'flex-start' },
  wideColumn: { flex: 1 },
  previewColumn: { minWidth: 0 },
  detailsColumn: { minWidth: 0 },
  previewCard: { overflow: 'hidden' },
  imagePreview: { width: '100%', height: 460 },
  filePreview: { minHeight: 260, alignItems: 'center', justifyContent: 'center', gap: space.sm, padding: space.xl },
  fileIcon: { width: 64, height: 72, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', marginBottom: space.xs },
  previewFooter: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.sm, borderTopWidth: StyleSheet.hairlineWidth },
  block: { marginTop: space.lg },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  hint: { marginTop: space.md, marginBottom: space.sm },
  extractedText: { maxHeight: 420, marginTop: space.md, padding: space.md, borderRadius: radius.md, borderWidth: 1, fontSize: 13, lineHeight: 20 },
  cardActions: { flexDirection: 'row', marginTop: space.sm },
});
