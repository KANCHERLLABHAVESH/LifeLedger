import { describe, expect, it } from '@jest/globals';
import { enforceEvidence, isLowConfidence, validateInvoiceExtraction } from '@/lib/ai-extraction/schema';
import {
  amountsInLine, datesInLine, detectCurrency, detectDateOrder, findTotal, hasValidGrouping, parseAmount, parseInvoiceText, splitLines,
} from '../parser';

const INDIAN_INVOICE = `
ACME ELECTRONICS PVT. LTD.
12, MG Road, Bengaluru 560001
GSTIN: 29ABCDE1234F1Z5
TAX INVOICE
Invoice No: INV/2026/00042
Invoice Date: 15/03/2026
Bill To: Customer
Product: Samsung 55 inch Crystal 4K Smart TV
Brand: Samsung
Model No: UA55CU8000
Serial No: 0B7H3CDT400123K
Warranty: 1 Year manufacturer warranty from date of purchase
Sub Total ₹ 46,610.17
Total GST 8,389.83
Grand Total ₹ 55,000.00
Amount in words: Rupees Fifty Five Thousand Only
`;

describe('amounts', () => {
  it('parses Indian lakh/crore and international grouping', () => {
    expect(parseAmount('₹1,23,456.78')).toBe(123456.78);
    expect(parseAmount('Rs. 1,499/-')).toBe(1499);
    expect(parseAmount('INR 2,999.00')).toBe(2999);
    expect(parseAmount('1,00,00,000')).toBe(10000000);
    expect(parseAmount('1,234,567.89')).toBe(1234567.89);
    expect(parseAmount('Rs.12,345')).toBe(12345);
  });

  it('rejects malformed grouping and more than two decimals', () => {
    expect(hasValidGrouping('1,23,45')).toBe(false);
    expect(hasValidGrouping('123,45,678')).toBe(false);
    expect(parseAmount('1,2345.00')).toBeNull();
    expect(parseAmount('12.345')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
  });

  it('ignores bare integers, dates, phone numbers and words ending in "rs"', () => {
    expect(amountsInLine('Ph 9876543210 Pin 560001 Year 2026')).toEqual([]);
    expect(amountsInLine('Date 12.03.2026')).toEqual([]);
    expect(amountsInLine('Hours 12')).toEqual([]);
    expect(amountsInLine('Qty 2 Rate ₹ 1,499.00 Amount ₹2,998.00')).toEqual([1499, 2998]);
    expect(amountsInLine('Rs 750/-')).toEqual([750]);
  });
});

describe('currency', () => {
  it('detects rupee symbols and codes', () => {
    expect(detectCurrency(['Total ₹ 500.00']).value).toBe('INR');
    expect(detectCurrency(['Total Rs. 500']).value).toBe('INR');
    expect(detectCurrency(['Amount (INR) 500.00']).value).toBe('INR');
    expect(detectCurrency(['Total USD 20.00']).value).toBe('USD');
  });

  it('leaves currency empty when several currencies or only a bare "$" appear', () => {
    expect(detectCurrency(['Total ₹ 500.00', 'Approx USD 6.00']).value).toBeNull();
    expect(detectCurrency(['Total $ 20.00']).value).toBeNull();
  });

  it('treats a GSTIN without a printed currency as a low-confidence INR hint', () => {
    const currency = detectCurrency(['GSTIN: 29ABCDE1234F1Z5', 'Total 500.00']);
    expect(currency.value).toBe('INR');
    expect(isLowConfidence(currency)).toBe(true);
  });
});

describe('dates', () => {
  it('parses numeric, ISO and month-name formats', () => {
    expect(datesInLine('2026-03-15', null)[0].iso).toBe('2026-03-15');
    expect(datesInLine('15/03/2026', null)[0].iso).toBe('2026-03-15');
    expect(datesInLine('15-03-26', null)[0].iso).toBe('2026-03-15');
    expect(datesInLine('15.03.2026', null)[0].iso).toBe('2026-03-15');
    expect(datesInLine('03/15/2026', null)[0].iso).toBe('2026-03-15');
    expect(datesInLine('15 Mar 2026', null)[0].iso).toBe('2026-03-15');
    expect(datesInLine('15th March, 2026', null)[0].iso).toBe('2026-03-15');
    expect(datesInLine('15-Mar-2026', null)[0].iso).toBe('2026-03-15');
    expect(datesInLine('March 15, 2026', null)[0].iso).toBe('2026-03-15');
  });

  it('never guesses an ambiguous day/month order without a document convention', () => {
    expect(datesInLine('03/04/2026', null)).toEqual([]);
    expect(datesInLine('03/04/2026', 'day-first')[0]).toEqual({ iso: '2026-04-03', text: '03/04/2026', orderAssumed: true });
    expect(datesInLine('03/04/2026', 'month-first')[0].iso).toBe('2026-03-04');
  });

  it('rejects impossible calendar dates', () => {
    expect(datesInLine('31/02/2026', 'day-first')).toEqual([]);
    expect(datesInLine('2026-13-01', null)).toEqual([]);
  });

  it('derives the convention only from printed signals', () => {
    expect(detectDateOrder(['Date (DD/MM/YYYY)'], null)).toBe('day-first');
    expect(detectDateOrder([], 'INR')).toBe('day-first');
    expect(detectDateOrder([], 'USD')).toBe('month-first');
    expect(detectDateOrder(['nothing here'], null)).toBeNull();
  });
});

describe('totals', () => {
  it('prefers grand total over subtotal and tax lines', () => {
    expect(findTotal(splitLines('Sub Total 900.00\nTotal Tax 100.00\nGrand Total ₹ 1,000.00')).value).toBe(1000);
  });

  it('reads the amount from the next line when the label stands alone', () => {
    expect(findTotal(splitLines('Amount Payable\n₹ 2,499.00')).value).toBe(2499);
  });

  it('leaves the total empty when the strongest label disagrees with itself', () => {
    const total = findTotal(splitLines('Grand Total ₹ 1,000.00\nGrand Total ₹ 1,200.00'));
    expect(total).toEqual({ value: null, confidence: null, evidence: null });
  });

  it('accepts a repeated identical total (original and duplicate copies)', () => {
    expect(findTotal(splitLines('Grand Total 1,000.00\nORIGINAL FOR RECIPIENT\nGrand Total 1,000.00')).value).toBe(1000);
  });

  it('leaves the total empty when no total label exists', () => {
    expect(findTotal(splitLines('Item A 100.00\nItem B 200.00')).value).toBeNull();
  });
});

describe('parseInvoiceText', () => {
  it('extracts a complete Indian tax invoice', () => {
    const result = parseInvoiceText(INDIAN_INVOICE);
    expect(result.merchant_name.value).toBe('ACME ELECTRONICS PVT. LTD');
    expect(isLowConfidence(result.merchant_name)).toBe(true); // positional heading, needs review
    expect(result.invoice_number.value).toBe('INV/2026/00042');
    expect(result.invoice_date.value).toBe('2026-03-15');
    expect(result.purchase_date.value).toBe('2026-03-15');
    expect(result.currency.value).toBe('INR');
    expect(result.subtotal.value).toBe(46610.17);
    expect(result.tax_amount.value).toBe(8389.83);
    expect(result.total_amount.value).toBe(55000);
    expect(result.products).toHaveLength(1);
    const [product] = result.products;
    expect(product.product_name.value).toBe('Samsung 55 inch Crystal 4K Smart TV');
    expect(product.brand.value).toBe('Samsung');
    expect(product.model_number.value).toBe('UA55CU8000');
    expect(product.serial_number.value).toBe('0B7H3CDT400123K');
    expect(product.warranty_explicit.value).toBe(true);
    expect(product.warranty_duration.value).toBe(1);
    expect(product.warranty_duration_unit.value).toBe('years');
    expect(product.warranty_expiry_date.value).toBeNull(); // not printed; derived only at confirmation
  });

  it('produces a payload the existing validator and server evidence check accept unchanged', () => {
    const result = parseInvoiceText(INDIAN_INVOICE);
    const validated = validateInvoiceExtraction(result);
    expect(enforceEvidence(validated, INDIAN_INVOICE)).toEqual(validated);
  });

  it('keeps every field empty for an invoice with nothing recognisable', () => {
    const result = parseInvoiceText('Thank you for shopping with us!\nVisit again');
    expect(result.invoice_number.value).toBeNull();
    expect(result.purchase_date.value).toBeNull();
    expect(result.total_amount.value).toBeNull();
    expect(result.currency.value).toBeNull();
    expect(result.products).toEqual([]);
    expect(() => validateInvoiceExtraction(result)).not.toThrow();
  });

  it('handles empty and hostile input without throwing', () => {
    expect(parseInvoiceText('').products).toEqual([]);
    expect(() => parseInvoiceText('\u0000\u0007'.repeat(1000) + 'a'.repeat(300_000))).not.toThrow();
    expect(() => parseInvoiceText(`${'1,'.repeat(5000)}Total ${'9'.repeat(5000)}`)).not.toThrow();
  });

  it('leaves fields with missing values empty instead of inventing them', () => {
    const result = parseInvoiceText('Invoice No:\nDate:\nTotal:\nProduct: Wireless Mouse');
    expect(result.invoice_number.value).toBeNull();
    expect(result.purchase_date.value).toBeNull();
    expect(result.total_amount.value).toBeNull();
    expect(result.products[0].product_name.value).toBe('Wireless Mouse');
    expect(result.products[0].warranty_explicit.value).toBeNull();
    expect(result.products[0].brand.value).toBeNull();
  });

  it('leaves an ambiguous purchase date empty when the document gives no convention', () => {
    const result = parseInvoiceText('Store: Corner Shop\nDate: 03/04/2026\nTotal 120.00');
    expect(result.purchase_date.value).toBeNull();
  });

  it('flags a day-first date resolved only by the Indian convention', () => {
    const result = parseInvoiceText('Invoice Date: 03/04/2026\nGrand Total ₹ 120.00');
    expect(result.purchase_date.value).toBe('2026-04-03');
    expect(isLowConfidence(result.purchase_date)).toBe(true);
  });

  it('does not treat a due date or a warranty expiry as the purchase date', () => {
    const result = parseInvoiceText('Due Date: 30/04/2026\nWarranty valid till 14/03/2027\nTotal ₹ 10.00');
    expect(result.purchase_date.value).toBeNull();
  });

  it('accepts the only date in an unlabelled receipt at review-level confidence', () => {
    const result = parseInvoiceText('Corner Shop\n14 Feb 2026 18:22\nTOTAL Rs 240.00');
    expect(result.purchase_date.value).toBe('2026-02-14');
    expect(isLowConfidence(result.purchase_date)).toBe(true);
  });

  it('drops conflicting invoice numbers', () => {
    const result = parseInvoiceText('Invoice No: A-100\nInvoice No: B-200');
    expect(result.invoice_number.value).toBeNull();
  });

  it('uses a labelled seller over the heading line', () => {
    const result = parseInvoiceText('Online Marketplace\nSold By: Bright Appliances, Pune\nTotal ₹ 5.00');
    expect(result.merchant_name.value).toBe('Bright Appliances');
    expect(isLowConfidence(result.merchant_name)).toBe(false);
  });

  it('suggests table rows only when quantity × rate equals the amount', () => {
    const text = 'Sr. No. Description Qty Rate Amount\n1 Philips Steam Iron 2 1,250.00 2,500.00\n2 Extension Board 1 499.00 600.00\nGrand Total ₹ 3,100.00';
    const result = parseInvoiceText(text);
    expect(result.products).toHaveLength(1);
    expect(result.products[0].product_name.value).toBe('Philips Steam Iron');
    expect(result.products[0].quantity.value).toBe(2);
    expect(result.products[0].unit_price.value).toBe(1250);
    expect(result.products[0].product_total.value).toBe(2500);
  });

  it('merges duplicate products from repeated invoice copies or repeated serials', () => {
    const copy = 'Product: Bosch Drill GSB 500\nSerial No: BSH12345678\n';
    const result = parseInvoiceText(`${copy}ORIGINAL FOR RECIPIENT\n${copy}DUPLICATE FOR TRANSPORTER\nProduct: Bosch Drill GSB-500\nSerial No: BSH12345678`);
    expect(result.products).toHaveLength(1);
    expect(result.products[0].serial_number.value).toBe('BSH12345678');
  });

  it('merges identical table rows but keeps distinct products', () => {
    const row = '1 USB-C Cable 1 299.00 299.00';
    const result = parseInvoiceText(`${row}\n${row}\n2 HDMI Cable 1 399.00 399.00`);
    expect(result.products.map(product => product.product_name.value)).toEqual(['USB-C Cable', 'HDMI Cable']);
  });

  it('flags a merged duplicate whose attributes conflict', () => {
    const result = parseInvoiceText('Product: Kettle\nSerial No: K-0001\nBrand: Prestige\nProduct: Kettle 1.5L\nSerial No: K-0001\nBrand: Pigeon');
    expect(result.products).toHaveLength(1);
    expect(result.products[0].brand.value).toBe('Prestige');
    expect(isLowConfidence(result.products[0].brand)).toBe(true);
  });

  it('reads explicit warranty durations and printed expiry dates', () => {
    const result = parseInvoiceText('Product: Air Purifier\nWarranty valid till 14/03/2028\nGrand Total ₹ 9,999.00');
    const [product] = result.products;
    expect(product.warranty_explicit.value).toBe(true);
    expect(product.warranty_expiry_date.value).toBe('2028-03-14');
    expect(product.warranty_duration.value).toBeNull();
  });

  it('accepts worded durations and keeps the positive clause beside an exclusion', () => {
    const result = parseInvoiceText('Product: Mixer Grinder\nTwo-year warranty. No warranty on jars or physical damage.');
    expect(result.products[0].warranty_duration.value).toBe(2);
    expect(result.products[0].warranty_duration_unit.value).toBe('years');
  });

  it('never reports a warranty that is not explicitly printed', () => {
    const negative = parseInvoiceText('Product: Phone Case\nWarranty: N/A');
    expect(negative.products[0].warranty_explicit.value).toBeNull();
    const vague = parseInvoiceText('Product: Phone Case\nSee warranty card for details');
    expect(vague.products[0].warranty_explicit.value).toBeNull();
  });

  it('does not spread one footer warranty over several products', () => {
    const result = parseInvoiceText('1 Fan Regulator 2 150.00 300.00\n2 LED Bulb 4 99.00 396.00\nAll items carry 6 months warranty');
    expect(result.products).toHaveLength(2);
    expect(result.products.every(product => product.warranty_explicit.value === null)).toBe(true);
  });

  it('applies a footer warranty to the only product', () => {
    const result = parseInvoiceText('1 Ceiling Fan 1 2,450.00 2,450.00\nWarranty: 24 months');
    expect(result.products[0].warranty_duration.value).toBe(24);
    expect(result.products[0].warranty_duration_unit.value).toBe('months');
  });

  it('blanks contradictory warranty dates instead of producing a draft the validator rejects', () => {
    const text = 'Product: Fan\nWarranty start date: 10/05/2027\nWarranty valid till 10/05/2026\nTotal ₹ 10.00';
    const [product] = parseInvoiceText(text).products;
    expect(product.warranty_explicit.value).toBe(true);
    expect(product.warranty_start_date.value).toBeNull();
    expect(product.warranty_expiry_date.value).toBeNull();
    expect(() => validateInvoiceExtraction(parseInvoiceText(text))).not.toThrow();
  });

  it('keeps evidence that spans a label and the next line verifiable by the server check', () => {
    for (const text of ['Amount Payable\n₹ 2,499.00', 'Invoice No:\nAB-1234', 'Sold By:\nBright Appliances', 'Invoice No:\tX-99\nGrand Total\t₹ 1,000.00']) {
      const validated = validateInvoiceExtraction(parseInvoiceText(text));
      expect(enforceEvidence(validated, text)).toEqual(validated);
    }
  });

  it('is deterministic', () => {
    expect(parseInvoiceText(INDIAN_INVOICE)).toEqual(parseInvoiceText(INDIAN_INVOICE));
  });
});
