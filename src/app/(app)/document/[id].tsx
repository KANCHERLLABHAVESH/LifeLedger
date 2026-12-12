import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import * as Clipboard from 'expo-clipboard';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import DocumentEditor from '../../../components/document-editor';
import { confirmAction, showMessage } from '@/lib/platform/feedback';
import { deleteDocument, getDocument, createDocumentSignedUrl, type DocumentRecord } from '@/lib/supabase/services/documents';
import { requestDocumentOcr } from '@/lib/supabase/services/ocr';
import { requestInvoiceExtraction } from '@/lib/supabase/services/ai-extraction';
import { canStartOcr, ocrStatusLabel, validateOcrRequest } from '@/lib/ocr/validation';
import { useAuth } from '@/lib/auth/auth-provider';

function displayDate(date: string | null): string {
  if (!date) return 'Not added';
  const parsed = new Date(`${date}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? date : parsed.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
}

function displayAmount(amount: number | null): string {
  return amount == null ? 'Not added' : amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function DocumentDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { width } = useWindowDimensions();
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
    const confirmed = await confirmAction('Delete this document?', 'Its details and private file will be removed.');
    if (confirmed) void confirmDelete();
  }

  async function extractText() {
    if (!document || ocrBusy || !session?.user.id) return;
    setOcrBusy(true);
    setOcrActionError(null);
    try {
      const result = await requestDocumentOcr(document.id);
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
    return <SafeAreaView edges={['top']} style={styles.screen}><DocumentEditor initial={document} onCancel={() => setEditing(false)} onSaved={(updated: DocumentRecord) => { setDocument(updated); setEditing(false); }} /></SafeAreaView>;
  }

  if (loading) return <SafeAreaView style={styles.center}><ActivityIndicator color="#176b5b" /><Text style={styles.muted}>Opening your document…</Text></SafeAreaView>;
  if (error || !document) return <SafeAreaView style={styles.center}><Text style={styles.errorTitle}>This document isn’t available</Text><Text style={styles.muted}>{error ?? 'It may have been removed.'}</Text><Pressable onPress={() => router.back()} style={styles.action}><Text style={styles.actionText}>Go back</Text></Pressable></SafeAreaView>;

  const isImage = document.file_type.startsWith('image/');
  const aiStatus = document.ai_extraction_status ?? 'not_requested';
  const aiStartedAt = document.ai_extraction_started_at ? Date.parse(document.ai_extraction_started_at) : Number.NaN;
  const aiStalled = aiStatus === 'processing' && clockNow !== null && (!Number.isFinite(aiStartedAt) || clockNow - aiStartedAt >= 5 * 60 * 1000);
  const ocrEligible = Boolean(session?.user.id && validateOcrRequest({ userId: session.user.id, storagePath: document.storage_path, fileType: document.file_type }).valid);

  return (
    <SafeAreaView edges={['top']} style={styles.screen}>
      <ScrollView contentContainerStyle={[styles.content, width >= 720 && styles.wideContent]} showsVerticalScrollIndicator={false}>
        <View style={styles.topBar}>
          <Pressable accessibilityRole="button" accessibilityLabel="Go back" onPress={() => router.back()} style={styles.backButton}><Text style={styles.backText}>‹</Text></Pressable>
          <Text style={styles.topTitle}>DOCUMENT DETAILS</Text>
          <View style={{ width: 42 }} />
        </View>

        <View style={[styles.columns, wide && styles.wideColumns]}>
          <View style={styles.previewColumn}>
            <View style={styles.previewCard}>
              {signedUrl && isImage && !imagePreviewFailed ? <Image accessibilityLabel="Document preview" onError={() => setImagePreviewFailed(true)} resizeMode="contain" source={{ uri: signedUrl }} style={styles.imagePreview} /> : (
                <Pressable accessibilityRole="button" disabled={!signedUrl} onPress={() => signedUrl && void openPreview(signedUrl)} style={styles.pdfPreview}>
                  <Text style={styles.pdfIcon}>{document.file_type === 'application/pdf' ? 'PDF' : 'FILE'}</Text><Text style={styles.previewTitle}>{signedUrl ? (document.file_type === 'application/pdf' ? 'Tap to view your document' : imagePreviewFailed ? 'Image preview is unavailable here' : 'Preview unavailable') : 'Preview unavailable'}</Text><Text style={styles.previewHint}>{previewError ?? (imagePreviewFailed ? 'Tap to open the private original file' : 'Private, time-limited file access')}</Text>
                </Pressable>
              )}
            </View>
          </View>
          <View style={styles.detailsColumn}>
            <View style={styles.titleBlock}>
              <View style={styles.categoryBadge}><Text style={styles.categoryText}>{document.document_type}</Text></View>
              <Text style={styles.title}>{document.title}</Text>
              <Text style={styles.subtitle}>{document.seller_name || 'Merchant not added'}</Text>
            </View>

            <View style={styles.detailsCard}>
              <Detail label="PURCHASE DATE" value={displayDate(document.purchase_date)} />
              <View style={styles.rule} />
              <Detail label="PURCHASE AMOUNT" value={displayAmount(document.total_amount)} />
              <View style={styles.rule} />
              <Detail label="FILE TYPE" value={document.file_type.replace('image/', '').toUpperCase()} />
              {document.notes ? <><View style={styles.rule} /><Detail label="NOTES" value={document.notes} /></> : null}
            </View>

            <View style={styles.ocrCard}>
              <View style={styles.ocrHeader}><Text style={styles.ocrTitle}>Extracted text</Text><Text style={[styles.ocrStatus, document.extraction_status === 'failed' && styles.ocrFailed]}>{ocrStatusLabel(document.extraction_status)}</Text></View>
              {document.extraction_status === 'complete' && document.extracted_text ? <>
                <Text selectable style={styles.extractedText}>{document.extracted_text}</Text>
                <Pressable accessibilityRole="button" onPress={() => void copyExtractedText()} style={styles.copyButton}><Text style={styles.copyText}>Copy text</Text></Pressable>
              </> : document.extraction_status === 'complete' ? <Text style={styles.ocrHint}>No readable text was saved for this document.</Text>
                : document.extraction_status === 'processing' || ocrBusy ? <View><View style={styles.processing}><ActivityIndicator color="#176b5b" /><Text style={styles.ocrHint}>Reading your document…</Text></View>{!ocrBusy && canStartOcr('processing', document.extraction_started_at) ? <Pressable accessibilityRole="button" onPress={() => void extractText()} style={styles.copyButton}><Text style={styles.copyText}>Retry stalled OCR</Text></Pressable> : null}</View>
                : document.extraction_status === 'failed' ? <><Text style={styles.ocrError}>{document.extraction_error || ocrActionError || 'Text extraction failed. Try again.'}</Text>{ocrEligible ? <Pressable accessibilityRole="button" disabled={ocrBusy} onPress={() => void extractText()} style={styles.ocrButton}>{ocrBusy ? <ActivityIndicator color="#fff" /> : <Text style={styles.ocrButtonText}>Retry OCR</Text>}</Pressable> : <Text style={styles.ocrHint}>OCR is available for JPEG, PNG, WebP, and PDF files.</Text>}</>
                    : <><Text style={styles.ocrHint}>{ocrEligible ? 'Extract readable text while keeping your document details unchanged.' : 'OCR is available for JPEG, PNG, WebP, and PDF files.'}</Text>{ocrEligible ? <Pressable accessibilityRole="button" disabled={ocrBusy} onPress={() => void extractText()} style={styles.ocrButton}>{ocrBusy ? <ActivityIndicator color="#fff" /> : <Text style={styles.ocrButtonText}>Extract text</Text>}</Pressable> : null}</>}
              {ocrActionError && document.extraction_status !== 'failed' ? <Text accessibilityRole="alert" style={styles.ocrError}>{ocrActionError}</Text> : null}
            </View>

            {['invoice', 'receipt'].includes(document.document_type) ? <View style={styles.ocrCard}>
              <View style={styles.ocrHeader}><Text style={styles.ocrTitle}>Invoice data</Text><Text style={[styles.ocrStatus, aiStatus === 'failed' && styles.ocrFailed]}>{aiStatus.replaceAll('_', ' ')}</Text></View>
              {document.extraction_status !== 'complete' ? <Text style={styles.ocrHint}>Complete text extraction before extracting invoice details.</Text>
                : aiStatus === 'processing' || aiBusy ? <View><View style={styles.processing}><ActivityIndicator color="#176b5b" /><Text style={styles.ocrHint}>Analyzing extracted text…</Text></View>{aiStalled && !aiBusy ? <Pressable accessibilityRole="button" onPress={() => void extractInvoiceData()} style={styles.copyButton}><Text style={styles.copyText}>Retry stalled extraction</Text></Pressable> : null}</View>
                : aiStatus === 'review' ? <><Text style={styles.ocrHint}>Extraction is ready. Review and confirm every value before it is saved.</Text><Pressable accessibilityRole="button" onPress={() => router.push(`/(app)/document/${document.id}/extraction-review`)} style={styles.ocrButton}><Text style={styles.ocrButtonText}>Review extracted data</Text></Pressable></>
                  : aiStatus === 'confirmed' ? <Text style={styles.ocrHint}>Reviewed extraction was confirmed and saved. Existing document and product details were preserved.</Text>
                    : aiStatus === 'failed' ? <><Text style={styles.ocrError}>{document.ai_extraction_error || aiError || 'Extraction failed. Try again.'}</Text><Pressable accessibilityRole="button" disabled={aiBusy} onPress={() => void extractInvoiceData()} style={styles.ocrButton}>{aiBusy ? <ActivityIndicator color="#fff" /> : <Text style={styles.ocrButtonText}>Retry extraction</Text>}</Pressable></>
                      : <><Text style={styles.ocrHint}>Use OCR text to suggest invoice, product and explicitly printed warranty details. You review everything before saving.</Text><Pressable accessibilityRole="button" disabled={aiBusy} onPress={() => void extractInvoiceData()} style={styles.ocrButton}>{aiBusy ? <ActivityIndicator color="#fff" /> : <Text style={styles.ocrButtonText}>Extract invoice data</Text>}</Pressable></>}
              {aiError && aiStatus !== 'failed' ? <Text accessibilityRole="alert" style={styles.ocrError}>{aiError}</Text> : null}
            </View> : null}

            <View style={styles.actions}>
              <Pressable accessibilityRole="button" onPress={() => setEditing(true)} style={styles.editButton}><Text style={styles.editText}>Edit details</Text></Pressable>
              <Pressable accessibilityRole="button" disabled={deleting} onPress={askToDelete} style={styles.deleteButton}>{deleting ? <ActivityIndicator color="#a94437" /> : <Text style={styles.deleteText}>Delete</Text>}</Pressable>
            </View>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return <View style={styles.detailRow}><Text style={styles.detailLabel}>{label}</Text><Text selectable style={styles.detailValue}>{value}</Text></View>;
}

async function openPreview(url: string) {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined') window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  await WebBrowser.openBrowserAsync(url);
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f5f7f3' }, content: { paddingHorizontal: 20, paddingBottom: 30 }, wideContent: { width: '100%', maxWidth: 1120, alignSelf: 'center' },
  center: { flex: 1, backgroundColor: '#f5f7f3', justifyContent: 'center', alignItems: 'center', padding: 28, gap: 11 },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12 }, backButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: '#fff', justifyContent: 'center', alignItems: 'center' }, backText: { fontSize: 33, lineHeight: 37, color: '#335f4d' }, topTitle: { color: '#718078', fontSize: 10, fontWeight: '800', letterSpacing: 1.8 },
  columns: { gap: 0 }, wideColumns: { flexDirection: 'row', alignItems: 'flex-start', gap: 30 }, previewColumn: { flex: 1.1, minWidth: 0 }, detailsColumn: { flex: 0.9, minWidth: 0 }, previewCard: { marginTop: 6, minHeight: 225, borderRadius: 20, overflow: 'hidden', backgroundColor: '#e8eee9', alignItems: 'center', justifyContent: 'center' }, imagePreview: { width: '100%', height: 420 }, pdfPreview: { width: '100%', minHeight: 225, alignItems: 'center', justifyContent: 'center' }, pdfIcon: { width: 54, height: 62, textAlign: 'center', textAlignVertical: 'center', backgroundColor: '#fff', overflow: 'hidden', borderRadius: 14, color: '#b65748', fontWeight: '800', fontSize: 15 }, previewTitle: { marginTop: 14, color: '#395c4c', fontWeight: '700', fontSize: 14 }, previewHint: { marginTop: 5, color: '#829087', fontSize: 11 },
  titleBlock: { marginTop: 23, marginBottom: 17 }, categoryBadge: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, backgroundColor: '#dcebe2' }, categoryText: { textTransform: 'capitalize', color: '#39715b', fontSize: 10, fontWeight: '800' }, title: { marginTop: 11, color: '#23372d', fontSize: 24, lineHeight: 30, fontWeight: '700' }, subtitle: { marginTop: 5, color: '#75847b', fontSize: 14 },
  detailsCard: { backgroundColor: '#fff', borderRadius: 17, paddingHorizontal: 16, borderWidth: 1, borderColor: '#ebefeb' }, detailRow: { paddingVertical: 15, gap: 6 }, detailLabel: { color: '#819087', letterSpacing: 1.1, fontSize: 9, fontWeight: '800' }, detailValue: { color: '#2b3e33', fontSize: 14, lineHeight: 20 }, rule: { height: 1, backgroundColor: '#eff2ef' },
  ocrCard: { marginTop: 13, backgroundColor: '#fff', borderRadius: 17, padding: 16, borderWidth: 1, borderColor: '#ebefeb' }, ocrHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }, ocrTitle: { color: '#2b3e33', fontSize: 16, fontWeight: '700' }, ocrStatus: { color: '#176b5b', backgroundColor: '#e6f0e9', paddingHorizontal: 9, paddingVertical: 6, borderRadius: 10, fontSize: 10, fontWeight: '700' }, ocrFailed: { color: '#a94437', backgroundColor: '#fff0ed' }, ocrHint: { marginTop: 10, color: '#75847b', fontSize: 12, lineHeight: 18 }, ocrError: { marginTop: 10, color: '#a94437', fontSize: 12, lineHeight: 18 }, extractedText: { maxHeight: 420, marginTop: 12, padding: 12, borderRadius: 12, backgroundColor: '#f6f8f5', color: '#34473d', fontSize: 13, lineHeight: 20 }, processing: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12 }, ocrButton: { minHeight: 44, marginTop: 12, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#176b5b' }, ocrButtonText: { color: '#fff', fontSize: 13, fontWeight: '700' }, copyButton: { alignSelf: 'flex-start', marginTop: 10, paddingHorizontal: 13, paddingVertical: 9, borderRadius: 10, backgroundColor: '#e5eee8' }, copyText: { color: '#176b5b', fontWeight: '700', fontSize: 12 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 17 }, editButton: { flex: 1, height: 51, borderRadius: 14, backgroundColor: '#176b5b', justifyContent: 'center', alignItems: 'center' }, editText: { color: '#fff', fontWeight: '700', fontSize: 14 }, deleteButton: { width: 105, height: 51, borderRadius: 14, backgroundColor: '#fff0ed', justifyContent: 'center', alignItems: 'center' }, deleteText: { color: '#ac4a3b', fontWeight: '700', fontSize: 14 },
  muted: { color: '#7d8982', fontSize: 13, textAlign: 'center', lineHeight: 19 }, errorTitle: { color: '#26392f', fontSize: 18, fontWeight: '700', textAlign: 'center' }, action: { marginTop: 10, paddingHorizontal: 18, paddingVertical: 11, borderRadius: 12, backgroundColor: '#176b5b' }, actionText: { color: '#fff', fontWeight: '700' },
});
