import { BRAND, type Brand } from "@/lib/brand";

/**
 * What changes in the prospects module between CRMs. EBIA looks for clinics,
 * imaging centers and vets by region and product line; Salud Digna looks for
 * companies by sector, city and size, for its WorkCare services.
 */
export interface ProspectBrand {
  /** Migration that creates what this brand needs, for the error message. */
  migration: string;
  /** True when companies carry RUC and number of workers (migration 084). */
  company: boolean;
  /** Group the list by region (EBIA) or by city (Salud Digna). */
  place: "region" | "city";
  lines: readonly string[];
  kinds: readonly string[];
  /** Header aliases (folded) tried before the shared ones when importing. */
  headerAliases: readonly [string, readonly string[]][];
  /** Tag put on every contact created from the list; created if missing. */
  tag: string;
  text: {
    title: string;
    one: string;
    many: string;
    newOne: string;
    editOne: string;
    intro: string;
    dialogHint: string;
    person: string;
    kind: string;
    allKinds: string;
    lines: string;
    allLines: string;
    lineColumn: string;
    importHint: string;
    repeated: string;
    empty: string;
    noneMatch: string;
    created: string;
    updated: string;
    deleted: string;
    imported: string;
    convertedNote: string;
    csvName: string;
  };
  csvTemplate: string;
}

const EBIA: ProspectBrand = {
  migration: "072",
  company: false,
  place: "region",
  lines: [
    "Imagen médica",
    "Imagen veterinaria",
    "ASTRA PACS",
    "Medios de contraste",
    "Mantenimiento y soporte",
    "Insumos",
    "Asesoría regulatoria",
    "Training center",
  ],
  kinds: [
    "Clínica",
    "Hospital",
    "Centro de imagen",
    "Consultorio",
    "Laboratorio",
    "Veterinaria",
    "Hospital veterinario",
    "Odontología",
    "Otro",
  ],
  headerAliases: [],
  tag: "Prospecto",
  text: {
    title: "Prospectos",
    one: "prospecto",
    many: "prospectos",
    newOne: "Nuevo prospecto",
    editOne: "Editar prospecto",
    intro:
      "Instituciones por contactar, por región y línea EBIA. Cuando una responde, conviértela: pasa a Contactos y, si quieres, abre el negocio en su pipeline.",
    dialogHint: "Institución por contactar. Al convertirla pasa a Contactos.",
    person: "Persona de contacto",
    kind: "Tipo",
    allKinds: "Todos los tipos",
    lines: "Líneas EBIA sugeridas",
    allLines: "Todas las líneas",
    lineColumn: "Líneas",
    importHint:
      "Columnas que reconoce: Nombre, Ciudad, Provincia, Región, Tipo, Sector, Línea EBIA sugerida, Prioridad, Teléfono, WhatsApp, Email, Web, Dirección, Notas, Fuente, Datos verificados y Contacto. Los repetidos (mismo teléfono, o mismo nombre y ciudad) se omiten.",
    repeated: "repetidos se omitirán",
    empty: "Todavía no hay prospectos. Importa un CSV o agrega uno a mano.",
    noneMatch: "Ningún prospecto coincide con estos filtros.",
    created: "Prospecto creado",
    updated: "Prospecto actualizado",
    deleted: "Prospecto borrado",
    imported: "prospectos importados",
    convertedNote: "Convertido desde Prospectos.",
    csvName: "plantilla-prospectos.csv",
  },
  csvTemplate:
    "Nombre,Ciudad,Provincia,Tipo,Sector,Línea EBIA sugerida,Prioridad,Teléfono,WhatsApp,Email,Web,Dirección,Por qué / notas,Fuente,Datos verificados,Contacto\n" +
    '"Clínica Ejemplo",Cuenca,Azuay,Clínica,Privado,"Imagen médica, ASTRA PACS",Alta,(07) 283 4567,099 123 4567,info@ejemplo.com,ejemplo.com,Av. Solano 1-23,Ampliará su área de imagen,Google Maps,Sí,Dra. Ana Pérez\n',
};

const SALUD_DIGNA: ProspectBrand = {
  migration: "084",
  company: true,
  place: "city",
  lines: [
    "Exámenes ocupacionales",
    "Plan SST",
    "Unidad móvil",
    "Laboratorio",
    "Rayos X y ecografía",
    "Consultas médicas",
    "Capacitaciones",
  ],
  kinds: [
    "Industria y manufactura",
    "Construcción",
    "Minería",
    "Agricultura y ganadería",
    "Comercio",
    "Transporte y logística",
    "Alimentos y bebidas",
    "Hotelería y turismo",
    "Educación",
    "Salud",
    "Servicios",
    "Sector público",
    "Otro",
  ],
  headerAliases: [
    ["ruc", ["ruc", "numero de ruc", "no ruc", "identificacion"]],
    [
      "workers",
      [
        "trabajadores",
        "numero de trabajadores",
        "n de trabajadores",
        "n trabajadores",
        "no trabajadores",
        "empleados",
        "numero de empleados",
        "colaboradores",
        "personal",
        "tamano",
      ],
    ],
    ["kind", ["sector", "sector economico", "actividad", "actividad economica", "industria", "rama"]],
    ["line", ["servicio", "servicios", "servicio sugerido", "servicios sugeridos", "servicio de interes"]],
  ],
  tag: "Empresa",
  text: {
    title: "Posibles clientes",
    one: "empresa",
    many: "empresas",
    newOne: "Nueva empresa",
    editOne: "Editar empresa",
    intro:
      "Empresas a las que queremos llegar, por sector, ciudad y tamaño. Las que publican la Superintendencia de Compañías, el SRI y la SEPS se agregan y actualizan solas cada semana; tus notas, estados y contactos no se tocan. Cuando una responde, conviértela: pasa a Contactos y, si quieres, abre el negocio en el pipeline.",
    dialogHint: "Empresa por contactar. Al convertirla pasa a Contactos.",
    person: "Contacto de Talento Humano",
    kind: "Sector",
    allKinds: "Todos los sectores",
    lines: "Servicios que podemos ofrecerle",
    allLines: "Todos los servicios",
    lineColumn: "Servicios",
    importHint:
      "Columnas que reconoce: Nombre, RUC, Sector, Ciudad, Provincia, Trabajadores, Servicios, Prioridad, Contacto, Teléfono, WhatsApp, Email, Web, Dirección, Notas, Fuente y Datos verificados. Las repetidas (mismo RUC, mismo teléfono, o mismo nombre y ciudad) se omiten.",
    repeated: "repetidas se omitirán",
    empty: "Todavía no hay empresas. Llegan solas con la próxima actualización semanal, o agrega una a mano.",
    noneMatch: "Ninguna empresa coincide con estos filtros.",
    created: "Empresa creada",
    updated: "Empresa actualizada",
    deleted: "Empresa borrada",
    imported: "empresas importadas",
    convertedNote: "Convertida desde Posibles clientes.",
    csvName: "plantilla-posibles-clientes.csv",
  },
  csvTemplate:
    "Nombre,RUC,Sector,Ciudad,Provincia,Trabajadores,Servicios,Prioridad,Contacto,Teléfono,WhatsApp,Email,Web,Dirección,Notas,Fuente,Datos verificados\n" +
    '"Empresa Ejemplo S.A.",0190000000001,Construcción,Cuenca,Azuay,85,"Exámenes ocupacionales, Plan SST",Alta,Ana Pérez (Talento Humano),(07) 283 4567,099 123 4567,info@ejemplo.com,ejemplo.com,Av. Ejemplo 1-23,Abre una obra nueva,Referido,Sí\n',
};

export const PROSPECT_BRANDS: Record<Brand["id"], ProspectBrand> = {
  ebia: EBIA,
  saluddigna: SALUD_DIGNA,
  oikos: EBIA, // the module is hidden in Casa Oikos (OpsPage)
};

export const PROSPECT_BRAND = PROSPECT_BRANDS[BRAND.id];
