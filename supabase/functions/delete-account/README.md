# delete-account

Permanently deletes the **calling** user's LifeLedger account. Not deployed by this change.

## What it does

1. Verifies the caller's Supabase session. The user id is taken from the verified token, never from the request body.
2. Requires the body `{ "confirmation": "DELETE" }`.
3. Removes every object under `<user-id>/` in the private `lifeledger-documents` bucket. This covers documents, product images and the profile photo.
4. Deletes the auth user with the service role. `profiles`, `documents`, `products`, `warranties`, `notification_preferences`, `notification_logs` and `device_tokens` all reference `auth.users` with `ON DELETE CASCADE`, so only that user's rows are removed.

Step 3 is safe to repeat. If step 4 fails after step 3, the files are already gone and the user can retry.

## Manual setup (not performed)

- Deploy with JWT verification **enabled** (the default). Do not add it to the `verify_jwt: false` list.
- No extra secrets are needed. Supabase injects `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`.
- Test it first on a disposable account in a development project.
- Until it is deployed, the app shows "Account deletion is not available yet" and deletes nothing.

## Not covered

- Backups and point-in-time recovery snapshots in Supabase still contain the data until they expire.
- Email confirmation of the deletion and a grace period are not implemented.
