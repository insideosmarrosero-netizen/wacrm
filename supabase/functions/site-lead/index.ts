// Recibe los formularios de los sitios de EBIA y los guarda en ebia CRM:
// crea o actualiza el contacto por número de WhatsApp, le pone etiquetas,
// deja una nota con todo lo que llenó la persona y, para que entre al
// flujo de seguimiento, crea una tarea "Atender" para el asesor que recibe
// las derivaciones y avisa a todo el equipo en Notificaciones.
import { createClient } from "npm:@supabase/supabase-js@2";

const ACCOUNT_ID = "65dd4ebf-03d5-4a58-aaf4-be2a19669f6a";
const OWNER_USER_ID = "5e80adb9-e2d5-43eb-b297-867a8a8b0ebc";
const TAG_SITIO = "b553e52d-8f89-4f5d-bac9-e83968a14c52";
const TAG_ASTRA = "9da69399-15f4-4289-af0f-bcb3427cbd82";
const ALLOWED = new Set([
  "https://ebiaus.com",
  "https://www.ebiaus.com",
  "https://nuevo.ebiaus.com",
  "https://astra.ebiaus.com",
]);

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

function cors(origin: string | null) {
  return {
    "Access-Control-Allow-Origin": origin && ALLOWED.has(origin) ? origin : "https://nuevo.ebiaus.com",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, accept",
    "Vary": "Origin",
  };
}

function json(status: number, body: unknown, origin: string | null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...cors(origin) },
  });
}

const s = (v: unknown, max = 200) =>
  typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max) : "";

// Ecuador por defecto: 099 999 9999 -> +593999999999
function normalizePhone(raw: string): string | null {
  let d = raw.replace(/\D/g, "");
  if (raw.trim().startsWith("00")) d = d.slice(2);
  if (d.length === 10 && d.startsWith("0")) d = "593" + d.slice(1);
  else if (d.length === 9 && d.startsWith("9")) d = "593" + d;
  if (d.length < 10 || d.length > 15) return null;
  return "+" + d;
}

/** Tarea + avisos. Nunca hace fallar el registro de la solicitud. */
async function followUp(args: {
  contactId: string;
  nombre: string;
  institucion: string;
  linea: string;
  ciudad: string;
  esAstra: boolean;
  notas: string;
}) {
  try {
    const { data: cfg } = await db
      .from("ai_configs")
      .select("handoff_agent_id")
      .eq("account_id", ACCOUNT_ID)
      .limit(1)
      .maybeSingle();
    const assignee = (cfg?.handoff_agent_id as string | null) ?? null;
    const quien = args.institucion ? `${args.nombre} (${args.institucion})` : args.nombre;
    const titulo = args.esAstra ? `Coordinar demo ASTRA: ${quien}` : `Atender solicitud web: ${quien}`;

    const { error: taskErr } = await db.from("ops_tasks").insert({
      account_id: ACCOUNT_ID,
      type: "atencion",
      title: titulo.slice(0, 200),
      notes: args.notas,
      due_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      status: "pendiente",
      assignee_id: assignee,
      created_by: OWNER_USER_ID,
      contact_id: args.contactId,
    });
    if (taskErr) console.error("site-lead task", taskErr.message);

    const { data: members } = await db
      .from("profiles")
      .select("user_id")
      .eq("account_id", ACCOUNT_ID)
      .in("account_role", ["owner", "admin", "agent"]);
    const body = [args.institucion, args.linea, args.ciudad].filter(Boolean).join(" · ") || null;
    const rows = (members ?? []).map((m) => ({
      account_id: ACCOUNT_ID,
      user_id: m.user_id as string,
      type: "site_lead",
      contact_id: args.contactId,
      title: (args.esAstra ? `Nueva solicitud de demo ASTRA: ${args.nombre}` : `Nueva solicitud del sitio web: ${args.nombre}`).slice(0, 200),
      body,
      link: "/tareas",
    }));
    if (rows.length) {
      const { error: nErr } = await db.from("notifications").insert(rows);
      if (nErr) console.error("site-lead notifications", nErr.message);
    }
  } catch (err) {
    console.error("site-lead follow-up", err);
  }
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
  if (req.method !== "POST") return json(405, { ok: false, error: "method" }, origin);
  if (origin && !ALLOWED.has(origin)) return json(403, { ok: false, error: "origin" }, origin);

  let b: Record<string, unknown>;
  try {
    b = await req.json();
  } catch {
    return json(400, { ok: false, error: "json" }, origin);
  }
  // Trampa para bots: si el campo oculto viene lleno, fingimos éxito.
  if (s(b.website)) return json(200, { ok: true }, origin);

  const nombre = s(b.nombre, 120);
  const correo = s(b.correo, 160).toLowerCase();
  const phone = normalizePhone(s(b.whatsapp, 40));
  const institucion = s(b.institucion, 160);
  const origen = s(b.origen, 20) || "sitio";
  if (!nombre) return json(400, { ok: false, error: "nombre" }, origin);
  if (!phone) return json(400, { ok: false, error: "whatsapp" }, origin);
  if (correo && !/^\S+@\S+\.\S+$/.test(correo)) return json(400, { ok: false, error: "correo" }, origin);

  const digits = phone.slice(1);
  const { data: found, error: findErr } = await db
    .from("contacts")
    .select("id, name, email, company")
    .eq("account_id", ACCOUNT_ID)
    .eq("phone_normalized", digits)
    .maybeSingle();
  if (findErr) return json(500, { ok: false, error: "db" }, origin);

  let contactId: string;
  if (found) {
    contactId = found.id;
    // Límite simple: máximo 3 envíos por contacto cada 10 minutos.
    const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { count } = await db
      .from("contact_notes")
      .select("id", { count: "exact", head: true })
      .eq("contact_id", contactId)
      .like("note_text", "Formulario web%")
      .gte("created_at", since);
    if ((count ?? 0) >= 3) return json(429, { ok: false, error: "rate" }, origin);
    const patch: Record<string, string> = {};
    if (!found.name && nombre) patch.name = nombre;
    if (!found.email && correo) patch.email = correo;
    if (!found.company && institucion) patch.company = institucion;
    if (Object.keys(patch).length) await db.from("contacts").update(patch).eq("id", contactId);
  } else {
    const { data: created, error: insErr } = await db
      .from("contacts")
      .insert({
        account_id: ACCOUNT_ID,
        user_id: OWNER_USER_ID,
        phone,
        name: nombre,
        email: correo || null,
        company: institucion || null,
      })
      .select("id")
      .single();
    if (insErr || !created) return json(500, { ok: false, error: "db" }, origin);
    contactId = created.id;
  }

  const tags = [TAG_SITIO];
  const linea = s(b.linea, 60);
  const esAstra = origen === "astra" || /astra/i.test(linea);
  if (esAstra) tags.push(TAG_ASTRA);
  const { data: have } = await db.from("contact_tags").select("tag_id").eq("contact_id", contactId);
  const existing = new Set((have ?? []).map((r) => r.tag_id));
  const toAdd = tags.filter((t) => !existing.has(t)).map((tag_id) => ({ contact_id: contactId, tag_id }));
  if (toAdd.length) await db.from("contact_tags").insert(toAdd);

  const ciudad = s(b.ciudad, 80);
  const lines = [
    `Formulario web · ${origen === "astra" ? "Solicitud de demo ASTRA (astra.ebiaus.com)" : origen === "nuevo" ? "Contacto (nuevo.ebiaus.com)" : "Sitio web"}`,
    `Nombre: ${nombre}`,
    correo && `Correo: ${correo}`,
    `WhatsApp: ${phone}`,
    institucion && `Institución: ${institucion}`,
    s(b.tipo, 80) && `Tipo: ${s(b.tipo, 80)}`,
    ciudad && `Ciudad: ${ciudad}`,
    linea && `Línea de interés: ${linea}`,
    s(b.mensaje, 2000) && `Mensaje: ${s(b.mensaje, 2000)}`,
    s(b.pagina, 200) && `Página: ${s(b.pagina, 200)}`,
    ...["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"]
      .filter((k) => s(b[k], 120))
      .map((k) => `${k}: ${s(b[k], 120)}`),
  ].filter(Boolean) as string[];
  const notas = lines.join("\n");

  await db.from("contact_notes").insert({
    account_id: ACCOUNT_ID,
    user_id: OWNER_USER_ID,
    contact_id: contactId,
    note_text: notas,
  });

  await followUp({ contactId, nombre, institucion, linea, ciudad, esAstra, notas });

  return json(200, { ok: true }, origin);
});
