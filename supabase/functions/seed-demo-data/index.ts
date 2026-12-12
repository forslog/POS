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
  if (!authorization?.startsWith("Bearer ")) return json({ error: "Authentication required" }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const publishableKey = Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!supabaseUrl || !publishableKey || !serviceRoleKey) {
    console.error("Missing Supabase function environment variables.");
    return json({ error: "Demo seed service is not configured" }, 503);
  }

  try {
    const token = authorization.slice("Bearer ".length).trim();
    const authClient = createClient(supabaseUrl, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !authData.user) return json({ error: "Invalid or expired session" }, 401);

    const rawBody = await req.text();
    if (rawBody.length > 2048) return json({ error: "Request body too large" }, 413);
    let body: { organizationId?: unknown };
    try { body = JSON.parse(rawBody) as { organizationId?: unknown }; }
    catch { return json({ error: "Invalid JSON body" }, 400); }

    const organizationId = typeof body.organizationId === "string" ? body.organizationId : "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(organizationId)) {
      return json({ error: "Invalid organization identifier" }, 400);
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: membership, error: membershipError } = await adminClient
      .from("organization_members")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("firebase_uid", authData.user.id)
      .eq("is_active", true)
      .eq("status", "active")
      .in("role", ["owner", "admin"])
      .maybeSingle();

    if (membershipError) {
      console.error("Membership verification failed:", membershipError.message);
      return json({ error: "Could not verify organization permissions" }, 503);
    }
    if (!membership) return json({ error: "Owner or Admin permission required" }, 403);

    const { data, error } = await adminClient.rpc("seed_demo_catalog", {
      p_actor_uid: authData.user.id,
      p_organization_id: organizationId,
    });

    if (error) {
      if (error.message.includes("demo_catalog_already_seeded")) {
        return json({ error: "Demo catalog is already loaded for this organization" }, 409);
      }
      console.error("Demo catalog seed failed:", error.message);
      return json({ error: "Demo catalog could not be created" }, 400);
    }

    return json({ ok: true, result: data });
  } catch (error) {
    console.error("Demo catalog seed failed:", error);
    return json({ error: "Unexpected demo seed error" }, 500);
  }
});
