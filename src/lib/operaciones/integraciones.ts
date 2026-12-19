/**
 * Read-only sources of the centro de operaciones, each one an on-demand
 * Make scenario that already exists in EBIA's Make team. The CRM server
 * runs them with MAKE_API_TOKEN; the browser never sees the token or the
 * scenario ids, only the source keys below.
 */
export const SOURCES = {
  agenda: { scenarioId: 7147644, label: "Agenda" },
  correo_recibidos: { scenarioId: 7160503, label: "Correo recibido" },
  correo_enviados: { scenarioId: 7160504, label: "Correo enviado" },
  meta_campanas: { scenarioId: 7161126, label: "Campañas de Meta" },
  meta_kpis: { scenarioId: 7162039, label: "Indicadores de Meta (30 días)" },
  drive: { scenarioId: 7162085, label: "Documentos de Drive" },
} as const;

export type SourceKey = keyof typeof SOURCES;

export function isSourceKey(v: string | null): v is SourceKey {
  return !!v && Object.prototype.hasOwnProperty.call(SOURCES, v);
}

/** Calendars the agenda scenario accepts (its own filter allows only these). */
export const CALENDARS = [
  { id: "ebiaaustro@gmail.com", label: "EBIA general" },
  {
    id: "9c1bbfda5a3a4a03e2b1b29f50a5816eb9b5309a0189e02eae29722bed9a16c0@group.calendar.google.com",
    label: "Reuniones comerciales",
  },
] as const;

export function isCalendarId(v: string | null): boolean {
  return CALENDARS.some((c) => c.id === v);
}

/** RFC3339 window for the agenda: from the start of today, `days` ahead. */
export function agendaWindow(now: Date, days: number): { inicio: string; fin: string } {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start.getTime() + days * 86_400_000);
  return { inicio: start.toISOString(), fin: end.toISOString() };
}

/** Decodes the HTML entities IMAP subjects arrive with ("Invitaci&oacute;n"). */
export function decodeEntities(s: string): string {
  const named: Record<string, string> = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
    aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú",
    Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú",
    ntilde: "ñ", Ntilde: "Ñ", uuml: "ü", Uuml: "Ü", iquest: "¿", iexcl: "¡",
  };
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === "#") {
      const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return named[code] ?? m;
  });
}

/** Strips tags from an HTML description, keeping line breaks. */
export function htmlToText(s: string | null | undefined): string {
  if (!s) return "";
  return decodeEntities(s.replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n").replace(/<[^>]*>/g, ""))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Only http(s) links from a source are ever rendered as links. */
export function safeUrl(u: unknown): string | null {
  if (typeof u !== "string") return null;
  try {
    const url = new URL(u);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}
