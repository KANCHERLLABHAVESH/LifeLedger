export type EvidenceValue<T> = { value: T | null; confidence: number | null; evidence: string | null };
export type ProductExtraction = {
  product_name: EvidenceValue<string>; brand: EvidenceValue<string>; model_number: EvidenceValue<string>;
  serial_number: EvidenceValue<string>; sku: EvidenceValue<string>; quantity: EvidenceValue<number>;
  unit_price: EvidenceValue<number>; product_total: EvidenceValue<number>;
  warranty_explicit: EvidenceValue<boolean>; warranty_provider: EvidenceValue<string>;
  warranty_duration: EvidenceValue<number>; warranty_duration_unit: EvidenceValue<'months' | 'years'>;
  warranty_start_date: EvidenceValue<string>; warranty_expiry_date: EvidenceValue<string>; warranty_terms: EvidenceValue<string>;
};
export type InvoiceExtraction = {
  merchant_name: EvidenceValue<string>; merchant_address: EvidenceValue<string>; invoice_number: EvidenceValue<string>;
  invoice_date: EvidenceValue<string>; purchase_date: EvidenceValue<string>; currency: EvidenceValue<string>;
  subtotal: EvidenceValue<number>; tax_amount: EvidenceValue<number>; discount: EvidenceValue<number>;
  total_amount: EvidenceValue<number>; products: ProductExtraction[];
};

const object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
function field<T>(raw: unknown, kind: 'string' | 'number' | 'boolean' | 'date' | 'currency' | 'unit'): EvidenceValue<T> {
  if (!object(raw) || !('value' in raw) || !('confidence' in raw) || !('evidence' in raw)) throw new Error('Malformed extraction field.');
  const value = raw.value;
  if (value !== null) {
    if (kind === 'string' && (typeof value !== 'string' || value.length > 2000)) throw new Error('Invalid extracted text.');
    if (kind === 'number' && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1_000_000_000)) throw new Error('Invalid extracted amount.');
    if (kind === 'boolean' && typeof value !== 'boolean') throw new Error('Invalid warranty assertion.');
    if (kind === 'date' && (typeof value !== 'string' || !isDate(value))) throw new Error('Dates must be valid ISO calendar dates.');
    if (kind === 'currency' && (typeof value !== 'string' || !/^[A-Z]{3}$/.test(value))) throw new Error('Currency must be a three-letter ISO code.');
    if (kind === 'unit' && value !== 'months' && value !== 'years') throw new Error('Warranty unit must be months or years.');
  }
  const confidence = raw.confidence;
  const evidence = raw.evidence;
  if (confidence !== null && (typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1)) throw new Error('Confidence must be between 0 and 1.');
  if (evidence !== null && (typeof evidence !== 'string' || evidence.length > 500)) throw new Error('Evidence text is too long.');
  if (value === null && (confidence !== null || evidence !== null)) throw new Error('A missing value cannot include confidence or evidence.');
  return { value: value as T | null, confidence: confidence as number | null, evidence: evidence as string | null };
}

const textKeys = ['merchant_name', 'merchant_address', 'invoice_number'] as const;
const dateKeys = ['invoice_date', 'purchase_date'] as const;
const amountKeys = ['subtotal', 'tax_amount', 'discount', 'total_amount'] as const;
const productTextKeys = ['product_name', 'brand', 'model_number', 'serial_number', 'sku', 'warranty_provider', 'warranty_terms'] as const;
const productDateKeys = ['warranty_start_date', 'warranty_expiry_date'] as const;

export function validateInvoiceExtraction(raw: unknown): InvoiceExtraction {
  if (!object(raw) || !Array.isArray(raw.products) || raw.products.length > 50) throw new Error('Invalid invoice extraction payload.');
  const result = {} as InvoiceExtraction;
  for (const key of textKeys) result[key] = field(raw[key], 'string');
  for (const key of dateKeys) result[key] = field(raw[key], 'date');
  result.currency = field(raw.currency, 'currency');
  for (const key of amountKeys) result[key] = field(raw[key], 'number');
  for (const key of amountKeys) {
    const amount = result[key].value;
    if (amount !== null && Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-7) throw new Error('Invoice amounts may have at most two decimal places.');
  }
  result.products = raw.products.map((rawProduct) => {
    if (!object(rawProduct)) throw new Error('Invalid product extraction.');
    const product = {} as ProductExtraction;
    for (const key of productTextKeys) product[key] = field(rawProduct[key], 'string');
    for (const key of productDateKeys) product[key] = field(rawProduct[key], 'date');
    product.quantity = field(rawProduct.quantity, 'number');
    product.unit_price = field(rawProduct.unit_price, 'number');
    product.product_total = field(rawProduct.product_total, 'number');
    product.warranty_explicit = field(rawProduct.warranty_explicit, 'boolean');
    product.warranty_duration = field(rawProduct.warranty_duration, 'number');
    product.warranty_duration_unit = field(rawProduct.warranty_duration_unit, 'unit');
    for (const amount of [product.unit_price.value, product.product_total.value]) {
      if (amount !== null && Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-7) throw new Error('Product amounts may have at most two decimal places.');
    }
    if (product.quantity.value !== null && product.quantity.value <= 0) throw new Error('Product quantity must be greater than zero.');
    if (product.warranty_duration.value !== null) {
      const duration = product.warranty_duration.value;
      const maxDuration = product.warranty_duration_unit.value === 'years' ? 100 : 1200;
      if (!Number.isInteger(duration) || duration <= 0 || duration > maxDuration) throw new Error('Warranty duration must be a positive whole number of no more than 100 years.');
    }
    if (product.warranty_start_date.value && product.warranty_expiry_date.value && product.warranty_expiry_date.value < product.warranty_start_date.value) throw new Error('Warranty expiry cannot precede its start date.');
    if (product.warranty_explicit.value === true && product.warranty_explicit.confidence !== null && !product.warranty_explicit.evidence) throw new Error('An extracted warranty assertion must include source evidence.');
    if (product.warranty_explicit.value !== true) {
      for (const key of ['warranty_provider', 'warranty_duration', 'warranty_duration_unit', 'warranty_start_date', 'warranty_expiry_date', 'warranty_terms'] as const) {
        if (product[key].value !== null) throw new Error('Warranty details require an explicitly printed warranty.');
      }
    }
    return product;
  });
  return result;
}

export function isLowConfidence(fieldValue: EvidenceValue<unknown>, threshold = 0.65): boolean {
  return fieldValue.value !== null && (fieldValue.confidence === null || fieldValue.confidence < threshold);
}


/** Lowercase, collapse whitespace and drop punctuation so OCR spacing/punctuation noise does not defeat matching. */
export function normalizeForEvidence(text: string): string {
  return text.toLocaleLowerCase('en-US').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

const UNVERIFIED_CONFIDENCE = 0.3;
const WARRANTY_KEYS = ['warranty_provider', 'warranty_duration', 'warranty_duration_unit', 'warranty_start_date', 'warranty_expiry_date', 'warranty_terms'] as const;

/**
 * Server-side check that model-quoted evidence really occurs in the OCR text.
 * - Any field whose evidence is not found keeps its value but is capped to low confidence, so the review screen flags it.
 * - A warranty assertion whose evidence is not found is dropped together with its details: a warranty must be
 *   explicitly printed on the document, never inferred.
 */
export function enforceEvidence(extraction: InvoiceExtraction, ocrText: string): InvoiceExtraction {
  const source = normalizeForEvidence(ocrText);
  const found = (evidence: string | null) => {
    if (!evidence) return false;
    const quote = normalizeForEvidence(evidence);
    return quote.length > 0 && source.includes(quote);
  };
  const check = <T>(field: EvidenceValue<T>): EvidenceValue<T> =>
    field.value === null || field.evidence === null || found(field.evidence)
      ? field
      : { ...field, confidence: Math.min(field.confidence ?? UNVERIFIED_CONFIDENCE, UNVERIFIED_CONFIDENCE) };
  const blank = <T>(): EvidenceValue<T> => ({ value: null, confidence: null, evidence: null });

  const result = { ...extraction } as InvoiceExtraction;
  for (const key of Object.keys(extraction) as (keyof InvoiceExtraction)[]) {
    if (key !== 'products') (result as Record<string, unknown>)[key] = check(extraction[key] as EvidenceValue<unknown>);
  }
  result.products = extraction.products.map((product) => {
    const next = { ...product } as ProductExtraction;
    for (const key of Object.keys(product) as (keyof ProductExtraction)[]) {
      (next as Record<string, unknown>)[key] = check(product[key] as EvidenceValue<unknown>);
    }
    if (product.warranty_explicit.value === true && !found(product.warranty_explicit.evidence)) {
      next.warranty_explicit = { value: false, confidence: null, evidence: null };
      for (const key of WARRANTY_KEYS) (next as Record<string, unknown>)[key] = blank();
    }
    return next;
  });
  return result;
}
