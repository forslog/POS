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
  if (!supabaseUrl || !publishableKey) {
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

    // Preserve the caller JWT. The database RPC independently verifies account_owner,
    // the active license and the one-organization constraint. No service-role key is used.
    const userClient = createClient(supabaseUrl, publishableKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: ownerMemberships, error: membershipError } = await userClient
      .from("customer_account_members")
      .select("account_id")
      .eq("user_id", authData.user.id)
      .eq("role", "account_owner")
      .eq("status", "active")
      .limit(2);

    if (membershipError) {
      console.error("Unable to resolve account owner membership:", membershipError.message);
      return json({ error: "Unable to resolve buyer account" }, 503);
    }
    if (!ownerMemberships || ownerMemberships.length !== 1) {
      return json({ error: ownerMemberships?.length ? "Multiple buyer accounts require support" : "Account Owner access required" }, 403);
    }

    const { data, error } = await userClient.rpc("pos_create_account_organization", {
      p_account_id: ownerMemberships[0].account_id,
      p_organization_name: organizationName,
    });
    if (error) {
      const denied = error.code === "42501" || /account_owner_required|active_account_license_required/.test(error.message);
      const conflict = /customer_account_organization_archived_restore_required|organizations_one_per_customer_account/.test(error.message);
      return json(
        { error: denied ? "Active Account Owner and license required" : conflict ? "The single organization already exists or needs restoration" : "Organization bootstrap failed" },
        denied ? 403 : conflict ? 409 : 400,
      );
    }

    return json({ ok: true, result: data });
  } catch (error) {
    console.error("Organization bootstrap failed:", error);
    return json({ error: "Unexpected bootstrap error" }, 500);
  }
});
