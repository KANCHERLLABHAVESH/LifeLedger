# Database schema

The initial migration is `supabase/migrations/20261212000100_initial_schema.sql`. All application records use UUID primary keys, UTC `timestamptz` audit columns, foreign keys, indexes for user/date access, and constraints for statuses, monetary values, dates, and supported file types.

| Table | Purpose | Relationships |
| --- | --- | --- |
| `profiles` | Private user profile | `id` references `auth.users.id`, cascading on user deletion |
| `documents` | Invoice/receipt metadata | `user_id` references Auth user; unique `(id,user_id)` supports owner-safe child references |
| `products` | Products found on documents | Optional document uses composite `(document_id,user_id)` FK; deleting source document clears that reference |
| `warranties` | Warranty dates and status | Product and optional document use composite owner-aware FKs; product deletion cascades; unique `(id,user_id)` is the target of `notification_logs`' composite FK |
| `notification_preferences` | Per-user reminder choices | One row per user; created with profile at Auth signup |
| `notification_logs` | Scheduled/sent reminder history | Warranty and user composite FK prevents cross-owner association; written only by backend jobs |
| `device_tokens` | Push delivery endpoints | Belongs to one Auth user; unique `(user_id, device_token)` so one device can be registered by more than one account |

`handle_new_user` creates a profile and default notification preferences. It is a `SECURITY DEFINER` trigger with an empty search path and fully qualified table names. Update triggers maintain `updated_at` for mutable rows.

Allowed document MIME types: JPEG, PNG, WebP, HEIC (iPhone photos) and PDF, enforced by a CHECK constraint, by the bucket and by the client.

`supabase/seed.sql` is intentionally empty: realistic app records depend on authenticated users and should not be seeded as shared rows.
