/**
 * Deterministic invoice/receipt parser for OCR text. No network, no model, no randomness:
 * the same text always produces the same draft.
 *
 * Rules:
 * - A value is returned only when a validated pattern finds it in the text. Every value carries the exact
 *   source line as evidence so the review screen (and the server's evidence check) can trace it.
 * - Missing or ambiguous values stay null. Conflicting candidates for a field (two different totals under the
 *   same label strength, two different invoice numbers, a day/month order that cannot be decided) are dropped.
 * - Confidence is a fixed indicator of how the value was found (labelled vs inferred), not a probability.
 *   Values below 0.65 are flagged for review by `isLowConfidence`.
 * - A warranty is reported only when the text explicitly prints one; it is never inferred.
 *
 * This file must stay dependency-free: the `extract-invoice-data` Edge Function imports it from Deno.
 * Its output matches `InvoiceExtraction` in lib/ai-extraction/schema.ts (checked by tests).
 */

export type ParsedField<T> = { value: T | null; confidence: number | null; evidence: string | null };

export type ParsedProduct = {
  product_name: ParsedField<string>; brand: ParsedField<string>; model_number: ParsedField<string>;
  serial_number: ParsedField<string>; sku: ParsedField<string>; quantity: ParsedField<number>;
  unit_price: ParsedField<number>; product_total: ParsedField<number>;
  warranty_explicit: ParsedField<boolean>; warranty_provider: ParsedField<string>;
  warranty_duration: ParsedField<number>; warranty_duration_unit: ParsedField<'months' | 'years'>;
  warranty_start_date: ParsedField<string>; warranty_expiry_date: ParsedField<string>; warranty_terms: ParsedField<string>;
};

export type ParsedInvoice = {
  merchant_name: ParsedField<string>; merchant_address: ParsedField<string>; invoice_number: ParsedField<string>;
  invoice_date: ParsedField<string>; purchase_date: ParsedField<string>; currency: ParsedField<string>;
  subtotal: ParsedField<number>; tax_amount: ParsedField<number>; discount: ParsedField<number>;
  total_amount: ParsedField<number>; products: ParsedProduct[];
};

/** Fixed confidence indicators. Anything below 0.65 is shown as "needs review". */
export const CONFIDENCE = {
  labelled: 0.9,
  labelledWeak: 0.8,
  validatedRow: 0.75,
  inferred: 0.6,
  guessed: 0.45,
} as const;

export const MAX_PARSE_TEXT_LENGTH = 200_000;
const MAX_LINE_LENGTH = 400;
const MAX_EVIDENCE_LENGTH = 300;
const MAX_PRODUCTS = 50;
const MAX_AMOUNT = 1_000_000_000;

const blank = <T>(): ParsedField<T> => ({ value: null, confidence: null, evidence: null });
const found = <T>(value: T, confidence: number, evidence: string): ParsedField<T> => ({
  value, confidence, evidence: evidence.trim().slice(0, MAX_EVIDENCE_LENGTH),
});

/* ------------------------------------------------------------------ lines */

export function splitLines(text: string): string[] {
  return text
    .slice(0, MAX_PARSE_TEXT_LENGTH)
    .replace(/\r\n?/g, '\n')
    // Control characters other than tab/newline never carry invoice data.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ')
    .split('\n')
    .map(line => line.replace(/[\t  -​　]+/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, MAX_LINE_LENGTH))
    .filter(line => line.length > 0);
}

/* ---------------------------------------------------------------- amounts */

const CURRENCY_PREFIX = String.raw`(?:₹|\brs\.?|\binr|\busd|\bus\$|\$|€|\beur|£|\bgbp|\baed|\bsgd|\baud|\bcad)`;
const CURRENCY_PREFIX_START = new RegExp(`^${CURRENCY_PREFIX}`, 'i');
const AMOUNT_BODY = String.raw`\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?`;
const AMOUNT_TOKEN = new RegExp(String.raw`(?:${CURRENCY_PREFIX}\s?)?(?<![\d.,])(${AMOUNT_BODY})(?![\d]|[.,]\d)(?:\s?\/-)?`, 'gi');

/** Accepts international (1,234,567.89) and Indian lakh/crore (12,34,567.89) grouping only. */
export function hasValidGrouping(integerPart: string): boolean {
  if (!integerPart.includes(',')) return /^\d+$/.test(integerPart);
  const groups = integerPart.split(',');
  const [first, ...rest] = groups;
  if (!/^\d{1,3}$/.test(first) || rest.some(group => !/^\d+$/.test(group))) return false;
  if (rest.every(group => group.length === 3)) return true; // 1,234,567
  // Indian: the last group has 3 digits, every earlier group 2, and the leading group 1–2.
  const last = rest[rest.length - 1];
  const middle = rest.slice(0, -1);
  return last.length === 3 && middle.every(group => group.length === 2) && first.length <= 2;
}

/** Parses one amount string such as "₹1,23,456.78", "Rs. 1,499/-" or "2999.00". Returns null when invalid. */
export function parseAmount(raw: string): number | null {
  const cleaned = raw.trim().replace(new RegExp(`^${CURRENCY_PREFIX}\\s?`, 'i'), '').replace(/\s?\/-$/, '').trim();
  const match = cleaned.match(/^(\d[\d,]*)(?:\.(\d{1,2}))?$/);
  if (!match || !hasValidGrouping(match[1])) return null;
  const value = Number(`${match[1].replace(/,/g, '')}.${match[2] ?? '0'}`);
  if (!Number.isFinite(value) || value < 0 || value > MAX_AMOUNT) return null;
  return Math.round(value * 100) / 100;
}

/** All amounts on a line, in order. Numbers that look like years, phone numbers or IDs are skipped. */
export function amountsInLine(line: string): number[] {
  const values: number[] = [];
  for (const match of line.matchAll(AMOUNT_TOKEN)) {
    const body = match[1];
    const token = match[0].trim();
    const hasCurrency = CURRENCY_PREFIX_START.test(token) || /\/-$/.test(token);
    const hasDecimals = body.includes('.');
    const hasGrouping = body.includes(',');
    // A bare integer (no currency, no decimals, no grouping) is too ambiguous to be money: it may be a
    // quantity, a year, a pin code or part of an ID.
    if (!hasCurrency && !hasDecimals && !hasGrouping) continue;
    const value = parseAmount(match[0]);
    if (value !== null) values.push(value);
  }
  return values;
}

/* -------------------------------------------------------------- currency */

const CURRENCY_PATTERNS: readonly [string, RegExp, number][] = [
  ['INR', /₹|\binr\b|\brupees?\b/i, CONFIDENCE.labelled],
  ['INR', /\brs\.?\s?\d/i, CONFIDENCE.labelledWeak],
  ['USD', /\busd\b|\bus\$/i, CONFIDENCE.labelled],
  ['EUR', /€|\beur\b/i, CONFIDENCE.labelled],
  ['GBP', /£|\bgbp\b/i, CONFIDENCE.labelled],
  ['AED', /\baed\b/i, CONFIDENCE.labelled],
  ['SGD', /\bsgd\b/i, CONFIDENCE.labelled],
  ['AUD', /\baud\b/i, CONFIDENCE.labelled],
  ['CAD', /\bcad\b/i, CONFIDENCE.labelled],
];
const GSTIN = /\bgstin\b|\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/;

export function detectCurrency(lines: string[]): ParsedField<string> {
  const hits = new Map<string, { confidence: number; evidence: string }>();
  for (const line of lines) {
    for (const [code, pattern, confidence] of CURRENCY_PATTERNS) {
      if (pattern.test(line) && (!hits.has(code) || hits.get(code)!.confidence < confidence)) hits.set(code, { confidence, evidence: line });
    }
  }
  if (hits.size === 1) {
    const [[code, hit]] = [...hits];
    return found(code, hit.confidence, hit.evidence);
  }
  if (hits.size > 1) return blank(); // Several currencies printed: ambiguous.
  // An Indian GST registration with no printed currency suggests INR, but it is only a hint: flagged for review.
  const gst = lines.find(line => GSTIN.test(line));
  return gst ? found('INR', CONFIDENCE.guessed, gst) : blank();
}

/* ------------------------------------------------------------------ dates */

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11,
  dec: 12, december: 12,
};
const MONTH_NAME = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

export type DateOrder = 'day-first' | 'month-first' | null;
export type ParsedDate = { iso: string; text: string; orderAssumed: boolean };

function isoDate(year: number, month: number, day: number): string | null {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}
const fullYear = (raw: string): number => (raw.length === 2 ? 2000 + Number(raw) : Number(raw));

const DATE_PATTERNS: readonly RegExp[] = [
  /\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/g, // ISO-like
  /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})\b/g, // numeric d/m/y or m/d/y
  new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)?[\s\-/.]*${MONTH_NAME}\.?[\s\-/.,]*(\d{4}|\d{2})\b`, 'gi'), // 12 Jan 2026
  new RegExp(String.raw`\b${MONTH_NAME}\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b`, 'gi'), // Jan 12, 2026
];

/**
 * Finds calendar dates in a line. Numeric dates whose day/month order cannot be decided are returned only
 * when `order` supplies the document's convention; the result is then marked `orderAssumed`.
 */
export function datesInLine(line: string, order: DateOrder): ParsedDate[] {
  const results: ParsedDate[] = [];
  const taken: [number, number][] = [];
  const push = (match: RegExpMatchArray, iso: string | null, orderAssumed = false) => {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (!iso || taken.some(([a, b]) => start < b && end > a)) return;
    taken.push([start, end]);
    results.push({ iso, text: match[0], orderAssumed });
  };
  for (const match of line.matchAll(DATE_PATTERNS[0])) push(match, isoDate(Number(match[1]), Number(match[2]), Number(match[3])));
  for (const match of line.matchAll(DATE_PATTERNS[1])) {
    const a = Number(match[1]);
    const b = Number(match[2]);
    const year = fullYear(match[3]);
    if (a > 12 && b <= 12) push(match, isoDate(year, b, a));
    else if (b > 12 && a <= 12) push(match, isoDate(year, a, b));
    else if (a === b) push(match, isoDate(year, a, b));
    else if (order === 'day-first') push(match, isoDate(year, b, a), true);
    else if (order === 'month-first') push(match, isoDate(year, a, b), true);
    // Otherwise ambiguous (e.g. 03/04/2026 with no convention): skipped, never guessed.
  }
  for (const match of line.matchAll(DATE_PATTERNS[2])) push(match, isoDate(fullYear(match[3]), MONTHS[match[2].toLowerCase()], Number(match[1])));
  for (const match of line.matchAll(DATE_PATTERNS[3])) push(match, isoDate(Number(match[3]), MONTHS[match[1].toLowerCase()], Number(match[2])));
  return results;
}

/** Decides the numeric date convention from printed signals; null when there is none. */
export function detectDateOrder(lines: string[], currency: string | null): DateOrder {
  if (lines.some(line => /\bdd[-/.]mm[-/.]yy(?:yy)?\b/i.test(line))) return 'day-first';
  if (lines.some(line => /\bmm[-/.]dd[-/.]yy(?:yy)?\b/i.test(line))) return 'month-first';
  if (currency === 'INR' || currency === 'GBP' || currency === 'EUR' || currency === 'AED' || currency === 'SGD' || currency === 'AUD') return 'day-first';
  if (lines.some(line => GSTIN.test(line))) return 'day-first';
  if (currency === 'USD') return 'month-first';
  return null;
}

/* ---------------------------------------------------------------- labels */

type Candidate<T> = { value: T; tier: number; confidence: number; evidence: string };

/** Picks the strongest tier; if that tier disagrees with itself the field is ambiguous and stays empty. */
function decide<T>(candidates: Candidate<T>[], key: (value: T) => string = value => String(value)): ParsedField<T> {
  if (candidates.length === 0) return blank();
  const best = Math.min(...candidates.map(candidate => candidate.tier));
  const top = candidates.filter(candidate => candidate.tier === best);
  const distinct = new Set(top.map(candidate => key(candidate.value)));
  if (distinct.size !== 1) return blank();
  const confidence = Math.min(...top.map(candidate => candidate.confidence));
  return found(top[0].value, confidence, top[0].evidence);
}

/** Text after the first match of `label` on the line, or the next line when the label ends the line. */
function valueAfter(lines: string[], index: number, label: RegExp): { text: string; evidence: string } | null {
  const line = lines[index];
  const match = line.match(label);
  if (!match || match.index === undefined) return null;
  const rest = line.slice(match.index + match[0].length).replace(/^[\s:#.\-–—=]+/, '').trim();
  if (rest) return { text: rest, evidence: line };
  const next = lines[index + 1];
  return next ? { text: next, evidence: `${line} ${next}` } : null;
}

/* ----------------------------------------------------------------- totals */

const TOTAL_EXCLUDE = /\b(?:sub[\s-]?total|total\s*(?:tax|gst|cgst|sgst|igst|qty|quantity|items?|discount|savings?|weight|pcs|units?)|tax\s*total|taxable|round(?:ing)?\s*off|in\s*words|you\s*saved?|savings)\b/i;
const TOTAL_LABELS: readonly [RegExp, number, number][] = [
  [/\b(?:grand\s*total|total\s*amount\s*payable|net\s*amount\s*payable|amount\s*payable|net\s*payable|total\s*payable|invoice\s*(?:total|value|amount)|bill\s*(?:total|amount)|total\s*invoice\s*(?:value|amount))\b/i, 0, CONFIDENCE.labelled],
  [/\b(?:net\s*amount|total\s*amount|amount\s*due|total\s*due|net\s*total)\b/i, 1, CONFIDENCE.labelled],
  [/^(?:total)\b/i, 2, CONFIDENCE.labelledWeak],
];

function labelledAmount(lines: string[], labels: readonly [RegExp, number, number][], exclude: RegExp | null): ParsedField<number> {
  const candidates: Candidate<number>[] = [];
  lines.forEach((line, index) => {
    if (exclude && exclude.test(line)) return;
    for (const [label, tier, confidence] of labels) {
      const match = line.match(label);
      if (!match || match.index === undefined) continue;
      const after = line.slice(match.index + match[0].length);
      let amounts = amountsInLine(after);
      let evidence = line;
      if (amounts.length === 0 && /^[\s:₹$€£.\-=]*$/i.test(after.replace(/\b(?:rs|inr)\b\.?/gi, ''))) {
        const next = lines[index + 1];
        if (next && !TOTAL_EXCLUDE.test(next)) { amounts = amountsInLine(next); evidence = `${line} ${next}`; }
      }
      // The payable figure is the right-most amount on a totals line ("Total 2 items 1,998.00").
      if (amounts.length) candidates.push({ value: amounts[amounts.length - 1], tier, confidence, evidence });
      break;
    }
  });
  return decide(candidates);
}

export function findTotal(lines: string[]): ParsedField<number> {
  return labelledAmount(lines, TOTAL_LABELS, TOTAL_EXCLUDE);
}

/* -------------------------------------------------------------- headline */

const INVOICE_NUMBER_LABEL = /\b(?:(?:tax\s+)?invoice|inv|bill|receipt|cash\s*memo)\s*(?:no\b\.?|number\b|num\b\.?|#)/i;
const INVOICE_NUMBER_VALUE = /^([A-Z0-9][A-Z0-9/\-_.]{0,39})/i;

export function findInvoiceNumber(lines: string[], order: DateOrder): ParsedField<string> {
  const candidates: Candidate<string>[] = [];
  lines.forEach((_, index) => {
    const after = valueAfter(lines, index, INVOICE_NUMBER_LABEL);
    if (!after) return;
    const token = after.text.match(INVOICE_NUMBER_VALUE)?.[1]?.replace(/[.\-/]+$/, '');
    if (!token || !/\d/.test(token) || datesInLine(token, order ?? 'day-first').length) return;
    candidates.push({ value: token, tier: 0, confidence: CONFIDENCE.labelled, evidence: after.evidence });
  });
  return decide(candidates, value => value.toUpperCase());
}

const DATE_EXCLUDE = /\b(?:due|expir\w*|warranty|guarantee|valid\w*|till|until|upto|delivery|dispatch\w*|ship\w*|manufactur\w*|mfg|mfd|printed|print|dob|birth|period)\b/i;
const DATE_LABELS: readonly [RegExp, number, 'purchase' | 'invoice' | 'other'][] = [
  [/\b(?:purchase\s*date|date\s*of\s*purchase|sale\s*date|date\s*of\s*sale)\b/i, 0, 'purchase'],
  [/\b(?:(?:tax\s+)?invoice\s*date|inv\.?\s*date|bill\s*date|date\s*of\s*invoice|receipt\s*date|invoice\s*dt\.?)\b/i, 1, 'invoice'],
  [/\b(?:order\s*date|transaction\s*date|txn\s*date)\b/i, 2, 'other'],
  [/\b(?:dated|date)\b/i, 3, 'other'],
];

export function findDates(lines: string[], order: DateOrder): { invoice: ParsedField<string>; purchase: ParsedField<string> } {
  const purchase: Candidate<string>[] = [];
  const invoice: Candidate<string>[] = [];
  lines.forEach((line, index) => {
    for (const [label, tier, kind] of DATE_LABELS) {
      const match = line.match(label);
      if (!match || match.index === undefined) continue;
      // Ignore "Due date", "Warranty valid till date" etc. A specific label wins over the exclusion words.
      if (kind === 'other' && DATE_EXCLUDE.test(line.replace(label, ''))) break;
      let dates = datesInLine(line.slice(match.index + match[0].length), order);
      let evidence = line;
      if (!dates.length && lines[index + 1]) { dates = datesInLine(lines[index + 1], order); evidence = `${line} ${lines[index + 1]}`; }
      if (!dates.length) break;
      const date = dates[0];
      const confidence = date.orderAssumed ? CONFIDENCE.inferred : tier <= 1 ? CONFIDENCE.labelled : CONFIDENCE.labelledWeak;
      const candidate = { value: date.iso, tier, confidence, evidence };
      purchase.push(candidate);
      if (kind === 'invoice') invoice.push({ ...candidate, tier: 0 });
      break;
    }
  });
  if (purchase.length === 0) {
    // No labelled date: accept a date only if it is the single distinct date in the document.
    const all = lines.filter(line => !DATE_EXCLUDE.test(line)).flatMap(line => datesInLine(line, order).map(date => ({ date, line })));
    const distinct = new Set(all.map(entry => entry.date.iso));
    if (distinct.size === 1) purchase.push({ value: all[0].date.iso, tier: 9, confidence: CONFIDENCE.inferred, evidence: all[0].line });
  }
  return { invoice: decide(invoice), purchase: decide(purchase) };
}

const MERCHANT_LABEL = /^(?:sold\s*by|seller(?:\s*name)?|vendor(?:\s*name)?|merchant(?:\s*name)?|store(?:\s*name)?|shop(?:\s*name)?|billed\s*by|supplier(?:\s*name)?|retailer|dealer(?:\s*name)?)\b\s*[:\-–]?/i;
const HEADER_NOISE = /\b(?:tax\s*invoice|invoice|receipt|bill\s*of\s*supply|cash\s*memo|estimate|original|duplicate|triplicate|copy|page\s*\d|gstin|gst\s*no|pan|cin|phone|ph\.?|mob(?:ile)?|tel|email|e-mail|www\.|https?:|date|customer|bill\s*to|ship\s*to|buyer)\b|@/i;

export function findMerchant(lines: string[]): ParsedField<string> {
  const candidates: Candidate<string>[] = [];
  lines.forEach((_, index) => {
    const after = valueAfter(lines, index, MERCHANT_LABEL);
    if (!after) return;
    const name = after.text.split(/\s*[|,;]\s*/)[0].replace(/[:.]+$/, '').trim();
    if (/[A-Za-z]{2}/.test(name) && name.length <= 120 && !HEADER_NOISE.test(name)) {
      candidates.push({ value: name, tier: 0, confidence: CONFIDENCE.labelledWeak, evidence: after.evidence });
    }
  });
  const labelled = decide(candidates, value => value.toLowerCase());
  if (labelled.value !== null || candidates.length) return labelled;
  // Fallback: the first heading-like line near the top. Flagged for review because it is positional.
  for (const line of lines.slice(0, 6)) {
    const letters = (line.match(/\p{L}/gu) ?? []).length;
    if (letters >= 3 && letters / line.length >= 0.6 && line.length <= 80 && !HEADER_NOISE.test(line) && amountsInLine(line).length === 0) {
      return found(line.replace(/[,;:.]+$/, ''), CONFIDENCE.guessed, line);
    }
  }
  return blank();
}

/* --------------------------------------------------------------- products */

const PRODUCT_LABEL = /^(?:\d{1,3}[.)]\s*)?(?:product(?:\s*name)?|item(?:\s*(?:name|description))?|description(?:\s*of\s*goods)?|model\s*name|device(?:\s*name)?|article)\s*[:\-–]\s*(.{2,200})$/i;
const BRAND_LABEL = /\b(?:brand|make|manufacturer)\s*[:\-–]\s*([A-Za-z0-9][\w&.' -]{0,60})/i;
const MODEL_LABEL = /\bmodel\s*(?:no\.?|number|#)?\s*[:\-–]\s*([A-Z0-9][A-Z0-9\-/.]{1,40})/i;
const SERIAL_LABEL = /\b(?:serial\s*(?:no\.?|number|#)?|s\/n|imei\s*(?:no\.?|number|1|#)?)\s*[:\-–]?\s*([A-Z0-9][A-Z0-9\-]{3,40})\b/i;
const SKU_LABEL = /\b(?:sku|item\s*code|product\s*code|article\s*(?:no\.?|code))\s*[:\-–]?\s*([A-Z0-9][A-Z0-9\-_/.]{1,40})\b/i;
const QTY_LABEL = /\b(?:qty|quantity)\s*[:\-–]?\s*(\d{1,4})\b/i;

const WORD_NUMBERS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, eighteen: 18, twenty: 20, 'twenty-four': 24, thirty: 30, 'thirty-six': 36, sixty: 60 };
const DURATION = String.raw`\b(\d{1,4}|one|two|three|four|five|six|seven|eight|nine|ten|twelve|eighteen|twenty(?:-four)?|thirty(?:-six)?|sixty)\s*[-\s]?\s*(years?|yrs?|months?|mths?|mos?)\b`;
const WARRANTY_WORD = String.raw`(?:warranty|warrantee|guarantee)`;
const WARRANTY_DURATION_AFTER = new RegExp(String.raw`${DURATION}[^\n]{0,30}?\b${WARRANTY_WORD}\b`, 'i');
const WARRANTY_DURATION_BEFORE = new RegExp(String.raw`\b${WARRANTY_WORD}\b[^\n\d]{0,40}?${DURATION}`, 'i');
const WARRANTY_EXPIRY = new RegExp(String.raw`\b${WARRANTY_WORD}\b[^\n]{0,40}?\b(?:valid\s*(?:till|until|up\s*to|upto)|expir(?:y|es|ing)(?:\s*(?:date|on))?|ends?(?:\s*on)?|till|until|upto|up\s*to)\s*[:\-–]?\s*(.+)$`, 'i');
const WARRANTY_START = new RegExp(String.raw`\b${WARRANTY_WORD}\b[^\n]{0,20}?(?:start(?:s|ing)?|from|commenc\w*|effective)(?:\s*(?:date|on))?\s*[:\-–]?\s*(.+)$`, 'i');
const WARRANTY_PROVIDER = new RegExp(String.raw`\b${WARRANTY_WORD}\b\s*(?:is\s*)?(?:provided|offered|serviced|given)?\s*by\s*[:\-–]?\s*([A-Za-z][\w&.' -]{1,60})`, 'i');
const WARRANTY_ANY = new RegExp(String.raw`\b${WARRANTY_WORD}\b`, 'i');
const WARRANTY_NEGATIVE = new RegExp(String.raw`\b(?:no|without|nil|void|not\s*(?:covered|applicable|under))\b[^\n]{0,20}\b${WARRANTY_WORD}\b|\b${WARRANTY_WORD}\b\s*[:\-–]?\s*(?:n\/?a|nil|none|not\s*applicable|no)\b`, 'i');

type ProductDraft = { fields: ParsedProduct; source: 'label' | 'row' };

function blankProduct(): ParsedProduct {
  return {
    product_name: blank(), brand: blank(), model_number: blank(), serial_number: blank(), sku: blank(),
    quantity: blank(), unit_price: blank(), product_total: blank(), warranty_explicit: blank(), warranty_provider: blank(),
    warranty_duration: blank(), warranty_duration_unit: blank(), warranty_start_date: blank(), warranty_expiry_date: blank(),
    warranty_terms: blank(),
  };
}

type WarrantyFacts = Pick<ParsedProduct, 'warranty_explicit' | 'warranty_provider' | 'warranty_duration' | 'warranty_duration_unit' | 'warranty_start_date' | 'warranty_expiry_date'>;

/** Explicitly printed warranty facts on one line, or null when the line states no warranty. */
export function warrantyFromLine(line: string, order: DateOrder): Partial<WarrantyFacts> | null {
  // Each clause is judged separately so "1 year warranty. No warranty on physical damage." keeps the first clause.
  for (const clause of line.split(/;\s+|\.\s+(?=[A-Z])/)) {
    if (!WARRANTY_ANY.test(clause) || WARRANTY_NEGATIVE.test(clause)) continue;
    const facts = warrantyFromClause(clause, line, order);
    if (facts) return facts;
  }
  return null;
}

function warrantyFromClause(clause: string, line: string, order: DateOrder): Partial<WarrantyFacts> | null {
  const facts: Partial<WarrantyFacts> = {};
  const duration = clause.match(WARRANTY_DURATION_AFTER) ?? clause.match(WARRANTY_DURATION_BEFORE);
  if (duration) {
    const amount = /^\d+$/.test(duration[1]) ? Number(duration[1]) : WORD_NUMBERS[duration[1].toLowerCase()];
    const unit = /^y/i.test(duration[2]) ? 'years' : 'months';
    const max = unit === 'years' ? 100 : 1200;
    if (Number.isInteger(amount) && amount > 0 && amount <= max) {
      facts.warranty_duration = found(amount, CONFIDENCE.labelled, line);
      facts.warranty_duration_unit = found(unit, CONFIDENCE.labelled, line);
    }
  }
  const expiry = clause.match(WARRANTY_EXPIRY);
  const expiryDate = expiry ? datesInLine(expiry[1], order)[0] : undefined;
  if (expiryDate) facts.warranty_expiry_date = found(expiryDate.iso, expiryDate.orderAssumed ? CONFIDENCE.inferred : CONFIDENCE.labelled, line);
  const start = clause.match(WARRANTY_START);
  const startDate = start ? datesInLine(start[1], order)[0] : undefined;
  if (startDate && startDate.iso !== expiryDate?.iso) facts.warranty_start_date = found(startDate.iso, startDate.orderAssumed ? CONFIDENCE.inferred : CONFIDENCE.labelled, line);
  const provider = clause.match(WARRANTY_PROVIDER)?.[1]?.replace(/[,;:.]+$/, '').trim();
  if (provider && /[A-Za-z]{2}/.test(provider)) facts.warranty_provider = found(provider, CONFIDENCE.labelledWeak, line);
  if (!facts.warranty_duration && !facts.warranty_expiry_date && !facts.warranty_start_date) return null;
  facts.warranty_explicit = found(true, CONFIDENCE.labelled, line);
  return facts;
}

/**
 * Table row validated by arithmetic: "<description> <qty> <rate> <amount>" where qty × rate = amount (±0.01).
 * The arithmetic check is what makes an unlabelled row trustworthy enough to suggest.
 */
const ROW_SKIP = /\b(?:total|sub[\s-]?total|tax|gst|cgst|sgst|igst|cess|discount|round\s*off|balance|paid|payable|savings?)\b/i;
export function productFromRow(line: string): ParsedProduct | null {
  if (ROW_SKIP.test(line)) return null;
  const match = line.match(/^(?:\d{1,3}[.)]?\s+)?(\p{L}[^\n]{1,120}?)\s+(\d{1,4})(?:\s*(?:nos?|pcs?|units?|ea)\.?)?\s+((?:₹|rs\.?)?\s?[\d,]+(?:\.\d{1,2})?)\s+((?:₹|rs\.?)?\s?[\d,]+(?:\.\d{1,2})?)$/iu);
  if (!match) return null;
  const name = match[1].replace(/\s+\d{4,8}$/, '').trim(); // drop a trailing HSN/SAC code
  const quantity = Number(match[2]);
  const rate = parseAmount(match[3]);
  const total = parseAmount(match[4]);
  if (!name || quantity <= 0 || rate === null || total === null || Math.abs(quantity * rate - total) > 0.01) return null;
  if ((name.match(/\p{L}/gu) ?? []).length < 3) return null;
  const product = blankProduct();
  product.product_name = found(name, CONFIDENCE.validatedRow, line);
  product.quantity = found(quantity, CONFIDENCE.validatedRow, line);
  product.unit_price = found(rate, CONFIDENCE.validatedRow, line);
  product.product_total = found(total, CONFIDENCE.validatedRow, line);
  return product;
}

const norm = (value: string | null): string => (value ?? '').toLocaleLowerCase('en-US').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function sameProduct(a: ParsedProduct, b: ParsedProduct): boolean {
  const serialA = norm(a.serial_number.value);
  const serialB = norm(b.serial_number.value);
  if (serialA && serialB) return serialA === serialB;
  if (!a.product_name.value || !b.product_name.value) return false;
  return norm(a.product_name.value) === norm(b.product_name.value)
    && norm(a.brand.value) === norm(b.brand.value)
    && norm(a.model_number.value) === norm(b.model_number.value);
}

/** Merges a duplicate into the first occurrence. Conflicting values keep the first one but are flagged. */
function mergeInto(target: ParsedProduct, duplicate: ParsedProduct): void {
  const record = target as Record<string, ParsedField<unknown>>;
  for (const [key, field] of Object.entries(duplicate) as [string, ParsedField<unknown>][]) {
    const current = record[key];
    if (field.value === null) continue;
    if (current.value === null) record[key] = field;
    else if (norm(String(current.value)) !== norm(String(field.value))) record[key] = { ...current, confidence: Math.min(current.confidence ?? CONFIDENCE.guessed, CONFIDENCE.guessed) };
  }
}

export function dedupeProducts(products: ParsedProduct[]): ParsedProduct[] {
  const unique: ParsedProduct[] = [];
  for (const product of products) {
    const existing = unique.find(candidate => sameProduct(candidate, product));
    if (existing) mergeInto(existing, product);
    else unique.push(product);
  }
  return unique;
}

function applyWarranty(product: ParsedProduct, facts: Partial<WarrantyFacts>): void {
  const record = product as Record<string, ParsedField<unknown>>;
  for (const [key, field] of Object.entries(facts) as [string, ParsedField<unknown>][]) {
    if (record[key].value === null) record[key] = field;
  }
}

export function findProducts(lines: string[], order: DateOrder): ParsedProduct[] {
  const drafts: ProductDraft[] = [];
  let current: ProductDraft | null = null;
  let currentStartedAt = -1;
  const globalWarranty: Partial<WarrantyFacts>[] = [];
  const ensure = (): ProductDraft => {
    if (!current) { current = { fields: blankProduct(), source: 'label' }; drafts.push(current); }
    return current;
  };
  const setIfEmpty = <T>(key: keyof ParsedProduct, value: T, confidence: number, line: string) => {
    const target = ensure().fields as Record<string, ParsedField<unknown>>;
    if (target[key].value === null) target[key] = found(value, confidence, line);
  };

  lines.forEach((line, index) => {
    const name = line.match(PRODUCT_LABEL)?.[1]?.trim();
    if (name && /\p{L}{2}/u.test(name) && !/^(?:qty|quantity|rate|amount|hsn)\b/i.test(name)) {
      const cleanName = name.split(/\s+(?:qty|quantity|rate|price|amount)\s*[:\-]/i)[0].replace(/[,;:.]+$/, '').trim();
      const draft: ProductDraft | null = current;
      if (!draft || draft.fields.product_name.value !== null) { current = { fields: blankProduct(), source: 'label' }; drafts.push(current); }
      currentStartedAt = index;
      setIfEmpty('product_name', cleanName, CONFIDENCE.labelled, line);
    } else {
      const row = productFromRow(line);
      if (row) { current = { fields: row, source: 'row' }; drafts.push(current); currentStartedAt = index; return; }
    }
    const brand = line.match(BRAND_LABEL)?.[1]?.replace(/[,;:.]+$/, '').trim();
    if (brand && /\p{L}{2}/u.test(brand)) setIfEmpty('brand', brand, CONFIDENCE.labelled, line);
    const model = line.match(MODEL_LABEL)?.[1]?.replace(/[.\-/]+$/, '');
    if (model && /\d/.test(model)) setIfEmpty('model_number', model, CONFIDENCE.labelled, line);
    const serial = line.match(SERIAL_LABEL)?.[1];
    if (serial && /\d/.test(serial)) setIfEmpty('serial_number', serial, CONFIDENCE.labelled, line);
    const sku = line.match(SKU_LABEL)?.[1]?.replace(/[.\-/]+$/, '');
    if (sku && /\d/.test(sku)) setIfEmpty('sku', sku, CONFIDENCE.labelled, line);
    const qty = line.match(QTY_LABEL)?.[1];
    if (qty && current && Number(qty) > 0) setIfEmpty('quantity', Number(qty), CONFIDENCE.labelled, line);

    const warranty = warrantyFromLine(line, order);
    if (warranty) {
      // A warranty belongs to a labelled product only when printed inside its block (a few lines after its
      // name). Footer warranties and warranties after table rows are document-wide: see below.
      const draft = current as ProductDraft | null;
      if (draft && draft.source === 'label' && index - currentStartedAt <= 6) applyWarranty(draft.fields, warranty);
      else globalWarranty.push(warranty);
    }
  });

  // Attribute-only drafts (e.g. a lone "Serial No") are kept so the user can name them in review.
  const products = dedupeProducts(drafts.map(draft => draft.fields)).slice(0, MAX_PRODUCTS);
  if (globalWarranty.length) {
    // A warranty printed before any product applies only when there is exactly one product to give it to.
    if (products.length === 0) { const product = blankProduct(); for (const facts of globalWarranty) applyWarranty(product, facts); products.push(product); }
    else if (products.length === 1) for (const facts of globalWarranty) applyWarranty(products[0], facts);
  }
  // A printed start after the printed expiry is contradictory: both dates are left for the user to enter.
  // (Without this the shared validator would reject the whole draft.)
  for (const product of products) {
    const start = product.warranty_start_date.value;
    const expiry = product.warranty_expiry_date.value;
    if (start && expiry && expiry < start) { product.warranty_start_date = blank(); product.warranty_expiry_date = blank(); }
  }
  return products;
}

/* ------------------------------------------------------------------- main */

/** Parses OCR text into a review draft. Never throws for any string input. */
export function parseInvoiceText(text: string): ParsedInvoice {
  const lines = splitLines(typeof text === 'string' ? text : '');
  const currency = detectCurrency(lines);
  const order = detectDateOrder(lines, currency.value);
  const dates = findDates(lines, order);
  const subtotal = labelledAmount(lines, [[/\b(?:sub[\s-]?total|taxable\s*(?:value|amount))\b/i, 0, CONFIDENCE.labelled]], null);
  const tax = labelledAmount(lines, [[/\b(?:total\s*tax|tax\s*amount|total\s*gst|gst\s*amount|vat\s*amount)\b/i, 0, CONFIDENCE.labelled]], null);
  const discount = labelledAmount(lines, [[/\b(?:discount|total\s*discount)\b/i, 0, CONFIDENCE.labelledWeak]], /\b(?:\d{1,2}\s*%\s*off|coupon\s*code)\b/i);
  return {
    merchant_name: findMerchant(lines),
    merchant_address: blank(),
    invoice_number: findInvoiceNumber(lines, order),
    invoice_date: dates.invoice,
    purchase_date: dates.purchase,
    currency,
    subtotal,
    tax_amount: tax,
    discount,
    total_amount: findTotal(lines),
    products: findProducts(lines, order),
  };
}
