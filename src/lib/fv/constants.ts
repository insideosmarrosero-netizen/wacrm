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
  evaluacion_completada: "Evaluación completada",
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
  evaluacion_completada: "border-violet-500/40 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  en_investigacion: "border-primary/40 bg-primary/10 text-primary",
  canalizado: "border-border bg-card text-muted-foreground",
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
  sin_cambio: "No se identifica cambio",
  requiere_revision: "Requiere revisión",
  posible_senal: "Posible señal",
  escalamiento: "Requiere escalamiento (PFV-007)",
});

export const CHALLENGE = opts({
  positiva: "Positiva",
  negativa: "Negativa",
  no_aplica: "No aplica",
  desconocida: "Desconocida",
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

// ------------------------------------------------------------
// Submódulos del SGFV y del SGTV
// ------------------------------------------------------------
export type SgSystem = "fv" | "tv";

export const SYSTEM_NAME: Record<SgSystem, string> = {
  fv: "Farmacovigilancia",
  tv: "Tecnovigilancia",
};

export const RESPONSIBLE_LABEL: Record<SgSystem, string> = {
  fv: "Responsable de Farmacovigilancia",
  tv: "Responsable de Tecnovigilancia",
};

export const COMMERCIAL_STATUS = opts({
  registrado: "Registrado (sin importar)",
  importado: "Importado",
  comercializado: "Comercializado",
  suspendido: "Suspendido",
  discontinuado: "Discontinuado",
});

export const PSUR_STATUS = opts({
  planificado: "Planificado",
  en_elaboracion: "En elaboración",
  en_revision: "En revisión",
  aprobado: "Aprobado",
  presentado: "Presentado a ARCSA",
  no_aplica: "No aplica (ACT-FV-003)",
});

export const BR_ORIGIN = opts({
  caso_individual: "Caso individual",
  tendencia: "Tendencia",
  psur: "PSUR/PBRER",
  alerta_regulatoria: "Alerta regulatoria",
  fabricante: "Información del fabricante",
  literatura: "Literatura",
  ficha_tecnica: "Cambio de ficha técnica",
  medida_internacional: "Medida regulatoria internacional",
  senal: "Señal",
  requerimiento_arcsa: "Requerimiento de ARCSA",
});

export const BR_CLASSIFICATION = opts({
  sin_cambio: "Sin cambio relevante",
  vigilancia_reforzada: "Requiere vigilancia reforzada",
  posible_senal: "Posible señal",
  cambio_relevante: "Cambio relevante beneficio-riesgo",
  medida_minimizacion: "Requiere medida adicional de minimización",
  comunicacion_inmediata: "Requiere comunicación inmediata a ARCSA",
});

export const BR_STATUS = opts({
  abierta: "Abierta",
  evaluada: "Evaluada",
  comunicada: "Comunicada a ARCSA",
  cerrada: "Cerrada",
});

export const AUDIT_STATUS = opts({
  planificada: "Planificada",
  en_ejecucion: "En ejecución",
  informe_emitido: "Informe emitido",
  cerrada: "Cerrada",
  cancelada: "Cancelada",
});

export const FINDING_CLASS = opts({
  nc_critica: "No conformidad crítica",
  nc_mayor: "No conformidad mayor",
  nc_menor: "No conformidad menor",
  observacion: "Observación",
  oportunidad_mejora: "Oportunidad de mejora",
});

export const FINDING_STATUS = opts({ abierto: "Abierto", en_tratamiento: "En tratamiento", cerrado: "Cerrado" });

export const CAPA_SOURCE = opts({
  hallazgo: "Hallazgo de auditoría",
  caso: "Caso",
  beneficio_riesgo: "Beneficio-riesgo",
  alerta: "Alerta / acción de campo",
  otro: "Otro",
});

export const CAPA_STATUS = opts({
  abierta: "Abierta",
  implementada: "Implementada · verificar eficacia",
  cerrada: "Cerrada (eficacia verificada)",
  cancelada: "Cancelada",
});

export const TRAINING_KIND = opts({
  capacitacion: "Capacitación programada",
  induccion: "Inducción de personal nuevo",
  refuerzo: "Refuerzo",
  extraordinaria: "Extraordinaria",
});

export const TRAINING_MODALITY = opts({
  presencial: "Presencial",
  virtual: "Virtual",
  taller: "Taller",
  autoformacion: "Autoformación",
  externa: "Capacitación externa",
});

export const TRAINING_STATUS = opts({ planificada: "Planificada", ejecutada: "Ejecutada", cancelada: "Cancelada" });

export const DOC_TYPE = opts({
  manual: "Manual",
  politica: "Política",
  procedimiento: "Procedimiento",
  formulario: "Formulario",
  registro: "Registro",
  plan: "Plan",
  acta: "Acta",
  evidencia: "Evidencia",
  otro: "Otro",
});

export const DOC_STATUS = opts({
  por_cargar: "Por cargar",
  borrador: "Borrador",
  vigente: "Vigente",
  obsoleto: "Obsoleto",
});

// ------------------------------------------------------------
// Tecnovigilancia (PTV-001 a PTV-003)
// ------------------------------------------------------------
export const TV_STATUS_LABEL: Record<string, string> = {
  nuevo: "Nuevo · evaluación inicial",
  en_investigacion: "En investigación",
  notificacion_pendiente: "Reportable · notificación pendiente",
  no_reportable: "No reportable",
  notificado: "Notificado a ARCSA",
  en_seguimiento: "En seguimiento",
  canalizado: "Canalizado a calidad / servicio técnico",
  cerrado: "Cerrado",
  anulado: "Anulado",
};

export const TV_CHANNELS = opts({
  correo: "Correo institucional",
  telefono: "Teléfono",
  presencial: "Atención presencial",
  web: "Página web",
  whatsapp: "WhatsApp",
  comercial: "Personal comercial",
  servicio_tecnico: "Servicio técnico / posventa",
  servicio_cliente: "Servicio al cliente",
  fabricante: "Fabricante",
  titular: "Titular de registro sanitario",
  establecimiento: "Establecimiento de salud",
  profesional: "Profesional de la salud",
  paciente_usuario: "Paciente o usuario",
  autoridad_sanitaria: "Autoridad sanitaria",
  otro: "Otro tercero",
});

export const TV_ORIGIN = opts({
  cliente: "Cliente",
  establecimiento: "Establecimiento de salud",
  usuario: "Usuario",
  interno: "Personal interno",
  fabricante: "Fabricante",
  autoridad: "Autoridad",
  otro: "Otra fuente",
});

export const TV_EVENT_KIND = opts({
  evento_adverso: "Evento adverso",
  mal_funcionamiento: "Mal funcionamiento",
  queja_tecnica: "Queja técnica",
  error_uso: "Error de uso",
  instalacion: "Problema de instalación",
  mantenimiento: "Problema de mantenimiento",
  etiquetado: "Etiquetado",
  software: "Software",
  accesorio: "Accesorio",
});

export const TV_CONSEQUENCE = opts({
  sin_dano: "Sin daño",
  dano_temporal: "Daño temporal",
  deterioro_grave: "Deterioro grave",
  muerte: "Muerte",
  amenaza_salud_publica: "Amenaza grave para la salud pública",
  desconocida: "Consecuencia desconocida",
});

export const TV_DEVICE_STATUS = opts({
  en_uso: "En uso",
  fuera_servicio: "Fuera de servicio",
  inmovilizado: "Inmovilizado",
  disponible_analisis: "Disponible para análisis",
  reparado: "Reparado",
  devuelto: "Devuelto",
  no_localizado: "No localizado",
});

export const TV_URGENCY = opts({ critica: "Crítica", alta: "Alta", media: "Media", rutinaria: "Rutinaria" });

export const TV_INFO = opts({
  suficiente: "Suficiente para evaluación",
  incompleta: "Incompleta, con seguimiento posible",
  insuficiente: "Insuficiente, sin fuente identificable",
});

export const TV_CAUSALITY = opts({
  relacionado: "Relacionado",
  posiblemente_relacionado: "Posiblemente relacionado",
  no_relacionado: "No relacionado",
  no_concluyente: "No concluyente",
});

export const TV_REPORT_CATEGORY = opts({
  amenaza_salud_publica: "Amenaza grave para la salud pública (48 h)",
  muerte_deterioro_grave: "Muerte o deterioro grave (10 días)",
  otro_reportable: "Otro evento adverso reportable (30 días)",
});

export const TV_REPORT_TYPE = opts({ inicial: "Inicial", seguimiento: "Seguimiento", final: "Final" });

export const TV_DESTINATION = opts({ CNTV: "Centro Nacional de Tecnovigilancia (CNTV)", UZTV: "Unidad Zonal (UZTV)" });

export const TV_COUNTERPART = opts({
  notificador: "Notificador",
  establecimiento: "Establecimiento",
  fabricante: "Fabricante",
  titular: "Titular",
  arcsa: "ARCSA",
  cliente: "Cliente",
  interno: "Interno",
  otro: "Otro",
});

export const TV_CUSTODY_EVENT = opts({
  recepcion: "Recepción",
  transferencia: "Transferencia",
  inspeccion: "Inspección",
  reparacion: "Reparación",
  devolucion: "Devolución",
  disposicion: "Disposición",
});

export const TV_TASK_KIND: Record<string, string> = {
  confirmacion_recepcion: "Confirmación de recepción",
  evaluacion_inicial: "Evaluación inicial",
  informacion_faltante: "Información faltante",
  regulatoria: "Regulatoria",
  reporte_final: "Reporte final",
  seguimiento: "Seguimiento",
  investigacion: "Investigación",
  otra: "Otra",
};

export const ALERT_SOURCE = opts({
  arcsa: "ARCSA",
  fabricante: "Fabricante",
  titular: "Titular de registro",
  autoridad_extranjera: "Autoridad extranjera",
  interno: "Interno (casos, tendencias)",
  cliente: "Cliente / usuario",
  otro: "Otro",
});

export const ALERT_ACTION = opts({
  informativa: "Informativa",
  fsca: "FSCA / FSN",
  correccion_campo: "Corrección en campo",
  inmovilizacion: "Inmovilización",
  retiro: "Retiro de mercado",
});

export const ALERT_STATUS = opts({
  registrada: "Registrada · en evaluación",
  no_aplica: "No aplica",
  en_ejecucion: "Plan en ejecución",
  cerrada: "Cerrada",
});

export const ALERT_APPLICABILITY = opts({ en_evaluacion: "En evaluación", aplica: "Aplica", no_aplica: "No aplica" });

export const PRIORITY = opts({ critica: "Crítica", alta: "Alta", media: "Media", baja: "Baja" });

export const UNIT_STATUS = opts({
  pendiente: "Pendiente",
  localizada: "Localizada",
  inmovilizada: "Inmovilizada",
  corregida: "Corregida",
  recuperada: "Recuperada",
  devuelta: "Devuelta",
  destruida: "Destruida",
  no_localizada: "No localizada",
});
