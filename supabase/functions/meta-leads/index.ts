// Meta lead intake for Garg Leads.
// - GET  ?hub.mode=subscribe&hub.verify_token=…&hub.challenge=…  Meta checks the callback URL.
// - POST from Meta (object "page", field "leadgen"): fetch each lead from the Graph API with the Page's
//   token and add it (lead_from_meta skips a lead already added, so repeats are harmless).
// - POST ?key=<intake key> with plain JSON {name, phone, email, city, requirement, campaign, meta_id}:
//   for Make.com or any other tool that forwards leads.
// - POST {action:"connect", token} with an admin's sign-in: stores the Page token(s) from a Meta
//   system-user token and subscribes each Page to lead events.
// Settings live in public.app_secrets; every delivery is written to public.meta_log.
import { createClient } from "jsr:@supabase/supabase-js@2";

const GRAPH = "https://graph.facebook.com/v23.0";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

async function secret(key: string) {
  const { data } = await db.from("app_secrets").select("value").eq("key", key).maybeSingle();
  return data?.value as string | undefined;
}
async function setSecret(key: string, value: string) {
  await db.from("app_secrets").upsert({ key, value });
}
async function log(ok: boolean, detail: string, lead_id: number | null = null) {
  await db.from("meta_log").insert({ ok, detail: detail.slice(0, 1000), lead_id });
}
async function addLead(r: Record<string, string | null>) {
  const { data, error } = await db.rpc("lead_from_meta", {
    p_meta_id: r.meta_id ?? null, p_name: r.name ?? null, p_phone: r.phone ?? null, p_email: r.email ?? null,
    p_city: r.city ?? null, p_requirement: r.requirement ?? null, p_campaign: r.campaign ?? null, p_created: r.created ?? null,
  });
  if (error) throw new Error(error.message);
  return data as number;
}

// Meta's field names → lead columns; every other answer goes into "Looking for".
function fromFieldData(fd: { name: string; values: string[] }[]) {
  const get = (...n: string[]) => fd.find((f) => n.includes(f.name.toLowerCase()))?.values?.join(", ") ?? "";
  const known = new Set(["full_name", "first_name", "last_name", "phone_number", "phone", "email", "city"]);
  const name = get("full_name") || [get("first_name"), get("last_name")].filter(Boolean).join(" ");
  const extra = fd.filter((f) => !known.has(f.name.toLowerCase()))
    .map((f) => `${f.name.replace(/_/g, " ").replace(/\?$/, "")}: ${f.values.join(", ")}`).join("; ");
  return { name, phone: get("phone_number", "phone"), email: get("email") || null, city: get("city") || null, requirement: extra || null };
}

async function fetchLead(leadId: string, pageId: string) {
  const token = (await secret(`meta_page_token:${pageId}`)) ?? (await secret("meta_page_token"));
  if (!token) throw new Error(`No token saved for Page ${pageId}. Connect Meta again on the Team screen.`);
  let res = await fetch(`${GRAPH}/${leadId}?fields=created_time,field_data,ad_name,campaign_name,form_id,platform&access_token=${encodeURIComponent(token)}`);
  if (!res.ok) res = await fetch(`${GRAPH}/${leadId}?fields=created_time,field_data,form_id&access_token=${encodeURIComponent(token)}`);
  const body = await res.json();
  if (!res.ok) throw new Error(`Meta refused lead ${leadId}: ${body?.error?.message ?? res.status}`);
  let campaign = body.ad_name || body.campaign_name || null;
  if (!campaign && body.form_id) {
    const f = await fetch(`${GRAPH}/${body.form_id}?fields=name&access_token=${encodeURIComponent(token)}`).then((r) => r.json()).catch(() => ({}));
    campaign = f?.name ?? null;
  }
  return { meta_id: leadId, created: body.created_time ?? null, campaign, ...fromFieldData(body.field_data ?? []) };
}

async function validSignature(req: Request, raw: string) {
  const appSecret = await secret("meta_app_secret");
  if (!appSecret) return true;                      // not set up: accept (lead ids are still fetched from Meta itself)
  const sig = req.headers.get("x-hub-signature-256") ?? "";
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  const hex = "sha256=" + [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
  return sig === hex;
}

async function connect(req: Request, token: string) {
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: who } = await db.auth.getUser(jwt);
  const email = who?.user?.email?.toLowerCase();
  const { data: me } = email ? await db.from("staff").select("role, active").eq("email", email).maybeSingle() : { data: null };
  if (!me || !me.active || me.role !== "admin") return json({ error: "Only an admin can connect Meta." }, 403);
  if (!token) return json({ error: "Paste the token from Meta first." }, 400);
  // A system-user or user token lists its Pages; a Page token is itself a Page.
  let pages: { id: string; name: string; access_token: string }[] = [];
  const acc = await fetch(`${GRAPH}/me/accounts?fields=id,name,access_token&limit=100&access_token=${encodeURIComponent(token)}`).then((r) => r.json());
  if (Array.isArray(acc?.data) && acc.data.length) pages = acc.data;
  else {
    const meRes = await fetch(`${GRAPH}/me?fields=id,name&access_token=${encodeURIComponent(token)}`).then((r) => r.json());
    if (!meRes?.id) return json({ error: `Meta did not accept the token: ${meRes?.error?.message ?? acc?.error?.message ?? "unknown error"}` }, 400);
    if (acc?.error) pages = [{ id: meRes.id, name: meRes.name, access_token: token }];   // a Page token
  }
  if (!pages.length) return json({ error: "This token has no Facebook Page. Give the system user the Page as an asset, then make a new token." }, 400);
  const done: string[] = [], failed: string[] = [];
  for (const p of pages) {
    const sub = await fetch(`${GRAPH}/${p.id}/subscribed_apps`, { method: "POST", body: new URLSearchParams({ subscribed_fields: "leadgen", access_token: p.access_token }) }).then((r) => r.json());
    if (sub?.success) { await setSecret(`meta_page_token:${p.id}`, p.access_token); done.push(p.name); }
    else failed.push(`${p.name}: ${sub?.error?.message ?? "could not subscribe"}`);
  }
  await setSecret("meta_pages", JSON.stringify(pages.filter((p) => done.includes(p.name)).map((p) => ({ id: p.id, name: p.name }))));
  await log(done.length > 0, `Connected ${done.join(", ") || "no Page"}${failed.length ? "; failed: " + failed.join("; ") : ""}`);
  return json({ ok: done.length > 0, pages: done, failed });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const url = new URL(req.url);

  if (req.method === "GET") {
    const ok = url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === (await secret("meta_verify_token"));
    return ok ? new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 }) : new Response("Forbidden", { status: 403 });
  }
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const raw = await req.text();
  let body: any = {};
  try { body = JSON.parse(raw || "{}"); } catch { return json({ error: "Not JSON" }, 400); }

  if (body.action === "connect") return connect(req, String(body.token ?? "").trim());

  // A forwarding tool (Make.com etc.) with the intake key
  const key = url.searchParams.get("key");
  if (key) {
    if (key !== (await secret("intake_key"))) return json({ error: "Wrong key" }, 403);
    const rows = Array.isArray(body) ? body : [body];
    const ids: number[] = [];
    for (const r of rows) {
      try {
        const name = r.name || r.full_name || [r.first_name, r.last_name].filter(Boolean).join(" ");
        const id = await addLead({ meta_id: r.meta_id ?? r.leadgen_id ?? r.id ?? null, name, phone: String(r.phone ?? r.phone_number ?? "").replace(/^p:/, ""),
          email: r.email ?? null, city: r.city ?? null, requirement: r.requirement ?? null, campaign: r.campaign ?? r.ad_name ?? r.form_name ?? null, created: r.created ?? r.created_time ?? null });
        ids.push(id); await log(true, `Lead from forwarder: ${name}`, id);
      } catch (e) { await log(false, `Forwarder lead failed: ${(e as Error).message}`); }
    }
    return json({ ok: true, ids });
  }

  // Meta webhook
  if (body.object !== "page") return json({ ok: true });
  if (!(await validSignature(req, raw))) { await log(false, "Webhook with a wrong signature ignored"); return new Response("Bad signature", { status: 403 }); }
  for (const entry of body.entry ?? []) {
    for (const ch of entry.changes ?? []) {
      if (ch.field !== "leadgen") continue;
      const v = ch.value ?? {};
      try {
        const lead = await fetchLead(String(v.leadgen_id), String(v.page_id ?? entry.id));
        const id = await addLead(lead);
        await log(true, `Meta lead: ${lead.name || lead.phone} (${lead.campaign ?? "form " + (v.form_id ?? "")})`, id);
      } catch (e) {
        await log(false, (e as Error).message);
      }
    }
  }
  return json({ ok: true });
});
