# Meta Ads en el CRM

La página **Meta Ads** muestra las campañas y los totales de 30 días de la
cuenta publicitaria del CRM, y deja a propietario y administradores pausar,
activar y programar campañas. En Salud Digna, la pestaña **Planificar**
también las crea.

| CRM | Conexión | Configuración |
| --- | --- | --- |
| Salud Digna | API de marketing de Meta | variables `META_ADS_*` |
| EBIA | escenarios de Make | `MAKE_API_TOKEN` |

La relación está en `src/lib/operaciones/meta-ads-config.ts`.

## Poner en marcha Salud Digna

1. **Base de datos.** Aplica solo `070_meta_ads_programaciones.sql` y
   `081_meta_ads_plans.sql`. No apliques `071`, `073`, `079` ni `082`: su
   `redeem_invitation` consulta tablas que solo existen en EBIA y rompería las
   invitaciones de Salud Digna.
2. **Token.** En la configuración del negocio de Salud Digna, crea un usuario
   del sistema con acceso a la cuenta publicitaria y a la app "Salud Digna EC".
   Dale también acceso a la página de Facebook, que debe tener conectado el
   número de WhatsApp. Genera un token sin vencimiento con `ads_read`,
   `ads_management`, `pages_manage_ads`, `pages_read_engagement` y
   `pages_show_list`.
3. **Servidor.** Agrega `META_ADS_ACCOUNT_ID` (solo el número),
   `META_ADS_ACCESS_TOKEN` y `META_ADS_PAGE_ID` a las variables del CRM y reinícialo. El token no
   va en el repositorio, en un chat ni en una variable `NEXT_PUBLIC_*`.
4. **Reloj.** Las programaciones necesitan una llamada por minuto a
   `/api/automations/cron`, con `x-cron-secret` o una clave de API que tenga
   el permiso `cron:run`. Esa llamada también activa las automatizaciones por
   horario y las esperas pendientes del CRM.

## Cómo se crea una campaña

- Un borrador vive en `meta_ads_plans` y no llega a Meta.
- **Enviar a Meta en pausa** crea la campaña en pausa. El conjunto y el
  anuncio de adentro quedan activos, así basta activar la campaña en
  Administrar. Nada gasta mientras la campaña está en pausa.
- Si un paso falla, el CRM quita de Meta la campaña sin terminar, muestra el
  motivo y deja reintentar. Una campaña enviada no se edita desde el CRM.
- Los presupuestos van en dólares: si la cuenta usa otra moneda, no se envía.
- El público es un radio desde el centro de la ciudad, con las edades como
  límite (sin Público Advantage+). Los anuncios salen en Facebook e Instagram.

Meta retira versiones de su API cada cierto tiempo. `META_ADS_API_VERSION`
cambia la versión sin tocar el código.
