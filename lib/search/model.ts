export type SearchCategory = 'all' | 'documents' | 'products' | 'warranties';
export type SearchSort = 'newest' | 'oldest' | 'alphabetical' | 'expiry' | 'purchase' | 'amount';

export type SearchFilters = {
  documentType: string;
  seller: string;
  purchaseFrom: string;
  purchaseTo: string;
  amountMin: string;
  amountMax: string;
  documentCreatedFrom: string;
  documentCreatedTo: string;
  brand: string;
  productCategory: string;
  productCreatedFrom: string;
  productCreatedTo: string;
  warrantyStatus: 'all' | 'active' | 'expiring_soon' | 'expired';
  expiryFrom: string;
  expiryTo: string;
  linkedProduct: string;
  uncoveredOnly: boolean;
};

export const EMPTY_SEARCH_FILTERS: SearchFilters = {
  documentType: 'all', seller: '', purchaseFrom: '', purchaseTo: '', amountMin: '', amountMax: '',
  documentCreatedFrom: '', documentCreatedTo: '', brand: '', productCategory: '',
  productCreatedFrom: '', productCreatedTo: '', warrantyStatus: 'all', expiryFrom: '', expiryTo: '',
  linkedProduct: '', uncoveredOnly: false,
};

export type SearchValidation = { error: string | null; filters: SearchFilters; page: number; pageSize: number; query: string };

function validDate(value: string): boolean {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validAmount(value: string): boolean {
  return value === '' || (Number.isFinite(Number(value)) && Number(value) >= 0 && value.length <= 18);
}

/** Validate and bound all client supplied search inputs before building a PostgREST query. */
export function validateSearchInput(input: {
  query?: string;
  filters?: Partial<SearchFilters>;
  page?: number;
  pageSize?: number;
}): SearchValidation {
  const incoming = input.filters ?? {};
  const textKeys: Array<keyof SearchFilters> = ['seller', 'purchaseFrom', 'purchaseTo', 'amountMin', 'amountMax', 'documentCreatedFrom', 'documentCreatedTo', 'brand', 'productCategory', 'productCreatedFrom', 'productCreatedTo', 'expiryFrom', 'expiryTo', 'linkedProduct'];
  if (textKeys.some((key) => incoming[key] !== undefined && typeof incoming[key] !== 'string')) {
    return { error: 'Search filters contain an invalid value.', filters: { ...EMPTY_SEARCH_FILTERS }, page: 0, pageSize: 25, query: '' };
  }
  const filters = { ...EMPTY_SEARCH_FILTERS, ...incoming };
  for (const key of textKeys) filters[key] = (filters[key] as string).trim().slice(0, 100) as never;
  if (incoming.documentType !== undefined && !['all', 'invoice', 'receipt', 'warranty', 'other'].includes(incoming.documentType)) {
    return { error: 'Choose a valid document type.', filters, page: 0, pageSize: 25, query: '' };
  }
  if (incoming.warrantyStatus !== undefined && !['all', 'active', 'expiring_soon', 'expired'].includes(incoming.warrantyStatus)) {
    return { error: 'Choose a valid warranty status.', filters, page: 0, pageSize: 25, query: '' };
  }
  if (incoming.uncoveredOnly !== undefined && typeof incoming.uncoveredOnly !== 'boolean') {
    return { error: 'Search filters contain an invalid value.', filters, page: 0, pageSize: 25, query: '' };
  }
  const page = Number.isInteger(input.page) && (input.page as number) >= 0 ? Math.min(input.page as number, 10_000) : 0;
  const pageSize = Number.isInteger(input.pageSize) ? Math.max(1, Math.min(input.pageSize as number, 50)) : 25;
  const dateValues = [filters.purchaseFrom, filters.purchaseTo, filters.documentCreatedFrom, filters.documentCreatedTo,
    filters.productCreatedFrom, filters.productCreatedTo, filters.expiryFrom, filters.expiryTo];
  if (dateValues.some((value) => !validDate(value))) return { error: 'Use valid dates in YYYY-MM-DD format.', filters, page, pageSize, query: '' };
  if ((filters.purchaseFrom && filters.purchaseTo && filters.purchaseFrom > filters.purchaseTo) ||
      (filters.documentCreatedFrom && filters.documentCreatedTo && filters.documentCreatedFrom > filters.documentCreatedTo) ||
      (filters.productCreatedFrom && filters.productCreatedTo && filters.productCreatedFrom > filters.productCreatedTo) ||
      (filters.expiryFrom && filters.expiryTo && filters.expiryFrom > filters.expiryTo)) {
    return { error: 'Each date range must start on or before it ends.', filters, page, pageSize, query: '' };
  }
  if (!validAmount(filters.amountMin) || !validAmount(filters.amountMax)) return { error: 'Enter a non-negative amount.', filters, page, pageSize, query: '' };
  if (filters.amountMin && filters.amountMax && Number(filters.amountMin) > Number(filters.amountMax)) {
    return { error: 'Minimum amount must not exceed maximum amount.', filters, page, pageSize, query: '' };
  }
  const query = (input.query ?? '').trim().slice(0, 100);
  return { error: null, filters, page, pageSize, query, };
}

/**
 * Make an untrusted term safe for PostgREST `or()` filter strings. Punctuation (PostgREST delimiters
 * such as `,` `.` `(` `)` and LIKE wildcards `%` `*`) becomes the single-character wildcard `_`, so
 * "INV/2026/01" or "Dr. Smith" still match their stored text while no delimiter reaches the filter.
 */
export function normalizeSearchTerm(value: string): string {
  return value.normalize('NFKC')
    .replace(/[^\p{L}\p{N}\s-]/gu, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[\s_]+|[\s_]+$/g, '')
    .slice(0, 100);
}

export function containsText(fields: Array<string | null | undefined>, query: string): boolean {
  const terms = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const haystack = fields.filter(Boolean).join(' ').toLocaleLowerCase();
  return terms.every((term) => haystack.includes(term));
}

export function isNarrowSearchLayout(width: number): boolean {
  return Number.isFinite(width) && width < 520;
}
