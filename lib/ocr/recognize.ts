/**
 * Web OCR, entirely in the browser (no OCR API, no key, no cost):
 * - Images: Tesseract.js (WebAssembly) in a Web Worker.
 * - PDFs: PDF.js extracts the embedded text layer; pages without usable text (scans) are rendered to a
 *   canvas and recognised with Tesseract.js.
 *
 * The engine, worker and English language files are self-hosted under /ocr (copied from node_modules by
 * `npm run ocr:web-assets`), so no third-party CDN is contacted and the document never leaves the browser.
 * The Android/iOS implementation is recognize.native.ts.
 */
import { MAX_OCR_BYTES, matchesOcrSignature } from './validation';
import { OcrUserError, type OcrPlatformSupport, type RecognizeInput } from './engine-types';

export { OcrUserError } from './engine-types';
export const OCR_ENGINE_DESCRIPTION = 'Tesseract.js and PDF.js in this browser';

const ASSET_ROOT = '/ocr';
const MAX_PDF_PAGES = 20;
const RENDER_SCALE = 2;
/** A page whose text layer has fewer letters/digits than this is treated as a scan and OCR'd. */
const MIN_TEXT_LAYER_CHARACTERS = 25;

type TesseractWorker = { recognize: (image: Blob | HTMLCanvasElement) => Promise<{ data: { text: string } }>; terminate: () => Promise<unknown> };

export function ocrPlatformSupport(mimeType: string): OcrPlatformSupport {
  return ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(mimeType)
    ? { supported: true }
    : { supported: false, reason: 'OCR supports JPEG, PNG, WebP and PDF documents.' };
}

async function createTesseract(onProgress?: (message: string) => void): Promise<TesseractWorker> {
  onProgress?.('Loading the in-browser text recogniser…');
  const { createWorker, OEM } = await import('tesseract.js');
  try {
    return await createWorker('eng', OEM.LSTM_ONLY, {
      workerPath: `${ASSET_ROOT}/tesseract/worker.min.js`,
      corePath: `${ASSET_ROOT}/tesseract/core`,
      langPath: `${ASSET_ROOT}/tesseract/lang`,
      workerBlobURL: false,
    }) as unknown as TesseractWorker;
  } catch {
    throw new OcrUserError('The in-browser text recogniser could not be loaded. Reload the page and try again.');
  }
}

async function download(url: string, mimeType: string): Promise<Uint8Array> {
  let response: Response;
  try { response = await fetch(url, { cache: 'no-store', credentials: 'omit' }); } catch { throw new OcrUserError('The private file could not be downloaded. Check your connection and try again.'); }
  if (!response.ok) throw new OcrUserError('The private file could not be downloaded. Refresh the document and try again.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength <= 0 || bytes.byteLength > MAX_OCR_BYTES) throw new OcrUserError('OCR files must contain data and be no larger than 20 MiB.');
  if (!matchesOcrSignature(bytes, mimeType)) throw new OcrUserError('The file contents do not match its recorded file type.');
  return bytes;
}

async function recognizePdf(bytes: Uint8Array, onProgress?: (message: string) => void): Promise<string> {
  onProgress?.('Reading the PDF in this browser…');
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = `${ASSET_ROOT}/pdf.worker.min.js`;
  // XFA forms are not rendered; only the static page content matters for invoices.
  const loadingTask = pdfjs.getDocument({ data: bytes, enableXfa: false, disableAutoFetch: true, stopAtErrors: false, standardFontDataUrl: `${ASSET_ROOT}/standard_fonts/` });
  let tesseract: TesseractWorker | null = null;
  const pages: string[] = [];
  let totalPages = 0;
  try {
    // Inside try: a damaged or password-protected PDF still releases the PDF.js worker below.
    const pdf = await loadingTask.promise;
    totalPages = pdf.numPages;
    const pageCount = Math.min(totalPages, MAX_PDF_PAGES);
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const layerText = content.items.map(item => ('str' in item ? `${item.str}${item.hasEOL ? '\n' : ' '}` : '')).join('');
      if ((layerText.match(/[\p{L}\p{N}]/gu) ?? []).length >= MIN_TEXT_LAYER_CHARACTERS) {
        pages.push(layerText);
        continue;
      }
      onProgress?.(`Recognising scanned page ${pageNumber} of ${pageCount}…`);
      tesseract ??= await createTesseract(onProgress);
      const viewport = page.getViewport({ scale: RENDER_SCALE });
      const canvas = document.createElement('canvas');
      try {
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const context = canvas.getContext('2d');
        if (!context) throw new OcrUserError('This browser cannot render PDF pages for OCR.');
        await page.render({ canvas, canvasContext: context, viewport }).promise;
        pages.push((await tesseract.recognize(canvas)).data.text);
      } finally {
        // Release the rendered page image even when recognition fails.
        canvas.width = 0; canvas.height = 0;
        page.cleanup();
      }
    }
  } finally {
    await tesseract?.terminate().catch(() => undefined);
    await loadingTask.destroy().catch(() => undefined);
  }
  if (totalPages > MAX_PDF_PAGES) pages.push(`[Only the first ${MAX_PDF_PAGES} of ${totalPages} pages were read.]`);
  return pages.join('\n\n');
}

export async function recognizeDocumentText({ url, mimeType, onProgress }: RecognizeInput): Promise<string> {
  const support = ocrPlatformSupport(mimeType);
  if (!support.supported) throw new OcrUserError(support.reason);
  onProgress?.('Downloading your private file to this browser…');
  const bytes = await download(url, mimeType);
  if (mimeType === 'application/pdf') {
    try { return await recognizePdf(bytes, onProgress); } catch (cause) {
      if (cause instanceof OcrUserError) throw cause;
      throw new OcrUserError('This PDF could not be read. It may be damaged or password protected.');
    }
  }
  const tesseract = await createTesseract(onProgress);
  try {
    onProgress?.('Recognising text in this browser…');
    return (await tesseract.recognize(new Blob([bytes as BlobPart], { type: mimeType }))).data.text;
  } catch {
    throw new OcrUserError('The image could not be read. Try a clearer image.');
  } finally {
    await tesseract.terminate().catch(() => undefined);
  }
}
