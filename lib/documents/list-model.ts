import type { DocumentRecord } from '../supabase/services/documents';

export type DocumentFilter = 'all' | DocumentRecord['document_type'];
export type DocumentListState = 'loading' | 'error' | 'empty' | 'no-results' | 'ready';

export function filterDocuments(documents: DocumentRecord[], query: string, filter: DocumentFilter): DocumentRecord[] {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  return documents.filter((document) => {
    const matchesType = filter === 'all' || document.document_type === filter;
    const searchable = [document.title, document.seller_name ?? '', document.notes ?? ''].join(' ').toLocaleLowerCase();
    return matchesType && (!normalizedQuery || searchable.includes(normalizedQuery));
  });
}

export function getDocumentListState(
  loading: boolean,
  error: string | null,
  allDocuments: DocumentRecord[],
  visibleDocuments: DocumentRecord[],
): DocumentListState {
  if (loading) return 'loading';
  if (error) return 'error';
  if (allDocuments.length === 0) return 'empty';
  if (visibleDocuments.length === 0) return 'no-results';
  return 'ready';
}
