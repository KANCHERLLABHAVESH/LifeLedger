import { router } from 'expo-router';

import DocumentEditor from '../../components/document-editor';
import { Screen } from '../../components/ui';
import type { DocumentRecord } from '@/lib/supabase/services/documents';

export default function NewDocumentScreen() {
  return (
    <Screen>
      <DocumentEditor
        onCancel={() => router.back()}
        onSaved={(document: DocumentRecord) => {
          router.replace({ pathname: '/(app)/document/[id]', params: { id: document.id } });
        }}
      />
    </Screen>
  );
}
