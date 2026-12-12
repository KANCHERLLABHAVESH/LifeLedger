import { describe, expect, it } from '@jest/globals';
import { enforceEvidence, isLowConfidence, validateInvoiceExtraction } from '../schema';

function emptyField() { return { value: null, confidence: null, evidence: null }; }
function fixture() {
  return {
    merchant_name: emptyField(), merchant_address: emptyField(), invoice_number: emptyField(), invoice_date: emptyField(), purchase_date: emptyField(), currency: emptyField(),
    subtotal: emptyField(), tax_amount: emptyField(), discount: emptyField(), total_amount: emptyField(), products: [],
  };
}
function product() {
  return { product_name: { value: 'Camera', confidence: 0.92, evidence: 'Camera X' }, brand: emptyField(), model_number: emptyField(), serial_number: emptyField(), sku: emptyField(), quantity: { value: 1, confidence: 0.8, evidence: 'Qty 1' }, unit_price: emptyField(), product_total: emptyField(), warranty_explicit: emptyField(), warranty_provider: emptyField(), warranty_duration: emptyField(), warranty_duration_unit: emptyField(), warranty_start_date: emptyField(), warranty_expiry_date: emptyField(), warranty_terms: emptyField() };
}

describe('invoice extraction validation', () => {
  it('accepts absent values as explicit nulls and normalizes supported fields', () => {
    const data = validateInvoiceExtraction({ ...fixture(), currency: { value: 'USD', confidence: 0.9, evidence: '$' }, total_amount: { value: 129.99, confidence: 0.8, evidence: 'Total 129.99' }, products: [product()] });
    expect(data.currency.value).toBe('USD');
    expect(data.products[0].product_name.value).toBe('Camera');
    expect(data.merchant_name.value).toBeNull();
  });
  it('rejects invalid calendar dates, amount and currency formats', () => {
    expect(() => validateInvoiceExtraction({ ...fixture(), invoice_date: { value: '2025-02-29', confidence: 0.8, evidence: 'date' } })).toThrow(/ISO/);
    expect(() => validateInvoiceExtraction({ ...fixture(), total_amount: { value: -3, confidence: 0.8, evidence: 'total' } })).toThrow(/amount/);
    expect(() => validateInvoiceExtraction({ ...fixture(), currency: { value: 'US', confidence: 0.8, evidence: '$' } })).toThrow(/Currency/);
  });
  it('rejects malformed confidence and unsupported model properties are omitted', () => {
    const raw = { ...fixture(), merchant_name: { value: 'Shop', confidence: 2, evidence: 'Shop' } };
    expect(() => validateInvoiceExtraction(raw)).toThrow(/Confidence/);
    const clean = validateInvoiceExtraction({ ...fixture(), unexpected_secret: 'ignored' });
    expect('unexpected_secret' in clean).toBe(false);
  });
  it('marks uncertain values for review', () => {
    expect(isLowConfidence({ value: 'Store', confidence: 0.4, evidence: 'Store' })).toBe(true);
    expect(isLowConfidence({ value: 'Store', confidence: 0.9, evidence: 'Store' })).toBe(false);
    expect(isLowConfidence(emptyField())).toBe(false);
  });
  it('never accepts inferred warranty values without an explicit warranty assertion', () => {
    const item = { ...product(), warranty_duration: { value: 12, confidence: 0.9, evidence: '12 months' } };
    expect(() => validateInvoiceExtraction({ ...fixture(), products: [item] })).toThrow(/explicitly printed/);
  });
});

describe('evidence enforcement against OCR text', () => {
  const ocr = ['ACME STORE', 'Invoice INV-77', 'Camera   X  1 x 129.99', 'Warranty: 1 Year manufacturer warranty', 'Total 129.99'].join('\n');
  const warrantyProduct = () => ({ ...product(),
    warranty_explicit: { value: true, confidence: 0.9, evidence: '1 year manufacturer warranty' },
    warranty_duration: { value: 1, confidence: 0.9, evidence: '1 Year' },
    warranty_duration_unit: { value: 'years', confidence: 0.9, evidence: 'Year' } });

  it('keeps values whose evidence appears in the OCR text, ignoring case, spacing and punctuation', () => {
    const data = enforceEvidence(validateInvoiceExtraction({ ...fixture(), total_amount: { value: 129.99, confidence: 0.9, evidence: 'total 129.99' }, products: [warrantyProduct()] }), ocr);
    expect(data.total_amount.confidence).toBe(0.9);
    expect(data.products[0].product_name.confidence).toBe(0.92);
    expect(data.products[0].warranty_explicit.value).toBe(true);
    expect(data.products[0].warranty_duration.value).toBe(1);
  });
  it('flags values whose quoted evidence is not in the OCR text as low confidence', () => {
    const data = enforceEvidence(validateInvoiceExtraction({ ...fixture(), merchant_name: { value: 'Mega Mart', confidence: 0.95, evidence: 'Mega Mart Ltd' } }), ocr);
    expect(data.merchant_name.value).toBe('Mega Mart');
    expect(isLowConfidence(data.merchant_name)).toBe(true);
  });
  it('drops a warranty whose evidence is not printed in the OCR text', () => {
    const invented = { ...warrantyProduct(), warranty_explicit: { value: true, confidence: 0.9, evidence: '2 year extended warranty' } };
    const data = enforceEvidence(validateInvoiceExtraction({ ...fixture(), products: [invented] }), ocr);
    expect(data.products[0].warranty_explicit.value).toBe(false);
    expect(data.products[0].warranty_duration.value).toBeNull();
    expect(data.products[0].warranty_duration_unit.value).toBeNull();
    expect(() => validateInvoiceExtraction(data)).not.toThrow();
  });
});
