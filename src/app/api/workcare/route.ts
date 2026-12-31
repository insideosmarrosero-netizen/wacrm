import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { smtpConfig } from "@/lib/cotizaciones/mail";
import { PROSPECT_BRAND } from "@/lib/operaciones/prospectos-marca";
import { checkRateLimit, RATE_LIMITS, rateLimitResponse } from "@/lib/rate-limit";
import { TEMPLATES, workcareEmail, type EmailKind } from "@/lib/workcare/mensajes";
import { digits, EMAIL_RE } from "@/lib/workcare/modelo";
import { loadSettings, optOut, optOutUrl, recordPermission, sendEmail, stopLead } from "@/lib/workcare/motor";
import { checkIsPublic, clockSeen, loadPanel } from "@/lib/workcare/panel";

/**
 * Workcare page (Salud Digna). GET: any member. POST: `settings`, `test` and
 * `drafts` for an admin; `permission`, `stop` and `retry` for the team. Nothing
 * here writes to a company: that is the clock's job, and only when it is on.
 */
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const NOT_HERE = "Este módulo no está disponible en este CRM.";
const NO_TABLES = "Falta aplicar la migración 086 en la base de datos.";

export async function GET() {
  try {
    const { supabase, accountId } = await requireRole("viewer");
    if (!PROSPECT_BRAND.company) return bad(NOT_HERE, 404);
    const panel = await loadPanel(supabase, accountId);
    return panel ? NextResponse.json(panel) : bad(NO_TABLES, 409);
  } catch (err) {
    return toErrorResponse(err);
  }
}

const ADMIN = new Set(["settings", "test", "drafts"]);
const EXAMPLE = {
  code: "ejemplo",
  level: "camino" as const,
  points: [
    { area: "Salud", name: "Evaluaciones médicas", answer: "no" as const, step: "Programa las que faltan, empezando por los puestos de mayor riesgo." },
    { area: "Seguridad", name: "Matriz de riesgos", answer: "parte" as const, step: "Actualízala con los puestos nuevos." },
    { area: "Gestión", name: "Capacitaciones", answer: "nose" as const, step: "Reúne los registros de este año." },
  ],
};

export async function POST(request: Request) {
  try {
    const b = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const action = String(b?.action ?? "");
    const { supabase, accountId, userId } = await requireRole(ADMIN.has(action) ? "admin" : "agent");
    if (!PROSPECT_BRAND.company) return bad(NOT_HERE, 404);
    const limit = checkRateLimit(`workcare:${userId}`, RATE_LIMITS.whatsappAdmin);
    if (!limit.success) return rateLimitResponse(limit);
    const db = supabaseAdmin();
    const s = await loadSettings(db, accountId);
    if (!s) return bad(NO_TABLES, 409);
    const done = () => NextResponse.json({ ok: true });

    if (action === "settings") {
      const mode = b!.mode;
      if (mode !== "apagado" && mode !== "prueba" && mode !== "activo") return bad("Elige un estado.");
      const email = String(b!.testEmail ?? "").trim().toLowerCase();
      const phone = digits(String(b!.testPhone ?? ""));
      if (email && !EMAIL_RE.test(email)) return bad("El correo de prueba no es válido.");
      if (phone && (phone.length < 10 || phone.length > 15 || phone.startsWith("0"))) return bad("Escribe el teléfono de prueba con el código del país, por ejemplo +593 99 999 9999.");
      if (mode !== "apagado") {
        if (!smtpConfig()) return bad("Falta configurar el correo de salida en el servidor.");
        if (mode === "prueba" && !email && !phone) return bad("Para probar, escribe tu correo o tu teléfono.");
        if (mode === "activo") {
          if (!clockSeen(s.last_tick)) return bad("El reloj que mueve los envíos no pasó en los últimos cinco minutos.");
          if (!(await checkIsPublic())) return bad("La página del diagnóstico todavía no está publicada.");
        }
      }
      const { error } = await db.from("workcare_settings").upsert(
        {
          account_id: accountId,
          mode,
          test_email: email || null,
          test_phone: phone || null,
          // Only what arrives from now on takes part.
          active_since: mode === s.mode ? s.active_since : mode === "apagado" ? null : new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        { onConflict: "account_id" },
      );
      if (error) throw new Error(error.message);
      return done();
    }

    if (action === "test") {
      if (!smtpConfig()) return bad("Falta configurar el correo de salida en el servidor.");
      if (!s.test_email) return bad("Guarda primero tu correo de prueba.");
      const vars = { name: "Ana", company: "Empresa de Ejemplo", optOut: optOutUrl("ejemplo"), check: EXAMPLE };
      for (const kind of ["primer_contacto", "invitacion", "resultado", "seguimiento"] as EmailKind[]) {
        const mail = workcareEmail(kind, vars);
        try {
          await sendEmail(s.test_email, { ...mail, subject: `[Prueba] ${mail.subject}` }, null);
        } catch (err) {
          console.error("[workcare] test", err);
          return bad(`El correo no salió: ${String((err as Error)?.message ?? err).slice(0, 200)}`, 502);
        }
      }
      return done();
    }

    if (action === "drafts") {
      // Saved in the CRM only: sending them to Meta stays a separate step in Settings.
      const { data: saved, error } = await db.from("message_templates").select("name").eq("account_id", accountId).eq("language", "es").in("name", TEMPLATES.map((t) => t.name));
      if (error) throw new Error(error.message);
      const have = new Set((saved ?? []).map((r) => r.name as string));
      const missing = TEMPLATES.filter((t) => !have.has(t.name));
      if (missing.length) {
        const { error: e } = await db.from("message_templates").insert(
          missing.map(({ image, ...t }) => ({
            ...t,
            account_id: accountId,
            user_id: userId,
            status: "DRAFT",
            header_type: image ? "image" : null,
            header_media_url: image ? new URL(`/workcare/${image}`, optOutUrl("x")).href : null,
          })),
        );
        if (e) throw new Error(e.message);
      }
      return NextResponse.json({ ok: true, created: missing.length });
    }

    if (action === "retry") {
      // Removing the claim lets the next tick send it, if it is still due.
      const { data, error } = await db.from("workcare_messages").delete().eq("account_id", accountId).eq("id", String(b!.id ?? "")).in("status", ["error", "omitido"]).select("id");
      if (error) throw new Error(error.message);
      return data?.length ? done() : bad("Ese mensaje ya no se puede reintentar.", 409);
    }

    if (action === "stop" || action === "permission") {
      const { data: c, error } = await supabase.from("contacts").select("id, email, phone").eq("account_id", accountId).eq("id", String(b!.contactId ?? "")).maybeSingle();
      if (error) throw new Error(error.message);
      if (!c) return bad("No encontramos ese contacto.", 404);
      if (action === "stop") {
        await stopLead(db, accountId, c.id, "El equipo ya está en contacto");
        return done();
      }
      const who = { contactId: c.id as string, email: c.email as string | null, phone: c.phone as string | null };
      const detail = String(b!.detail ?? "").trim();
      if (b!.granted === false) {
        await optOut(db, accountId, who, "equipo", { detail: detail || "Lo pidió al equipo", by: userId });
        return done();
      }
      if (!detail) return bad("Escribe cuándo y cómo dio la autorización.");
      await recordPermission(db, accountId, who, ["informe", "informacion"], true, "equipo", { detail, by: userId });
      const { data: tag } = await db.from("tags").select("id").eq("account_id", accountId).eq("name", "No contactar").maybeSingle();
      if (tag) await db.from("contact_tags").delete().eq("contact_id", c.id).eq("tag_id", tag.id);
      return done();
    }
    return bad("Acción desconocida.");
  } catch (err) {
    return toErrorResponse(err);
  }
}
