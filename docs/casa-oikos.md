# CRM de Casa Oikos

Es el mismo código que los CRM de EBIA y Salud Digna, construido con
`NEXT_PUBLIC_BRAND=oikos` y con su propia base de Supabase.

## Qué agrega

| Pantalla | Ruta | Tablas |
| --- | --- | --- |
| La casa hoy | `/casa` | lee todas |
| Agenda y reservas | `/actividades` | `oik_events`, `oik_attendance`, `oik_spaces` |
| Hospedaje | `/hospedaje` | `oik_stays` |
| Personas | `/personas` | `oik_people` |
| Turnos de oración | `/turnos` | `oik_shifts`, `oik_shift_people` |
| Peticiones | `/oracion` | `oik_prayers` |

La bandeja de WhatsApp, contactos, embudos, difusiones, automatizaciones,
flujos y agentes de IA son los de siempre. Los módulos comerciales de EBIA y
Salud Digna quedan ocultos.

El aviso de turnos arma el texto y las imágenes en el navegador; la persona los
comparte. El CRM no envía nada por su cuenta.

## Roles

- **Propietario y administrador**: líderes. Aprueban, configuran espacios y borran.
- **Agente**: registra personas, asistencia, peticiones y solicitudes.
- **Observador**: solo lee.

La base de datos aplica estas reglas y también impide reservas u hospedajes
aprobados que se crucen (`supabase/migrations/085_casa_oikos.sql`).

## Instalar

1. Proyecto nuevo de Supabase: aplicar todas las migraciones, en orden.
2. Variables de `.env.local.example`, con `NEXT_PUBLIC_BRAND=oikos` y
   `NEXT_PUBLIC_APP_LOCALE=es`.
3. Crear la primera cuenta en `/signup`: queda como propietaria. Los demás
   entran con una invitación desde Configuración.
4. Cargar los espacios en Agenda y reservas, vista Espacios y aportes.
