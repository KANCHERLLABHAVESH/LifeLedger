/**
 * Android/iOS OCR with Google ML Kit on-device text recognition (no network call, no API key, no cost).
 * The private file is downloaded through a short-lived signed URL into the app cache, recognised on the
 * device and deleted immediately afterwards.
 *
 * ML Kit recognises images only. PDF text recognition runs in the web app (PDF.js + Tesseract.js).
 * The native module needs a development or production build; it is not available in Expo Go.
 */
import TextRecognition, { type TextBlock } from '@react-native-ml-kit/text-recognition';
import { File, Paths } from 'expo-file-system';

import { MAX_OCR_BYTES, matchesOcrSignature } from './validation';
import { rowsFromPositionedLines } from './layout';
import { OcrUserError, type OcrPlatformSupport, type RecognizeInput } from './engine-types';

export { OcrUserError } from './engine-types';
export const OCR_ENGINE_DESCRIPTION = 'Google ML Kit on this device';

const IMAGE_EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export function ocrPlatformSupport(mimeType: string): OcrPlatformSupport {
  if (IMAGE_EXTENSIONS[mimeType]) return { supported: true };
  if (mimeType === 'application/pdf') return { supported: false, reason: 'PDF text recognition is available in the LifeLedger web app. On this device, OCR supports JPEG, PNG and WebP images.' };
  return { supported: false, reason: 'OCR supports JPEG, PNG and WebP images on this device.' };
}

function textFromBlocks(blocks: readonly TextBlock[]): string {
  const lines = blocks.flatMap(block => block.lines.map(line => ({ text: line.text, frame: line.frame })));
  return rowsFromPositionedLines(lines);
}

export async function recognizeDocumentText({ url, mimeType, onProgress }: RecognizeInput): Promise<string> {
  const support = ocrPlatformSupport(mimeType);
  if (!support.supported) throw new OcrUserError(support.reason);

  const target = new File(Paths.cache, `lifeledger-ocr-${Date.now()}-${Math.random().toString(36).slice(2)}.${IMAGE_EXTENSIONS[mimeType]}`);
  try {
    onProgress?.('Downloading your private file to this device…');
    const file = await File.downloadFileAsync(url, target, { idempotent: true });
    if (file.size <= 0 || file.size > MAX_OCR_BYTES) throw new OcrUserError('OCR files must contain data and be no larger than 20 MiB.');
    // The iOS module decodes whatever bytes it is given without a nil check, so only a file whose
    // signature matches its recorded image type is handed to ML Kit.
    if (!matchesOcrSignature((await file.bytes()).subarray(0, 16), mimeType)) throw new OcrUserError('The file contents do not match its recorded file type.');
    onProgress?.('Recognising text on this device…');
    let result;
    try {
      result = await TextRecognition.recognize(file.uri);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '';
      if (/linked|Expo managed|rebuilt/i.test(message)) throw new OcrUserError('On-device text recognition needs the LifeLedger app build. It is not available in Expo Go.');
      throw new OcrUserError('The image could not be read on this device. Try a clearer photo.');
    }
    return result.blocks.length ? textFromBlocks(result.blocks) : result.text;
  } finally {
    // The downloaded copy must not outlive the recognition step.
    try { if (target.exists) target.delete(); } catch { /* the OS clears the cache directory eventually */ }
  }
}
