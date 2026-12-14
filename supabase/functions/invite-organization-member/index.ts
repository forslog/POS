import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);

  const authorization = request.headers.get("Authorization");
  if (!authorization) return jsonResponse({ error: "authentication_required" }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return jsonResponse({ error: "invitation_service_not_configured" }, 500);
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return jsonResponse({ error: "invalid_request_body" }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!email || typeof body.organization_id !== "string" || typeof body.idempotency_key !== "string") {
    return jsonResponse({ error: "invalid_invitation_request" }, 400);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: invitation, error: invitationError } = await userClient.rpc(
    "pos_create_organization_invitation",
    {
      p_request: {
        organization_id: body.organization_id,
        email,
        role: body.role,
        store_ids: body.store_ids,
        max_discount_bps: body.max_discount_bps,
        max_refund_minor: body.max_refund_minor,
        idempotency_key: body.idempotency_key,
      },
    },
  );

  if (invitationError || !invitation || typeof invitation.token !== "string") {
    return jsonResponse({
      error: invitationError?.message || "invitation_creation_failed",
      code: invitationError?.code || "INVITATION_CREATE_FAILED",
    }, 400);
  }

  const appUrl = Deno.env.get("APP_URL") || "https://forslog.github.io/POS/";
  const inviteUrl = new URL(appUrl);
  inviteUrl.searchParams.set("invite", invitation.token);
  const redirectTo = inviteUrl.toString();

  const { error: emailError } = await adminClient.auth.admin.inviteUserByEmail(email, {
    redirectTo,
  });

  if (!emailError) {
    return jsonResponse({
      invitation_id: invitation.invitation_id,
      email,
      invite_url: redirectTo,
      auth_action_link: null,
      delivery_status: "email_sent",
      expires_at: invitation.expires_at,
    });
  }

  let authActionLink: string | null = null;
  const isExistingUser = /already registered|already exists|user exists/i.test(emailError.message || "");
  const linkTypes = isExistingUser ? ["magiclink", "invite"] : ["invite", "magiclink"];
  for (const type of linkTypes) {
    const { data, error } = await adminClient.auth.admin.generateLink({
      type: type as "magiclink" | "invite",
      email,
      options: { redirectTo },
    });
    if (!error && typeof data?.properties?.action_link === "string") {
      authActionLink = data.properties.action_link;
      break;
    }
  }

  return jsonResponse({
    invitation_id: invitation.invitation_id,
    email,
    invite_url: redirectTo,
    auth_action_link: authActionLink,
    delivery_status: "manual_link",
    expires_at: invitation.expires_at,
    delivery_error: "email_delivery_unavailable",
  });
});
