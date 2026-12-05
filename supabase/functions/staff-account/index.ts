// Accounts for Garg Leads.
// - signup: someone an admin has put on the staff list sets their own password the first time.
//   Accounts are confirmed straight away, so nobody has to open an email link.
// - reset: an admin sets a new password for someone on the list (forgotten passwords).
import { createClient } from "jsr:@supabase/supabase-js@2";

const url = Deno.env.get("SUPABASE_URL")!;
const db = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

async function findUser(email: string) {
  for (let page = 1; page < 50; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const u = data.users.find((x) => x.email?.toLowerCase() === email);
    if (u || data.users.length < 1000) return u ?? null;
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const { action, email, password } = await req.json().catch(() => ({}));
  const addr = String(email ?? "").trim().toLowerCase();
  if (!addr || String(password ?? "").length < 8) return reply({ error: "Enter the email and a password of at least 8 characters." }, 400);

  const { data: person } = await db.from("staff").select("full_name, active").eq("email", addr).maybeSingle();

  if (action === "signup") {
    if (!person || !person.active) return reply({ error: "This email is not on the team list yet. Ask your admin to add you." }, 403);
    const { error } = await db.auth.admin.createUser({ email: addr, password, email_confirm: true, user_metadata: { full_name: person.full_name } });
    if (error) {
      const taken = /already|registered|exists/i.test(error.message);
      return reply({ error: taken ? "You already have a password. Use Sign in, or ask your admin to set a new one." : error.message }, taken ? 409 : 500);
    }
    return reply({ ok: true });
  }

  if (action === "reset") {
    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: caller } = await db.auth.getUser(token);
    const callerEmail = caller?.user?.email?.toLowerCase();
    if (!callerEmail) return reply({ error: "Please sign in again." }, 401);
    const { data: admin } = await db.from("staff").select("role, active").eq("email", callerEmail).maybeSingle();
    if (!admin || !admin.active || admin.role !== "admin") return reply({ error: "Only an admin can set passwords." }, 403);
    if (!person) return reply({ error: "This email is not on the team list." }, 404);
    const u = await findUser(addr);
    if (!u) {
      const { error } = await db.auth.admin.createUser({ email: addr, password, email_confirm: true, user_metadata: { full_name: person.full_name } });
      if (error) return reply({ error: error.message }, 500);
      return reply({ ok: true, created: true });
    }
    const { error } = await db.auth.admin.updateUserById(u.id, { password });
    if (error) return reply({ error: error.message }, 500);
    return reply({ ok: true });
  }
  return reply({ error: "Unknown action." }, 400);
});
