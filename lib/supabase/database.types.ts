export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

type Relationship<Name extends string, Columns extends string[], Relation extends string, ReferencedColumns extends string[]> = {
  foreignKeyName: Name;
  columns: Columns;
  isOneToOne: boolean;
  referencedRelation: Relation;
  referencedColumns: ReferencedColumns;
};

type Table<Row, Insert, Update, Relations extends Relationship<string, string[], string, string[]>[] = []> = {
  Row: Row;
  Insert: Insert;
  Update: Update;
  Relationships: Relations;
};

export type DateFormatPreference = 'system' | 'dd/mm/yyyy' | 'mm/dd/yyyy' | 'yyyy-mm-dd';
type Profile = { id: string; full_name: string | null; email: string | null; avatar_url: string | null; preferred_currency: string | null; date_format: DateFormatPreference; created_at: string; updated_at: string };
type DocumentType = 'invoice' | 'receipt' | 'warranty' | 'other';
type DocumentMimeType = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/heic' | 'application/pdf';
type ExtractionStatus = 'pending' | 'processing' | 'complete' | 'failed' | 'not_requested';
type AiExtractionStatus = 'not_requested' | 'processing' | 'review' | 'failed' | 'cancelled' | 'confirmed';
type Document = { id: string; user_id: string; title: string; document_type: DocumentType; storage_path: string; file_type: DocumentMimeType; seller_name: string | null; invoice_number: string | null; purchase_date: string | null; total_amount: number | null; notes: string | null; extraction_status: ExtractionStatus; extracted_text: string | null; extraction_error: string | null; extraction_started_at: string | null; extraction_completed_at: string | null; ai_extraction_status: AiExtractionStatus; ai_extraction_data: Json | null; ai_extraction_error: string | null; ai_extraction_started_at: string | null; ai_extraction_completed_at: string | null; ai_extraction_confirmed_at: string | null; created_at: string; updated_at: string };
type Product = { id: string; user_id: string; document_id: string | null; product_name: string; brand: string | null; model_number: string | null; serial_number: string | null; category: string | null; purchase_date: string | null; purchase_price: number | null; merchant_name: string | null; description: string | null; product_image_path: string | null; created_at: string; updated_at: string };
type WarrantyType = 'manufacturer' | 'extended' | 'additional';
type WarrantyDurationUnit = 'months' | 'years';
type Warranty = { id: string; user_id: string; product_id: string; document_id: string | null; warranty_duration_months: number | null; warranty_start_date: string | null; expiry_date: string | null; status: string; provider_name: string | null; warranty_type: WarrantyType | null; duration_unit: WarrantyDurationUnit; terms: string | null; notes: string | null; created_at: string; updated_at: string };
type NotificationChannel = 'in_app' | 'native_push' | 'web_push';
type NotificationPlatform = 'ios' | 'android' | 'web';
type NotificationPreference = { id: string; user_id: string; enabled: boolean; reminder_days: number[]; warranty_reminders_enabled: boolean; expired_follow_up_days: number | null; notification_channels: NotificationChannel[]; timezone: string | null; created_at: string; updated_at: string };
type NotificationReminderType = 'expiry_reminder' | 'expired_notice' | 'custom';
type NotificationStatus = 'scheduled' | 'processing' | 'sent' | 'failed' | 'cancelled';
type NotificationLog = { id: string; user_id: string; warranty_id: string; reminder_type: NotificationReminderType; scheduled_at: string; sent_at: string | null; status: NotificationStatus; reminder_key: string | null; warranty_expiry_date: string | null; title: string | null; body: string | null; channels: NotificationChannel[]; read_at: string | null; attempts: number; processing_started_at: string | null; next_attempt_at: string | null; last_error: string | null; provider_receipts: Json; provider_receipt_results: Json; receipt_check_at: string | null; receipt_check_attempts: number; delivered_device_ids: string[]; push_retry_device_ids: string[]; push_attempts: number; push_retry_at: string | null; created_at: string };
type DeviceToken = { id: string; user_id: string; device_token: string; platform: NotificationPlatform; created_at: string; updated_at: string };

type Optional<Row> = { [Key in keyof Row]?: Row[Key] };

export type Database = {
  public: {
    Tables: {
      profiles: Table<Profile,
        { id: string; full_name?: string | null; email?: string | null; avatar_url?: string | null; preferred_currency?: string | null; date_format?: DateFormatPreference; created_at?: string; updated_at?: string }, Optional<Profile>>;
      documents: Table<Document,
        { id?: string; user_id: string; title: string; document_type: DocumentType; storage_path: string; file_type: DocumentMimeType; seller_name?: string | null; invoice_number?: string | null; purchase_date?: string | null; total_amount?: number | null; notes?: string | null; extraction_status?: ExtractionStatus; extracted_text?: string | null; extraction_error?: string | null; extraction_started_at?: string | null; extraction_completed_at?: string | null; ai_extraction_status?: AiExtractionStatus; ai_extraction_data?: Json | null; ai_extraction_error?: string | null; ai_extraction_started_at?: string | null; ai_extraction_completed_at?: string | null; ai_extraction_confirmed_at?: string | null; created_at?: string; updated_at?: string }, Optional<Document>>;
      products: Table<Product,
        { id?: string; user_id: string; document_id?: string | null; product_name: string; brand?: string | null; model_number?: string | null; serial_number?: string | null; category?: string | null; purchase_date?: string | null; purchase_price?: number | null; merchant_name?: string | null; description?: string | null; product_image_path?: string | null; created_at?: string; updated_at?: string },
        Optional<Product>,
        [Relationship<'products_document_id_user_id_fkey', ['document_id', 'user_id'], 'documents', ['id', 'user_id']>]
      >;
      warranties: Table<Warranty,
        { id?: string; user_id: string; product_id: string; document_id?: string | null; warranty_duration_months?: number | null; warranty_start_date?: string | null; expiry_date?: string | null; status?: string; provider_name?: string | null; warranty_type?: WarrantyType | null; duration_unit?: WarrantyDurationUnit; terms?: string | null; notes?: string | null; created_at?: string; updated_at?: string },
        Optional<Warranty>,
        [
          Relationship<'warranties_product_id_user_id_fkey', ['product_id', 'user_id'], 'products', ['id', 'user_id']>,
          Relationship<'warranties_document_id_user_id_fkey', ['document_id', 'user_id'], 'documents', ['id', 'user_id']>
        ]
      >;
      notification_preferences: Table<NotificationPreference,
        { id?: string; user_id: string; enabled?: boolean; reminder_days?: number[]; warranty_reminders_enabled?: boolean; expired_follow_up_days?: number | null; notification_channels?: NotificationChannel[]; timezone?: string | null; created_at?: string; updated_at?: string }, Optional<NotificationPreference>>;
      notification_logs: Table<NotificationLog,
        { id?: string; user_id: string; warranty_id: string; reminder_type: NotificationReminderType; scheduled_at: string; sent_at?: string | null; status?: NotificationStatus; reminder_key?: string | null; warranty_expiry_date?: string | null; title?: string | null; body?: string | null; channels?: NotificationChannel[]; read_at?: string | null; attempts?: number; processing_started_at?: string | null; next_attempt_at?: string | null; last_error?: string | null; provider_receipts?: Json; receipt_check_at?: string | null; receipt_check_attempts?: number; delivered_device_ids?: string[]; push_retry_device_ids?: string[]; push_attempts?: number; push_retry_at?: string | null; created_at?: string },
        Partial<Omit<NotificationLog, 'id' | 'user_id' | 'warranty_id' | 'reminder_type' | 'scheduled_at' | 'created_at'>>,
        [Relationship<'notification_logs_warranty_id_user_id_fkey', ['warranty_id', 'user_id'], 'warranties', ['id', 'user_id']>]
      >;
      device_tokens: Table<DeviceToken,
        { id?: string; user_id: string; device_token: string; platform: NotificationPlatform; created_at?: string; updated_at?: string }, Optional<DeviceToken>>;
    };
    Views: Record<string, never>;
    Functions: {
      confirm_document_ai_extraction: { Args: { p_user_id: string; p_document_id: string; p_payload: Json }; Returns: Json };
      register_device_token: { Args: { p_token: string; p_platform: string }; Returns: undefined };
      remove_device_token: { Args: { p_token: string }; Returns: undefined };
      get_my_storage_usage: { Args: Record<string, never>; Returns: { object_count: number; total_bytes: number }[] };
      // Admin role system (migration 20261212001000). The admin grant function is server-only and deliberately not typed here.
      get_my_role: { Args: Record<string, never>; Returns: string };
      is_admin: { Args: Record<string, never>; Returns: boolean };
      // Web admin dashboard (migration 20261213000200). Each checks public.is_admin() on the server.
      admin_get_overview: { Args: Record<string, never>; Returns: Json };
      admin_list_users: { Args: { p_search?: string | null; p_limit?: number; p_offset?: number }; Returns: Json };
      admin_get_user: { Args: { p_user_id: string }; Returns: Json };
      admin_get_document_analytics: { Args: { p_days?: number }; Returns: Json };
      admin_get_ocr_analytics: { Args: Record<string, never>; Returns: Json };
      admin_get_warranty_analytics: { Args: Record<string, never>; Returns: Json };
      admin_get_system_activity: { Args: Record<string, never>; Returns: Json };
      admin_list_audit_log: { Args: { p_action?: string | null; p_outcome?: string | null; p_search?: string | null; p_from?: string | null; p_to?: string | null; p_limit?: number; p_offset?: number }; Returns: Json };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};

export type Tables<T extends keyof Database['public']['Tables']> = Database['public']['Tables'][T]['Row'];
