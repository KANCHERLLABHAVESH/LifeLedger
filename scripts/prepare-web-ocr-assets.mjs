// Copies the browser OCR engine files from node_modules into public/ocr so the web app self-hosts them:
// no third-party CDN is contacted at runtime and documents never leave the browser.
// Run automatically by `npm run web` and `npm run export:web`; safe to run repeatedly.
import { copyFileSync, mkdirSync, existsSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'package.json'));
const packageDir = name => dirname(require.resolve(`${name}/package.json`));
const target = join(root, 'public', 'ocr');

const tesseract = packageDir('tesseract.js');
const tesseractCore = dirname(createRequire(join(tesseract, 'package.json')).resolve('tesseract.js-core/package.json'));
const english = packageDir('@tesseract.js-data/eng');
const pdfjs = packageDir('pdfjs-dist');

const files = [
  [join(tesseract, 'dist', 'worker.min.js'), join(target, 'tesseract', 'worker.min.js')],
  // LSTM-only builds: the app always uses OEM.LSTM_ONLY. Tesseract.js picks one by browser WASM features.
  ...['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js']
    .map(file => [join(tesseractCore, file), join(target, 'tesseract', 'core', file)]),
  [join(english, '4.0.0_best_int', 'eng.traineddata.gz'), join(target, 'tesseract', 'lang', 'eng.traineddata.gz')],
  // Served as .js so every static host sends a JavaScript MIME type for the module worker.
  [join(pdfjs, 'legacy', 'build', 'pdf.worker.min.mjs'), join(target, 'pdf.worker.min.js')],
  // Standard PDF fonts (with their licences) for rendering scanned pages that use non-embedded fonts.
  ...readdirSync(join(pdfjs, 'standard_fonts')).map(file => [join(pdfjs, 'standard_fonts', file), join(target, 'standard_fonts', file)]),
  [join(tesseract, 'LICENSE.md'), join(target, 'licenses', 'tesseract.js-LICENSE.md')],
  [join(tesseractCore, 'LICENSE'), join(target, 'licenses', 'tesseract.js-core-LICENSE')],
  [join(pdfjs, 'LICENSE'), join(target, 'licenses', 'pdfjs-dist-LICENSE')],
];

let copied = 0;
for (const [from, to] of files) {
  if (!existsSync(from)) throw new Error(`Missing OCR asset ${from}. Run npm install first.`);
  mkdirSync(dirname(to), { recursive: true });
  if (existsSync(to) && statSync(to).size === statSync(from).size && statSync(to).mtimeMs >= statSync(from).mtimeMs) continue;
  copyFileSync(from, to);
  copied += 1;
}
console.log(`Web OCR assets ready in public/ocr (${copied} updated, ${files.length - copied} unchanged).`);
