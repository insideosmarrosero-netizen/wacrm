import { supabaseAdmin } from "@/lib/automations/admin-client";
import { CALENDARS, SOURCES } from "@/lib/operaciones/integraciones";
import { runMakeScenario } from "@/lib/operaciones/meta-ads-server";
import { sendDemoEmail } from "./email";
import {
  DEMO_MINUTES,
  MIN_LEAD_MS,
  candidateSlots,
  freeSlots,
  humanDate,
  isAllDayRange,
  humanTime,
  isOfficialSlot,
  parseSlotCode,
  slotCode,
  type BookingRequest,
  type Interval,
} from "./slots";

/**
 * Server side of ASTRA PACS demo booking (EBIA).
 *
 * Availability = official slots (./slots.ts) minus timed events of both
 * EBIA Google calendars (read through the existing agenda scenario) minus
 * confirmed bookings in demo_bookings. Booking writes the row first (the
 * unique index on the slot settles races), then creates the Google event
 * with Meet through Make, then sends the ASTRA brand e-mail over SMTP.
 */
export const CREATE_EVENT_SCENARIO_ID = Number(process.env.MAKE_DEMO_CREATE_SCENARIO_ID || 7532457);
export const CANCEL_EVENT_SCENARIO_ID = Number(process.env.MAKE_DEMO_CANCEL_SCENARIO_ID || 7532460);

/** Working days of availability offered to the client. */
export const DEMO_BUSINESS_DAYS = 5;

type Db = ReturnType<typeof supabaseAdmin>;

export interface DemoBooking {
  id: string;
  account_id: string;
  contact_id: string | null;
  conversation_id: string | null;
  starts_at: string;
  ends_at: string;
  status: string;
  client_name: string | null;
  institution: string | null;
  email: string | null;
  google_event_id: string | null;
  meet_url: string | null;
  calendar_status: string;
  email_status: string;
}

async function calendarBusy(from: Date, to: Date): Promise<Interval[]> {
  const out: Interval[] = [];
  for (const cal of CALENDARS) {
    const r = await runMakeScenario(SOURCES.agenda.scenarioId, {
      calendar_id: cal.id,
      inicio: from.toISOString(),
      fin: to.toISOString(),
    });
    if (!r.ok) throw new Error(`No se pudo leer el calendario ${cal.label}: ${r.error}`);
    const list = Array.isArray(r.outputs?.eventos) ? (r.outputs!.eventos as Record<string, unknown>[]) : [];
    for (const e of list) {
      const s = String(e.inicio ?? "");
      const f = String(e.fin ?? "");
      if (!s || /^\d{4}-\d{2}-\d{2}$/.test(s)) continue; // all-day items do not block a slot
      if (String(e.estado ?? e.status ?? "") === "cancelled") continue;
      const start = new Date(s);
      const end = f ? new Date(f) : new Date(start.getTime() + 3_600_000);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue;
      if (isAllDayRange(start, end)) continue; // the agenda scenario returns all-day items as midnight-to-midnight
      out.push({ start, end });
    }
  }
  return out;
}

async function bookedBusy(db: Db, accountId: string, from: Date, to: Date): Promise<Interval[]> {
  const { data, error } = await db
    .from("demo_bookings")
    .select("starts_at, ends_at")
    .eq("account_id", accountId)
    .eq("status", "confirmada")
    .lt("starts_at", to.toISOString())
    .gt("ends_at", from.toISOString());
  if (error) throw error;
  return (data ?? []).map((b) => ({ start: new Date(b.starts_at as string), end: new Date(b.ends_at as string) }));
}

const cache = new Map<string, { at: number; slots: Date[] }>();
const CACHE_MS = 90_000;

/** Free demo slots for the next working days. Cached briefly unless `fresh`. */
export async function availableSlots(accountId: string, opts: { fresh?: boolean; now?: Date } = {}): Promise<Date[]> {
  const now = opts.now ?? new Date();
  const hit = cache.get(accountId);
  if (!opts.fresh && hit && now.getTime() - hit.at < CACHE_MS) {
    return hit.slots.filter((s) => s.getTime() - now.getTime() >= MIN_LEAD_MS);
  }
  const candidates = candidateSlots(now, DEMO_BUSINESS_DAYS);
  if (candidates.length === 0) return [];
  const from = candidates[0];
  const to = new Date(candidates[candidates.length - 1].getTime() + DEMO_MINUTES * 60_000);
  const db = supabaseAdmin();
  const [cal, booked] = await Promise.all([calendarBusy(from, to), bookedBusy(db, accountId, from, to)]);
  const slots = freeSlots(candidates, [...cal, ...booked]);
  cache.set(accountId, { at: now.getTime(), slots });
  return slots;
}

export type BookResult =
  | { ok: true; booking: DemoBooking; start: Date; emailSent: boolean }
  | { ok: false; reason: "slot_invalid" | "slot_taken" | "calendar_error" | "error"; message: string; alternatives?: Date[] };

export interface BookArgs {
  accountId: string;
  /** auth.users id the side records (notes, deal, tag) are written as. */
  actorUserId: string;
  contactId: string | null;
  conversationId: string | null;
  request: BookingRequest;
  phone?: string | null;
  source: "ia" | "manual";
  notes?: string | null;
}

export async function bookDemo(args: BookArgs): Promise<BookResult> {
  const db = supabaseAdmin();
  const start = parseSlotCode(args.request.inicio);
  const now = new Date();
  if (!start || !isOfficialSlot(start) || start.getTime() - now.getTime() < MIN_LEAD_MS) {
    return { ok: false, reason: "slot_invalid", message: "Ese horario no está entre los disponibles." };
  }

  let free: Date[];
  try {
    free = await availableSlots(args.accountId, { fresh: true, now });
  } catch (err) {
    console.error("[demos] availability failed", err);
    return { ok: false, reason: "calendar_error", message: "No se pudo revisar la agenda." };
  }
  if (!free.some((s) => s.getTime() === start.getTime())) {
    return { ok: false, reason: "slot_taken", message: "Ese horario ya no está libre.", alternatives: free };
  }

  const end = new Date(start.getTime() + DEMO_MINUTES * 60_000);
  const { data: row, error: insErr } = await db
    .from("demo_bookings")
    .insert({
      account_id: args.accountId,
      contact_id: args.contactId,
      conversation_id: args.conversationId,
      starts_at: start.toISOString(),
      ends_at: end.toISOString(),
      client_name: args.request.nombre,
      institution: args.request.institucion,
      email: args.request.correo,
      phone: args.phone ?? null,
      source: args.source,
      notes: args.notes ?? null,
      created_by: args.actorUserId,
    })
    .select("*")
    .single();
  if (insErr || !row) {
    if ((insErr as { code?: string } | null)?.code === "23505") {
      cache.delete(args.accountId);
      return { ok: false, reason: "slot_taken", message: "Ese horario se acaba de ocupar.", alternatives: free.filter((s) => s.getTime() !== start.getTime()) };
    }
    console.error("[demos] insert failed", insErr);
    return { ok: false, reason: "error", message: "No se pudo guardar la reserva." };
  }
  cache.delete(args.accountId);
  let booking = row as DemoBooking;

  // Google event + Meet (internal guests only; the client gets the brand e-mail).
  const ev = await runMakeScenario(CREATE_EVENT_SCENARIO_ID, {
    clave: booking.id,
    inicio: start.toISOString(),
    fin: end.toISOString(),
    titulo: `ASTRA PACS · Demo virtual | ${args.request.institucion}`.slice(0, 200),
    descripcion: [
      `Demo virtual de ASTRA PACS con ${args.request.nombre} (${args.request.institucion}).`,
      `Correo: ${args.request.correo}`,
      args.phone ? `WhatsApp: ${args.phone}` : "",
      `Agendada por ${args.source === "ia" ? "el agente IA por WhatsApp" : "un asesor"} desde el CRM.`,
      "El cliente recibe el correo de marca ASTRA con el enlace de Meet; no se le envía invitación de Google.",
    ]
      .filter(Boolean)
      .join("\n"),
    correo_cliente: args.request.correo,
  });
  const meet = ev.ok ? String(ev.outputs?.meet_url ?? "") : "";
  if (!ev.ok || !/^https:\/\/meet\.google\.com\//.test(meet)) {
    const msg = ev.ok ? "Google no devolvió enlace de Meet." : ev.error;
    console.error("[demos] calendar create failed", msg);
    await db
      .from("demo_bookings")
      .update({ status: "cancelada", calendar_status: "error", calendar_error: msg, cancelled_at: new Date().toISOString() })
      .eq("id", booking.id);
    return { ok: false, reason: "calendar_error", message: "No se pudo crear la reunión en Google Calendar." };
  }
  const { data: updated } = await db
    .from("demo_bookings")
    .update({
      google_event_id: String(ev.outputs?.google_event_id ?? "") || null,
      meet_url: meet,
      calendar_event_url: String(ev.outputs?.calendar_event_url ?? "") || null,
      calendar_status: "creado",
    })
    .eq("id", booking.id)
    .select("*")
    .single();
  if (updated) booking = updated as DemoBooking;

  await recordOnContact(db, args, booking, start).catch((err) => console.warn("[demos] contact side effects failed", err));
  const emailSent = await deliverDemoEmail(booking.id);
  return { ok: true, booking, start, emailSent };
}

/** Sends (or re-sends) the brand e-mail of a booking. Never throws. */
export async function deliverDemoEmail(bookingId: string, opts: { force?: boolean } = {}): Promise<boolean> {
  const db = supabaseAdmin();
  const allowed = opts.force ? ["pendiente", "error", "enviado"] : ["pendiente", "error"];
  const { data: claimed } = await db
    .from("demo_bookings")
    .update({ email_status: "enviando", email_error: null })
    .eq("id", bookingId)
    .eq("status", "confirmada")
    .in("email_status", allowed)
    .select("account_id, contact_id, deal_id, email, client_name, institution, starts_at, meet_url")
    .maybeSingle();
  if (!claimed) return false;
  if (!claimed.email || !claimed.meet_url) {
    await db.from("demo_bookings").update({ email_status: "sin_correo" }).eq("id", bookingId);
    return false;
  }
  try {
    await sendDemoEmail({
      to: claimed.email as string,
      nombre: (claimed.client_name as string) || "",
      institucion: (claimed.institution as string) || "",
      start: new Date(claimed.starts_at as string),
      meetUrl: claimed.meet_url as string,
    });
    await db.from("demo_bookings").update({ email_status: "enviado", email_sent_at: new Date().toISOString() }).eq("id", bookingId);
    // Visible next to the other ASTRA stage e-mails (best-effort).
    await db
      .from("astra_email_log")
      .upsert(
        {
          account_id: claimed.account_id,
          kind: "demo_confirmada",
          dedupe_key: `demo_confirmada:${bookingId}`,
          contact_id: claimed.contact_id,
          deal_id: claimed.deal_id,
          demo_booking_id: bookingId,
          to_email: claimed.email,
          status: "enviado",
          sent_at: new Date().toISOString(),
        },
        { onConflict: "account_id,dedupe_key" },
      )
      .then(({ error }) => error && console.warn("[demos] log", error.message));
    return true;
  } catch (err) {
    console.error("[demos] e-mail failed", err);
    await db
      .from("demo_bookings")
      .update({ email_status: "error", email_error: String((err as Error)?.message ?? err).slice(0, 500) })
      .eq("id", bookingId);
    return false;
  }
}

/** Cancels a confirmed booking and removes its Google event. */
export async function cancelDemo(accountId: string, bookingId: string): Promise<{ ok: boolean; error?: string }> {
  const db = supabaseAdmin();
  const { data: b } = await db
    .from("demo_bookings")
    .select("id, status, google_event_id")
    .eq("id", bookingId)
    .eq("account_id", accountId)
    .maybeSingle();
  if (!b) return { ok: false, error: "Reserva no encontrada." };
  if (b.status !== "confirmada") return { ok: false, error: "La reserva ya no está confirmada." };
  let calendarStatus = "cancelado";
  if (b.google_event_id) {
    const r = await runMakeScenario(CANCEL_EVENT_SCENARIO_ID, { google_event_id: b.google_event_id });
    if (!r.ok || r.outputs?.cancelado !== true) calendarStatus = "error";
  }
  await db
    .from("demo_bookings")
    .update({ status: "cancelada", cancelled_at: new Date().toISOString(), calendar_status: calendarStatus })
    .eq("id", bookingId);
  cache.delete(accountId);
  return calendarStatus === "error"
    ? { ok: true, error: "La reserva se canceló, pero el evento de Google no se pudo borrar: bórralo a mano." }
    : { ok: true };
}

const ASTRA_TAG = "Demo ASTRA";

async function recordOnContact(db: Db, args: BookArgs, booking: DemoBooking, start: Date) {
  if (!args.contactId) return;
  const { data: contact } = await db
    .from("contacts")
    .select("id, name, email, company")
    .eq("id", args.contactId)
    .eq("account_id", args.accountId)
    .maybeSingle();
  if (!contact) return;

  const patch: Record<string, string> = {};
  if (!contact.email) patch.email = args.request.correo;
  if (!contact.company) patch.company = args.request.institucion;
  if (!contact.name || /^\+?\d[\d\s-]+$/.test(String(contact.name))) patch.name = args.request.nombre;
  if (Object.keys(patch).length) await db.from("contacts").update(patch).eq("id", contact.id);

  // Tag "Demo ASTRA" (reuses the tag the site form already uses).
  let { data: tag } = await db.from("tags").select("id").eq("account_id", args.accountId).eq("name", ASTRA_TAG).maybeSingle();
  if (!tag) {
    const ins = await db
      .from("tags")
      .insert({ account_id: args.accountId, user_id: args.actorUserId, name: ASTRA_TAG, color: "#6516F7" })
      .select("id")
      .single();
    tag = ins.data;
  }
  if (tag) {
    const { data: has } = await db.from("contact_tags").select("id").eq("contact_id", contact.id).eq("tag_id", tag.id).maybeSingle();
    if (!has) await db.from("contact_tags").insert({ contact_id: contact.id, tag_id: tag.id });
  }

  await db.from("contact_notes").insert({
    account_id: args.accountId,
    contact_id: contact.id,
    user_id: args.actorUserId,
    note_text: `📅 Demo ASTRA PACS agendada ${args.source === "ia" ? "por el agente IA" : "desde el CRM"}: ${humanDate(start)} ${humanTime(start)} (Ecuador). ${args.request.nombre} · ${args.request.institucion} · ${args.request.correo}. Meet: ${booking.meet_url}`,
  });

  // Deal in the ASTRA PACS pipeline, stage "Diagnóstico", unless the contact already has an open one there.
  const { data: pipeline } = await db
    .from("pipelines")
    .select("id")
    .eq("account_id", args.accountId)
    .ilike("name", "%ASTRA%")
    .limit(1)
    .maybeSingle();
  if (!pipeline) return;
  const { data: open } = await db
    .from("deals")
    .select("id")
    .eq("contact_id", contact.id)
    .eq("pipeline_id", pipeline.id)
    .eq("status", "open")
    .limit(1)
    .maybeSingle();
  let dealId = open?.id as string | undefined;
  if (!dealId) {
    const { data: stages } = await db
      .from("pipeline_stages")
      .select("id, name, position")
      .eq("pipeline_id", pipeline.id)
      .order("position");
    const stage = (stages ?? []).find((s) => /diagn/i.test(String(s.name))) ?? (stages ?? [])[0];
    if (!stage) return;
    const { data: deal } = await db
      .from("deals")
      .insert({
        account_id: args.accountId,
        user_id: args.actorUserId,
        pipeline_id: pipeline.id,
        stage_id: stage.id,
        contact_id: contact.id,
        conversation_id: args.conversationId,
        title: `ASTRA PACS · ${args.request.institucion}`.slice(0, 200),
        notes: `Demo virtual: ${humanDate(start)} ${humanTime(start)} (Ecuador).`,
      })
      .select("id")
      .single();
    dealId = deal?.id;
  }
  if (dealId) await db.from("demo_bookings").update({ deal_id: dealId }).eq("id", booking.id);
}

/** WhatsApp text sent after a booking attempt by the agent. */
export function bookingReplyText(r: BookResult, req: BookingRequest): string {
  if (r.ok) {
    const lines = [
      `¡Listo, ${req.nombre}! Tu demostración virtual de ASTRA PACS quedó agendada para el ${humanDate(r.start)} a las ${humanTime(r.start)} (hora de Ecuador).`,
      "",
      `Enlace de Google Meet: ${r.booking.meet_url}`,
      "",
      r.emailSent
        ? `Te enviamos la confirmación a ${req.correo}, con la opción de agregarla a tu calendario. Te acompañarán Osmar Rosero y Deborah Casanova.`
        : "Te acompañarán Osmar Rosero y Deborah Casanova. En breve te hacemos llegar también la confirmación por correo.",
    ];
    return lines.join("\n");
  }
  if (r.reason === "slot_taken" || r.reason === "slot_invalid") {
    const alt = (r.alternatives ?? []).slice(0, 4).map((s) => `• ${humanDate(s)}, ${humanTime(s)}`);
    return alt.length
      ? `Ese horario ya no está disponible 🙏 Estos sí están libres (hora de Ecuador):\n${alt.join("\n")}\n¿Cuál te queda mejor?`
      : "Ese horario ya no está disponible y por ahora no veo otros libres. Un asesor te escribirá para coordinar la demo.";
  }
  return "Tuve un inconveniente al confirmar la demo. Un asesor te escribirá en breve para dejarla agendada.";
}

export { slotCode };
