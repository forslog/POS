import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return json({ error: "Authentication required" }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const publishableKey =
    Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ??
    Deno.env.get("SUPABASE_ANON_KEY") ??
    "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

  if (!supabaseUrl || !publishableKey || !serviceRoleKey) {
    console.error("Missing required Supabase function environment variables.");
    return json({ error: "Bootstrap service is not configured" }, 503);
  }

  try {
    const token = authorization.slice("Bearer ".length).trim();
    const authClient = createClient(supabaseUrl, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(token);

    if (authError || !authData.user) {
      return json({ error: "Invalid or expired session" }, 401);
    }

    const rawBody = await req.text();
    if (rawBody.length > 4096) return json({ error: "Request body too large" }, 413);

    let body: { organizationName?: unknown };
    try {
      body = JSON.parse(rawBody) as { organizationName?: unknown };
    } catch {
      return json({ error: "Invalid JSON body" }, 400);
    }

    const organizationName =
      typeof body.organizationName === "string" ? body.organizationName.trim() : "";
    if (organizationName.length < 2 || organizationName.length > 120) {
      return json({ error: "Organization name must contain 2 to 120 characters" }, 400);
    }

    const metadata = authData.user.user_metadata ?? {};
    const displayName =
      (typeof metadata.full_name === "string" && metadata.full_name.trim()) ||
      (typeof metadata.name === "string" && metadata.name.trim()) ||
      authData.user.email?.split("@")[0] ||
      "Owner";

    // The caller identity comes exclusively from the verified Supabase Auth user.
    // The service-role client is kept inside this Edge Function and is never returned.
    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await adminClient.rpc("bootstrap_organization", {
      p_auth_user_id: authData.user.id,
      p_organization_name: organizationName,
      p_display_name: displayName,
    });

    if (error) {
      const duplicate = error.message.includes("active_membership_already_exists");
      return json(
        { error: duplicate ? "This account already belongs to an active organization" : "Organization bootstrap failed" },
        duplicate ? 409 : 400,
      );
    }

    return json({ ok: true, result: data });
  } catch (error) {
    console.error("Organization bootstrap failed:", error);
    return json({ error: "Unexpected bootstrap error" }, 500);
  }
});
