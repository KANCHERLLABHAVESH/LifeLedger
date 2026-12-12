import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import DocumentEditor from '../../components/document-editor';
import type { DocumentRecord } from '@/lib/supabase/services/documents';

export default function NewDocumentScreen() {
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: '#f5f7f3' }}>
      <DocumentEditor
        onCancel={() => router.back()}
        onSaved={(document: DocumentRecord) => {
          router.replace({ pathname: '/(app)/document/[id]', params: { id: document.id } });
        }}
      />
    </SafeAreaView>
  );
}
