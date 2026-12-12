import { EXPIRING_SOON_DAYS, getWarrantyStatus, remainingWarrantyDays } from '@/lib/warranties/logic';

export type DashboardDocument = {
  id: string; user_id: string; title: string; document_type: 'invoice' | 'receipt' | 'warranty' | 'other';
  seller_name: string | null; purchase_date: string | null; total_amount: number | null; created_at: string;
  extraction_status: string; ai_extraction_status: string; confirmed_currency: string | null;
};
export type DashboardProduct = {
  id: string; user_id: string; document_id: string | null; product_name: string; category: string | null;
  purchase_date: string | null; purchase_price: number | null; created_at: string;
};
export type DashboardWarranty = {
  id: string; user_id: string; product_id: string; expiry_date: string | null; status: string; provider_name: string | null;
};
export type PurchaseAmount = { currency: string | null; amount: number };
export type PurchaseEvent = { id: string; label: string; date: string | null; amount: number | null; currency: string | null; category: string; documentId: string | null };
export type DashboardSummary = {
  documents: number; invoicesReceipts: number; products: number; activeWarranties: number;
  expiringSoon: number; expiredWarranties: number; productsWithoutWarranties: number;
  purchaseTotals: PurchaseAmount[]; monthlySpending: { month: string; currency: string | null; amount: number }[];
  categorySpending: { category: string; currency: string | null; amount: number }[];
  recentDocuments: DashboardDocument[]; recentInvoices: DashboardDocument[];
  attentionDocuments: DashboardDocument[];
  recentPurchases: PurchaseEvent[]; recentProducts: DashboardProduct[];
  upcomingWarranties: { warranty: DashboardWarranty; productName: string; daysRemaining: number | null }[];
  ocrActivity: Record<'pending' | 'processing' | 'complete' | 'failed', number>;
  aiActivity: Record<'pending' | 'processing' | 'complete' | 'failed' | 'review', number>;
  isEmpty: boolean;
};

function validCurrency(code: string | null): string | null {
  return code && /^[A-Z]{3}$/.test(code) ? code : null;
}
function amount(value: number | null): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}
function monthKey(date: string | null): string | null { return date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.slice(0, 7) : null; }
function key(currency: string | null, name: string): string { return `${currency ?? 'UNSPECIFIED'}|${name}`; }

/** Aggregates only records supplied by the authenticated, owner-filtered dashboard query. */
export function aggregateDashboard(
  documents: DashboardDocument[], products: DashboardProduct[], warranties: DashboardWarranty[], today = new Date(),
): DashboardSummary {
  const productById = new Map(products.map(item => [item.id, item]));
  const warrantiesByProduct = new Set(warranties.filter(w => w.status !== 'cancelled').map(w => w.product_id));
  const statusCounts = { active: 0, expiring_soon: 0, expired: 0 };
  for (const warranty of warranties) {
    if (warranty.status === 'cancelled') continue;
    const status = getWarrantyStatus(warranty.expiry_date, today, EXPIRING_SOON_DAYS);
    if (status in statusCounts) statusCounts[status as keyof typeof statusCounts] += 1;
  }

  const docsById = new Map(documents.map(doc => [doc.id, doc]));
  const documentAmounts = new Map<string, PurchaseEvent>();
  const events: PurchaseEvent[] = [];
  const categoryAmounts = new Map<string, number>();
  const addCategory = (category: string, currency: string | null, value: number) => {
    const aggregateKey = key(currency, category);
    categoryAmounts.set(aggregateKey, (categoryAmounts.get(aggregateKey) ?? 0) + value);
  };

  for (const doc of documents) {
    if (doc.document_type !== 'invoice' && doc.document_type !== 'receipt') continue;
    const total = amount(doc.total_amount);
    const currency = doc.ai_extraction_status === 'confirmed' ? validCurrency(doc.confirmed_currency) : null;
    if (total !== null) {
      const event: PurchaseEvent = { id: `document:${doc.id}`, label: doc.seller_name || doc.title, date: doc.purchase_date, amount: total, currency, category: 'Unallocated document total', documentId: doc.id };
      events.push(event); documentAmounts.set(doc.id, event);
    }
  }

  for (const product of products) {
    const productAmount = amount(product.purchase_price);
    const linkedDocument = product.document_id ? docsById.get(product.document_id) : undefined;
    const currency = linkedDocument?.ai_extraction_status === 'confirmed' ? validCurrency(linkedDocument.confirmed_currency) : null;
    if (productAmount !== null) addCategory(product.category?.trim() || 'Uncategorized', currency, productAmount);
    if (linkedDocument && documentAmounts.has(linkedDocument.id)) continue;
    if (productAmount !== null || product.purchase_date !== null) events.push({ id: `product:${product.id}`, label: product.product_name, date: product.purchase_date ?? linkedDocument?.purchase_date ?? null, amount: productAmount, currency, category: product.category?.trim() || 'Uncategorized', documentId: linkedDocument?.id ?? null });
  }

  for (const doc of documents) {
    if ((doc.document_type !== 'invoice' && doc.document_type !== 'receipt') || documentAmounts.has(doc.id)) continue;
    const linkedPurchase = products.some(product => product.document_id === doc.id && (product.purchase_price !== null || product.purchase_date !== null));
    if (!linkedPurchase) events.push({ id: `document:${doc.id}`, label: doc.seller_name || doc.title, date: doc.purchase_date, amount: null, currency: null, category: 'Unallocated document total', documentId: doc.id });
  }

  for (const event of documentAmounts.values()) {
    const linked = products.filter(p => p.document_id === event.documentId && amount(p.purchase_price) !== null);
    if (linked.length === 1) event.category = linked[0].category?.trim() || 'Uncategorized';
    else if (linked.length > 1) event.category = 'Multiple product categories';
    else if (event.amount !== null) addCategory(event.category, event.currency, event.amount);
  }

  const totalByCurrency = new Map<string, number>();
  const monthByCurrency = new Map<string, number>();
  for (const event of events) {
    if (event.amount === null) continue;
    const currencyKey = event.currency ?? 'UNSPECIFIED';
    totalByCurrency.set(currencyKey, (totalByCurrency.get(currencyKey) ?? 0) + event.amount);
    const month = monthKey(event.date);
    if (month) {
      const monthAggregateKey = key(event.currency, month);
      monthByCurrency.set(monthAggregateKey, (monthByCurrency.get(monthAggregateKey) ?? 0) + event.amount);
    }
  }
  const upcomingWarranties = warranties.map(warranty => ({ warranty, productName: productById.get(warranty.product_id)?.product_name ?? 'Product', daysRemaining: warranty.expiry_date ? remainingWarrantyDays(warranty.expiry_date, today) : null }))
    .filter(item => item.warranty.status !== 'cancelled' && item.daysRemaining !== null && item.daysRemaining >= 0)
    .sort((a, b) => (a.daysRemaining ?? Infinity) - (b.daysRemaining ?? Infinity)).slice(0, 6);

  const monthNames = [...monthByCurrency.entries()].map(([aggregateKey, total]) => {
    const separator = aggregateKey.indexOf('|');
    return { month: aggregateKey.slice(separator + 1), currency: aggregateKey.slice(0, separator) === 'UNSPECIFIED' ? null : aggregateKey.slice(0, separator), amount: total };
  }).sort((a, b) => a.month.localeCompare(b.month) || (a.currency ?? '').localeCompare(b.currency ?? '')).slice(-18);
  const categories = [...categoryAmounts.entries()].map(([aggregateKey, total]) => {
    const separator = aggregateKey.indexOf('|');
    return { category: aggregateKey.slice(separator + 1), currency: aggregateKey.slice(0, separator) === 'UNSPECIFIED' ? null : aggregateKey.slice(0, separator), amount: total };
  }).sort((a, b) => b.amount - a.amount).slice(0, 8);
  const purchaseTotals = [...totalByCurrency.entries()].map(([currency, total]) => ({ currency: currency === 'UNSPECIFIED' ? null : currency, amount: total })).sort((a, b) => (a.currency ?? 'ZZZ').localeCompare(b.currency ?? 'ZZZ'));
  const ocrActivity = { pending: 0, processing: 0, complete: 0, failed: 0 };
  const aiActivity = { pending: 0, processing: 0, complete: 0, failed: 0, review: 0 };
  for (const doc of documents) {
    if (doc.extraction_status === 'pending' || doc.extraction_status === 'not_requested') ocrActivity.pending += 1;
    else if (doc.extraction_status in ocrActivity) ocrActivity[doc.extraction_status as keyof typeof ocrActivity] += 1;
    // "AI pending" means ready to extract: an invoice/receipt whose OCR is complete. Warranty cards, other
    // documents and invoices still waiting on OCR cannot be extracted, so they are not counted.
    const aiEligible = (doc.document_type === 'invoice' || doc.document_type === 'receipt') && doc.extraction_status === 'complete';
    if (doc.ai_extraction_status === 'not_requested' || doc.ai_extraction_status === 'cancelled') { if (aiEligible) aiActivity.pending += 1; }
    else if (doc.ai_extraction_status === 'confirmed') aiActivity.complete += 1;
    else if (doc.ai_extraction_status in aiActivity) aiActivity[doc.ai_extraction_status as keyof typeof aiActivity] += 1;
  }

  const byDateDesc = <T extends { created_at: string }>(items: T[]) => [...items].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return {
    documents: documents.length,
    invoicesReceipts: documents.filter(doc => doc.document_type === 'invoice' || doc.document_type === 'receipt').length,
    products: products.length,
    activeWarranties: statusCounts.active,
    expiringSoon: statusCounts.expiring_soon,
    expiredWarranties: statusCounts.expired,
    productsWithoutWarranties: products.filter(product => !warrantiesByProduct.has(product.id)).length,
    purchaseTotals,
    monthlySpending: monthNames,
    categorySpending: categories,
    recentDocuments: byDateDesc(documents).slice(0, 6),
    recentInvoices: byDateDesc(documents.filter(doc => doc.document_type === 'invoice' || doc.document_type === 'receipt')).slice(0, 5),
    attentionDocuments: byDateDesc(documents.filter(doc => doc.extraction_status === 'failed' || doc.extraction_status === 'processing' || doc.ai_extraction_status === 'failed' || doc.ai_extraction_status === 'processing' || doc.ai_extraction_status === 'review')).slice(0, 5),
    recentPurchases: [...events].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '')).slice(0, 6),
    recentProducts: byDateDesc(products).slice(0, 5),
    upcomingWarranties,
    ocrActivity,
    aiActivity,
    isEmpty: documents.length === 0 && products.length === 0 && warranties.length === 0,
  };
}

