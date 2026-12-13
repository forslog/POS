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
  if (!supabaseUrl || !publishableKey) return json({ error: "Demo import service is not configured" }, 503);

  try {
    const rawBody = await req.text();
    if (rawBody.length > 300_000) return json({ error: "Request body too large" }, 413);

    const token = authorization.slice("Bearer ".length).trim();
    const client = createClient(supabaseUrl, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: "Bearer " + token } },
    });

    const { data: authData, error: authError } = await client.auth.getUser(token);
    if (authError || !authData.user) return json({ error: "Invalid or expired session" }, 401);

    let body: { organizationId?: unknown; idempotencyKey?: unknown; products?: unknown };
    try { body = JSON.parse(rawBody) as typeof body; }
    catch { return json({ error: "Invalid JSON body" }, 400); }

    const organizationId = typeof body.organizationId === "string" ? body.organizationId : "";
    const idempotencyKey = typeof body.idempotencyKey === "string" ? body.idempotencyKey : "";
    const products = Array.isArray(body.products) ? body.products : null;

    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(organizationId)) {
      return json({ error: "Invalid organization identifier" }, 400);
    }
    if (!/^demo-import:[0-9a-f-]{36}$/i.test(idempotencyKey)) return json({ error: "Invalid import idempotency key" }, 400);
    if (!products || products.length < 1 || products.length > 50) return json({ error: "Select between 1 and 50 products" }, 400);

    const normalized = products.map((item) => {
      if (!item || typeof item !== "object") throw new Error("Invalid product record");
      const value = item as Record<string, unknown>;
      const sourceUrl = typeof value.sourceUrl === "string" ? value.sourceUrl : "";
      const name = typeof value.name === "string" ? value.name.trim() : "";
      const sourceId = typeof value.sourceId === "string" ? value.sourceId.slice(0, 160).trim() : "";
      const mbbAnchor = sourceUrl.match(/^https:\/\/(www\.)?mbb-dz\.com\/#product-([A-Z0-9-]+)$/i);
      const allowedSourceUrl =
        /^https:\/\/(www\.)?cad-dz\.com\/produits\/plomberie\/[^?#\s]*$/i.test(sourceUrl) ||
        /^https:\/\/(www\.)?energical\.com\/fr\/produit\/[^?#\s]*$/i.test(sourceUrl) ||
        /^https:\/\/(www\.)?mbb-dz\.com\/\d{4}\/\d{2}\/[^?#\s]*\.html$/i.test(sourceUrl) ||
        Boolean(mbbAnchor && sourceId && sourceId.toUpperCase() === mbbAnchor[2].toUpperCase());
      if (!allowedSourceUrl || name.length < 3 || name.length > 240) {
        throw new Error("Invalid source URL or product name");
      }
      return {
        sourceUrl,
        sourceId: sourceId || null,
        name,
        description: typeof value.description === "string" ? value.description.slice(0, 4000) : null,
        brand: typeof value.brand === "string" ? value.brand.slice(0, 120) : null,
        manufacturerReference: typeof value.manufacturerReference === "string" ? value.manufacturerReference.slice(0, 120) : null,
        barcode: typeof value.barcode === "string" ? value.barcode.slice(0, 32) : null,
        imageUrl: typeof value.imageUrl === "string" ? value.imageUrl : null,
        sourcePrice: typeof value.sourcePrice === "number" && Number.isFinite(value.sourcePrice) && value.sourcePrice >= 0 ? value.sourcePrice : null,
        sourceCurrency: typeof value.sourceCurrency === "string" ? value.sourceCurrency.slice(0, 3) : null,
        category: "Plomberie / sanitaire",
        unit: "pièce",
      };
    });

    const { data, error } = await client.rpc("pos_import_demo_products", {
      p_request: {
        organization_id: organizationId,
        idempotency_key: idempotencyKey,
        products: normalized,
      },
    });

    if (error) {
      const message = error.message || "";
      const status = message.includes("permission_denied") ? 403
        : message.includes("idempotency_key_payload_conflict") ? 409
        : message.includes("invalid_") ? 400 : 400;
      return json({ error: status === 403 ? "Owner or Admin permission required" : "Demo products could not be imported", code: message.slice(0, 100) }, status);
    }

    return json({ ok: true, result: data });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Unexpected demo import error" }, 400);
  }
});
