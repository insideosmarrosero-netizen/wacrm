import {
  TV_CHANNELS,
  TV_CONSEQUENCE,
  TV_DEVICE_STATUS,
  TV_EVENT_KIND,
  TV_INFO,
  TV_ORIGIN,
  TV_URGENCY,
  SEX,
  TV_CAUSALITY,
} from "@/lib/fv/constants";
import type { FieldDef } from "@/components/sg/form";

/** Caso de Tecnovigilancia (tv_cases). */
export interface TvCase {
  id: string;
  account_id: string;
  code: string;
  status: string;
  received_at: string;
  registered_at: string;
  register_due_at: string;
  channel: string;
  received_by: string | null;
  device_name: string;
  model: string | null;
  serial_number: string | null;
  lot_number: string | null;
  event_description: string;
  consequence: string | null;
  urgency: string | null;
  escalated_at: string | null;
  assigned_to: string | null;
  receipt_confirmed_at: string | null;
  initial_eval_due_at: string;
  ie_event_occurred: boolean | null;
  ie_possible_relation: boolean | null;
  ie_serious_potential: boolean | null;
  ie_channel_identified: boolean | null;
  ie_possibly_reportable: boolean | null;
  ie_notes: string | null;
  initial_evaluated_by: string | null;
  initial_evaluated_at: string | null;
  channeled_reason: string | null;
  investigated_by: string | null;
  investigated_at: string | null;
  investigation_version: number;
  confirmed_at: string | null;
  report_category: string | null;
  report_decision: string | null;
  report_justification: string | null;
  exemption_basis: string | null;
  report_deadline: string | null;
  deadline_basis: string | null;
  technical_reviewer: string | null;
  decided_by: string | null;
  decided_at: string | null;
  final_report_due_at: string | null;
  final_report_waiver: string | null;
  closure_conclusion: string | null;
  closure_residual_risk: string | null;
  closure_parties_informed: string | null;
  closed_by: string | null;
  closed_at: string | null;
  voided_reason: string | null;
  duplicate_of: string | null;
  voided_by: string | null;
  voided_at: string | null;
  [k: string]: unknown;
}

export const TV_RECEPTION_FIELDS: FieldDef[] = [
  { k: "received_at", label: "Fecha y hora de recepción", type: "datetime", required: true },
  { k: "channel", label: "Canal", type: "select", options: TV_CHANNELS, required: true },
  { k: "channel_detail", label: "Detalle del canal" },
];

export const TV_REPORTER_FIELDS: FieldDef[] = [
  { k: "reporter_name", label: "Nombre" },
  { k: "reporter_institution", label: "Institución" },
  { k: "reporter_profession", label: "Profesión o cargo" },
  { k: "reporter_contact", label: "Teléfono o correo", hint: "Genera la tarea de confirmar recepción" },
  { k: "reporter_relation", label: "Relación con el evento" },
];

export const TV_PATIENT_FIELDS: FieldDef[] = [
  { k: "patient_code", label: "Código o iniciales" },
  { k: "patient_age", label: "Edad o rango" },
  { k: "patient_sex", label: "Sexo (si es relevante)", type: "select", options: SEX },
  { k: "patient_condition", label: "Condición y desenlace conocido", type: "textarea" },
];

export const TV_DEVICE_FIELDS: FieldDef[] = [
  { k: "device_name", label: "Dispositivo", required: true },
  { k: "brand", label: "Marca" },
  { k: "model", label: "Modelo" },
  { k: "sanitary_registration", label: "Registro sanitario" },
  { k: "lot_number", label: "Lote" },
  { k: "serial_number", label: "Serie" },
  { k: "udi", label: "UDI" },
  { k: "software_version", label: "Versión de software" },
  { k: "accessories", label: "Accesorios" },
  { k: "manufacturer", label: "Fabricante" },
  { k: "supplier", label: "Proveedor" },
];

export const TV_EVENT_FIELDS: FieldDef[] = [
  { k: "event_description", label: "Descripción del evento", type: "textarea", required: true },
  { k: "event_date", label: "Fecha del evento", type: "date" },
  { k: "event_place", label: "Lugar" },
  { k: "consequences", label: "Consecuencias", type: "textarea" },
  { k: "actions_taken", label: "Acciones tomadas", type: "textarea" },
  { k: "current_status", label: "Estado actual" },
];

export const TV_USE_FIELDS: FieldDef[] = [
  { k: "intended_use", label: "Uso previsto" },
  { k: "operator", label: "Operador" },
  { k: "operator_training", label: "Capacitación del operador" },
  { k: "installation", label: "Instalación" },
  { k: "configuration", label: "Configuración" },
  { k: "consumables", label: "Consumibles" },
  { k: "maintenance", label: "Mantenimiento" },
  { k: "environment", label: "Condiciones ambientales" },
];

export const TV_IMMEDIATE_FIELDS: FieldDef[] = [
  { k: "immediate_actions", label: "Acciones inmediatas de seguridad", type: "textarea",
    hint: "Suspender el uso, aplicar instrucciones del fabricante, preservar equipo y accesorios (PTV-001 §7)" },
  { k: "use_suspended", label: "¿Se suspendió el uso?", type: "bool" },
  { k: "device_preserved", label: "¿Dispositivo y evidencia preservados?", type: "bool" },
];

export const TV_CLASS_FIELDS: FieldDef[] = [
  { k: "origin", label: "Origen", type: "select", options: TV_ORIGIN },
  { k: "event_kind", label: "Tipo", type: "select", options: TV_EVENT_KIND },
  { k: "consequence", label: "Consecuencia", type: "select", options: TV_CONSEQUENCE,
    hint: "Muerte, deterioro grave o amenaza pública se escalan de inmediato" },
  { k: "device_status", label: "Estado del dispositivo", type: "select", options: TV_DEVICE_STATUS },
  { k: "urgency", label: "Urgencia", type: "select", options: TV_URGENCY },
  { k: "info_status", label: "Información", type: "select", options: TV_INFO },
];

export const TV_INVESTIGATION_FIELDS: FieldDef[] = [
  { k: "inv_questions", label: "Preguntas, responsables, fuentes y plazos", type: "textarea" },
  { k: "inv_identification", label: "Identificación (producto, modelo, lote, serie, UDI, software, accesorios)", type: "textarea" },
  { k: "inv_use", label: "Uso (previsto, operador, instrucciones, capacitación, configuración)", type: "textarea" },
  { k: "inv_installation_service", label: "Instalación y servicio (mantenimiento, calibración, reparaciones, repuestos)", type: "textarea" },
  { k: "inv_chronology", label: "Evento: cronología, alarmas, daño, desenlace", type: "textarea" },
  { k: "inv_technical_analysis", label: "Análisis técnico (inspección, pruebas, registros, errores, fabricante)", type: "textarea" },
  { k: "inv_background", label: "Antecedentes (quejas, casos similares, tendencias, alertas, FSCA)", type: "textarea" },
  { k: "inv_distribution", label: "Distribución (unidades, lotes, series, clientes, inventario)", type: "textarea" },
  { k: "immobilization_needed", label: "¿Requiere inmovilización?", type: "bool" },
  { k: "causality", label: "Causalidad", type: "select", options: TV_CAUSALITY, required: true },
  { k: "causality_justification", label: "Justificación de la causalidad", type: "textarea", required: true,
    hint: "La falta de certeza no excluye la reportabilidad si hay relación posible y consecuencia grave (PTV-002 §9)" },
  { k: "risk_severity", label: "Severidad", required: true },
  { k: "risk_probability", label: "Probabilidad" },
  { k: "risk_detectability", label: "Detectabilidad" },
  { k: "risk_exposure", label: "Exposición" },
  { k: "risk_controls", label: "Controles existentes" },
  { k: "residual_risk", label: "Riesgo residual", required: true },
  { k: "root_cause", label: "Causa raíz", type: "textarea" },
  { k: "investigation_conclusion", label: "Conclusión de la investigación", type: "textarea" },
  { k: "investigation_limitations", label: "Limitaciones justificadas", type: "textarea" },
];

export const TV_ALL_EDITABLE: FieldDef[] = [
  ...TV_RECEPTION_FIELDS, ...TV_REPORTER_FIELDS, ...TV_PATIENT_FIELDS, ...TV_DEVICE_FIELDS,
  ...TV_EVENT_FIELDS, ...TV_USE_FIELDS, ...TV_IMMEDIATE_FIELDS, ...TV_CLASS_FIELDS,
];
