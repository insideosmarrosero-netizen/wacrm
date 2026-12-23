# Meta Ads en el CRM

La página **Meta Ads** muestra las campañas y los totales de 30 días de la
cuenta publicitaria del CRM, y deja a propietario y administradores pausar,
activar y programar campañas. No crea campañas.

| CRM | Conexión | Configuración |
| --- | --- | --- |
| Salud Digna | API de marketing de Meta | variables `META_ADS_*` |
| EBIA | escenarios de Make | `MAKE_API_TOKEN` |

La relación está en `src/lib/operaciones/meta-ads-config.ts`.

## Poner en marcha Salud Digna

1. **Base de datos.** Aplica solo `070_meta_ads_programaciones.sql`. No
   apliques `071`: su `redeem_invitation` consulta tablas que solo existen en
   EBIA y rompería las invitaciones de Salud Digna.
2. **Token.** En la configuración del negocio de Salud Digna, crea un usuario
   del sistema con acceso a la cuenta publicitaria y a la app "Salud Digna EC".
   Genera un token sin vencimiento con `ads_read` y `ads_management`.
3. **Servidor.** Agrega `META_ADS_ACCOUNT_ID` (solo el número) y
   `META_ADS_ACCESS_TOKEN` a las variables del CRM y reinícialo. El token no
   va en el repositorio, en un chat ni en una variable `NEXT_PUBLIC_*`.
4. **Reloj.** Las programaciones necesitan una llamada por minuto a
   `/api/automations/cron`, con `x-cron-secret` o una clave de API que tenga
   el permiso `cron:run`. Esa llamada también activa las automatizaciones por
   horario y las esperas pendientes del CRM.

Meta retira versiones de su API cada cierto tiempo. `META_ADS_API_VERSION`
cambia la versión sin tocar el código.
