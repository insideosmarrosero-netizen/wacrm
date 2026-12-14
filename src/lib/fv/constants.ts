/**
 * Módulo de Farmacovigilancia (SGFV) de EBIA.
 *
 * Catálogos y etiquetas compartidos por las pantallas del módulo. Los
 * valores coinciden con los CHECK de supabase/migrations/062_farmacovigilancia.sql:
 * si cambias uno, cambia el otro.
 *
 * El módulo es regulatorio y solo existe en español (Ecuador / ARCSA), por
 * eso no pasa por next-intl.
 */
import { BRAND } from "@/lib/brand";

/** El módulo solo se muestra en el CRM de EBIA. */
export const FV_ENABLED = BRAND.id === "ebia";

export type Option = { value: string; label: string };

const opts = (o: Record<string, string>): Option[] =>
  Object.entries(o).map(([value, label]) => ({ value, label }));

export const STATUS_LABEL: Record<string, string> = {
  nuevo: "Nuevo",
  pendiente_informacion: "Pendiente de información",
  en_evaluacion: "En evaluación",
  notificacion_pendiente: "Reportable · notificación pendiente",
  no_reportable: "No reportable",
  notificado: "Notificado a ARCSA",
  en_seguimiento: "En seguimiento",
  cerrado: "Cerrado",
  anulado: "Anulado",
};

export const STATUS_TONE: Record<string, string> = {
  nuevo: "border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  pendiente_informacion: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  en_evaluacion: "border-primary/40 bg-primary/10 text-primary",
  notificacion_pendiente: "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300",
  no_reportable: "border-border bg-muted text-foreground",
  notificado: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  en_seguimiento: "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300",
  cerrado: "border-border bg-card text-muted-foreground",
  anulado: "border-border bg-card text-muted-foreground line-through",
};

export const CHANNELS = opts({
  correo: "Correo institucional",
  formulario: "Formulario oficial",
  telefono: "Atención telefónica",
  presencial: "Atención presencial",
  web: "Página web",
  whatsapp: "WhatsApp",
  comercial: "Personal comercial",
  servicio_tecnico: "Servicio técnico",
  servicio_cliente: "Servicio al cliente",
  fabricante: "Comunicación del fabricante",
  autoridad_sanitaria: "Autoridad sanitaria",
  otro: "Otro",
});

export const SEX = opts({ F: "Femenino", M: "Masculino", desconocido: "Desconocido" });

export const EVENT_TYPES = opts({
  ram: "Reacción adversa (RAM)",
  error_medicacion: "Error de medicación (EM)",
  falla_terapeutica: "Falla terapéutica (FT)",
  esavi: "ESAVI",
  otro: "Otro evento adverso",
});

export const INITIAL_SEVERITY = opts({
  por_determinar: "Por determinar",
  grave: "Grave",
  no_grave: "No grave",
});

export const SERIOUSNESS = opts({ grave: "Grave", no_grave: "No grave" });

export const SEVERITY = opts({ leve: "Leve", moderada: "Moderada", grave: "Grave" });

export const SERIOUSNESS_CRITERIA = opts({
  muerte: "Produjo la muerte",
  amenaza_vida: "Amenazó la vida",
  hospitalizacion: "Requirió o prolongó hospitalización",
  incapacidad: "Incapacidad permanente o sustancial",
  anomalia_congenita: "Anomalía congénita",
  proceso_maligno: "Proceso maligno",
  medicamente_importante: "Otra condición médicamente importante",
});

export const OUTCOMES = opts({
  recuperado: "Recuperado",
  en_recuperacion: "En recuperación",
  no_recuperado: "No recuperado",
  recuperado_con_secuelas: "Recuperado con secuelas",
  muerte: "Muerte",
  desconocido: "Desconocido",
});

export const EXPECTEDNESS = opts({
  esperado: "Esperado (descrito en el prospecto)",
  no_esperado: "No esperado",
});

export const CAUSALITY = opts({
  cierta: "Cierta / definida",
  probable: "Probable",
  posible: "Posible",
  improbable: "Improbable",
  condicional: "Condicional / no clasificada",
  inclasificable: "Inclasificable",
});

export const DRUG_CODING = opts({ atc: "ATC (OMS)", whodrug: "WHODrug (OMS)" });

export const BENEFIT_RISK = opts({
  sin_cambio: "Sin cambio",
  requiere_revision: "Requiere revisión",
});

export const REPORT_DECISION = opts({
  si: "Sí, corresponde reportar",
  no: "No corresponde reportar",
  consulta: "Requiere consulta técnica",
});

export const OFFICIAL_CHANNELS = opts({
  tarjeta_amarilla: "Tarjeta Amarilla",
  arcsa_med: "ARCSA MED",
  e_reporting_industry: "E-reporting Industry",
  otro: "Otro mecanismo oficial vigente",
});

export const REPORT_TYPES = opts({
  inicial: "Inicial",
  complementaria: "Complementaria",
  seguimiento: "Seguimiento",
});

export const REPORT_STATUS = opts({
  enviado: "Enviado",
  observado: "Observado por ARCSA",
  complementacion: "Complementación solicitada",
});

export const FOLLOWUP_MEDIUM = opts({
  telefono: "Teléfono",
  correo: "Correo",
  whatsapp: "WhatsApp",
  presencial: "Presencial",
  oficio: "Oficio",
  otro: "Otro",
});

export const FOLLOWUP_COUNTERPART = opts({
  notificador: "Notificador",
  paciente: "Paciente",
  fabricante: "Fabricante",
  arcsa: "ARCSA",
  interno: "Interno",
  otro: "Otro",
});

export const FINAL_BENEFIT_RISK = opts({
  sin_cambio: "Sin cambio",
  senal: "Señal detectada",
  escalamiento: "Escalamiento",
});

export const CAPA = opts({ no_aplica: "No aplica", abierta: "Abierta", cerrada: "Cerrada" });

export const TASK_KIND: Record<string, string> = {
  confirmacion_recepcion: "Confirmación de recepción",
  informacion_faltante: "Información faltante",
  regulatoria: "Regulatoria",
  consulta_tecnica: "Consulta técnica",
  seguimiento: "Seguimiento",
  beneficio_riesgo: "Beneficio-riesgo",
  otra: "Otra",
};

export const ATTACHMENT_KINDS = opts({
  reporte_original: "Reporte original",
  evidencia: "Evidencia",
  comunicacion: "Comunicación",
  investigacion: "Investigación",
  evidencia_notificacion: "Evidencia de notificación a ARCSA",
  cierre: "Cierre",
  otro: "Otro",
});

export const FV_ROLES = opts({
  rfv: "Responsable de Farmacovigilancia",
  suplente: "Responsable suplente",
  tecnico: "Responsable técnico / evaluador",
  consulta: "Consulta (solo lectura)",
});

export const COMPLIANCE_STATUS = opts({
  pendiente: "Pendiente",
  completo: "Completo",
  no_disponible: "No disponible",
  no_aplica: "No aplica",
});

export const CRITERION_LABEL: Record<string, string> = {
  critico: "Crítico",
  mayor: "Mayor",
  menor: "Menor",
  informativo: "Informativo",
};

export function labelOf(list: Option[], value: string | null | undefined): string {
  if (!value) return "—";
  return list.find((o) => o.value === value)?.label ?? value;
}
