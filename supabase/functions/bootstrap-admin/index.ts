// One-time admin bootstrap. Server-to-server only: no CORS headers, no browser access.
// All decisions live in lib/admin/bootstrap.ts (unit-tested); this file only wires Deno to it.
// Deno resolves npm: specifiers in Supabase Edge Runtime (not the Expo/Node resolver).
// eslint-disable-next-line import/no-unresolved
import { createClient } from 'npm:@supabase/supabase-js@2';
import { supabaseServerEnvironment } from '../_shared/server-environment.ts';
import { handleAdminBootstrap } from '../../../lib/admin/bootstrap.ts';

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

Deno.serve(async (request) => {
  const environment = supabaseServerEnvironment();
  const result = await handleAdminBootstrap(
    { method: request.method, header: (name) => request.headers.get(name) },
    {
      read: (name) => Deno.env.get(name),
      callBootstrap: async (email) => {
        if (!environment) return { data: null, error: new Error('not configured') };
        const admin = createClient(environment.url, environment.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
        return admin.rpc('bootstrap_admin', { p_email: email });
      },
      // Fixed event names only: never the email, secret or request headers.
      log: (event) => console.log(event),
    },
  );
  return json(result.body, result.status);
});
