import { describe, expect, it } from '@jest/globals';
import { aggregateDashboard, type DashboardDocument, type DashboardProduct, type DashboardWarranty } from '../model';

const document = (id: string, type: DashboardDocument['document_type'], patch: Partial<DashboardDocument> = {}): DashboardDocument => ({
  id, user_id: 'user-a', title: id, document_type: type, seller_name: null, purchase_date: null, total_amount: null,
  created_at: `2026-05-${id === 'd1' ? '01' : '02'}T10:00:00Z`, extraction_status: 'pending', ai_extraction_status: 'not_requested', confirmed_currency: null, ...patch,
});
const product = (id: string, patch: Partial<DashboardProduct> = {}): DashboardProduct => ({ id, user_id: 'user-a', document_id: null, product_name: id, category: null, purchase_date: null, purchase_price: null, created_at: '2026-05-03T00:00:00Z', ...patch });
const warranty = (id: string, productId: string, expiry: string, patch: Partial<DashboardWarranty> = {}): DashboardWarranty => ({ id, user_id: 'user-a', product_id: productId, expiry_date: expiry, status: 'active', provider_name: 'Provider', ...patch });

describe('dashboard aggregation', () => {
  it('counts user records, product coverage, and warranty date statuses', () => {
    const docs = [document('d1', 'invoice'), document('d2', 'receipt'), document('d3', 'warranty')];
    const products = [product('p1'), product('p2'), product('p3')];
    const warranties = [warranty('w1', 'p1', '2026-05-10'), warranty('w2', 'p2', '2026-08-01'), warranty('w3', 'p3', '2026-04-30')];
    const result = aggregateDashboard(docs, products, warranties, new Date(2026, 4, 1));
    expect(result).toMatchObject({ documents: 3, invoicesReceipts: 2, products: 3, activeWarranties: 1, expiringSoon: 1, expiredWarranties: 1, productsWithoutWarranties: 0 });
  });

  it('keeps purchase totals separated by currency and marks missing currency explicitly', () => {
    const docs = [
      document('d1', 'invoice', { total_amount: 100, purchase_date: '2026-04-02', ai_extraction_status: 'confirmed', confirmed_currency: 'USD' }),
      document('d2', 'receipt', { total_amount: 90, purchase_date: '2026-05-02', ai_extraction_status: 'confirmed', confirmed_currency: 'EUR' }),
    ];
    const products = [product('p1', { purchase_price: 12, purchase_date: '2026-05-04' })];
    const result = aggregateDashboard(docs, products, [], new Date(2026, 4, 5));
    expect(result.purchaseTotals).toEqual([{ currency: 'EUR', amount: 90 }, { currency: 'USD', amount: 100 }, { currency: null, amount: 12 }]);
  });

  it('aggregates monthly purchases and category spending without double-counting linked product values in totals', () => {
    const docs = [document('d1', 'invoice', { total_amount: 130, purchase_date: '2026-04-02', ai_extraction_status: 'confirmed', confirmed_currency: 'USD' })];
    const products = [product('p1', { document_id: 'd1', category: 'Electronics', purchase_price: 120, purchase_date: '2026-04-02' }), product('p2', { category: 'Home', purchase_price: 20, purchase_date: '2026-05-02' })];
    const result = aggregateDashboard(docs, products, [], new Date(2026, 4, 5));
    expect(result.purchaseTotals).toEqual([{ currency: 'USD', amount: 130 }, { currency: null, amount: 20 }]);
    expect(result.monthlySpending).toEqual([{ month: '2026-04', currency: 'USD', amount: 130 }, { month: '2026-05', currency: null, amount: 20 }]);
    expect(result.categorySpending).toEqual([{ category: 'Electronics', currency: 'USD', amount: 120 }, { category: 'Home', currency: null, amount: 20 }]);
  });

  it('aggregates OCR and AI activity states and exposes review items', () => {
    const docs = [
      document('d1', 'invoice', { extraction_status: 'pending', ai_extraction_status: 'not_requested' }),
      document('d2', 'receipt', { extraction_status: 'processing', ai_extraction_status: 'processing' }),
      document('d3', 'other', { extraction_status: 'complete', ai_extraction_status: 'review' }),
      document('d4', 'other', { extraction_status: 'failed', ai_extraction_status: 'failed' }),
      document('d5', 'other', { extraction_status: 'not_requested', ai_extraction_status: 'cancelled' }),
      document('d6', 'other', { extraction_status: 'complete', ai_extraction_status: 'confirmed' }),
      document('d7', 'invoice', { extraction_status: 'complete', ai_extraction_status: 'not_requested' }),
    ];
    const result = aggregateDashboard(docs, [], [], new Date(2026, 4, 5));
    expect(result.ocrActivity).toEqual({ pending: 2, processing: 1, complete: 3, failed: 1 });
    // Only d7 is ready for AI: an invoice with completed OCR. d1 still awaits OCR and d5 is not an invoice/receipt.
    expect(result.aiActivity).toEqual({ pending: 1, processing: 1, complete: 1, failed: 1, review: 1 });
    expect(result.attentionDocuments.map(item => item.id)).toContain('d3');
  });

  it('returns explicit empty-state metrics for a new account', () => {
    const result = aggregateDashboard([], [], [], new Date(2026, 4, 1));
    expect(result.isEmpty).toBe(true);
    expect(result.documents).toBe(0);
    expect(result.purchaseTotals).toEqual([]);
    expect(result.upcomingWarranties).toEqual([]);
  });

  it('shows dated receipts in recent purchases while excluding missing amounts from totals', () => {
    const result = aggregateDashboard([document('d1', 'receipt', { purchase_date: '2026-05-02' })], [], [], new Date(2026, 4, 5));
    expect(result.recentPurchases).toMatchObject([{ label: 'd1', amount: null, date: '2026-05-02' }]);
    expect(result.purchaseTotals).toEqual([]);
    expect(result.monthlySpending).toEqual([]);
  });
});
