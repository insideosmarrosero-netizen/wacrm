# Meta Ads en el CRM

La página **Meta Ads** muestra las campañas y los totales de 30 días de la
cuenta publicitaria del CRM, y deja a propietario y administradores pausar,
activar y programar campañas. En Salud Digna, la pestaña **Planificar**
también las crea y **Publicaciones** programa Instagram y Facebook sin pauta.

| CRM | Conexión | Configuración |
| --- | --- | --- |
| Salud Digna | API de marketing de Meta | variables `META_ADS_*` |
| EBIA | escenarios de Make | `MAKE_API_TOKEN` |

La relación está en `src/lib/operaciones/meta-ads-config.ts`.

## Poner en marcha Salud Digna

1. **Base de datos.** Aplica solo `070_meta_ads_programaciones.sql`,
   `081_meta_ads_plans.sql`, `082_social_posts.sql`,
   `087_carruseles_y_workcare.sql` y `088_portada_reels.sql`, las dos últimas antes
   de publicar el CRM que las usa. No apliques `071`, `072`,
   `073`, `079` ni `083`: su
   `redeem_invitation` consulta tablas que solo existen en EBIA y rompería las
   invitaciones de Salud Digna.
2. **Token.** En la configuración del negocio de Salud Digna, crea un usuario
   del sistema con acceso a la cuenta publicitaria y a la app "Salud Digna EC".
   Dale también acceso a la página de Facebook, que debe tener conectado el
   número de WhatsApp. Genera un token sin vencimiento con `ads_read`,
   `ads_management`, `pages_manage_ads`, `pages_read_engagement` y
   `pages_show_list`. Para Publicaciones suma `pages_manage_posts`,
   `instagram_basic` e `instagram_content_publish`; para la portada de los reels en
   Facebook, `pages_manage_engagement` y `pages_read_user_content`; y conecta a la página una
   cuenta profesional de Instagram.
3. **Servidor.** Agrega `META_ADS_ACCOUNT_ID` (solo el número),
   `META_ADS_ACCESS_TOKEN` y `META_ADS_PAGE_ID` a las variables del CRM y reinícialo. El token no
   va en el repositorio, en un chat ni en una variable `NEXT_PUBLIC_*`.
4. **Reloj.** Las programaciones y las publicaciones necesitan una llamada por minuto a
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
- **Tope total** es opcional y lo hace cumplir Meta (`spend_cap`): al llegar, la
  campaña se detiene. Meta no acepta menos de 100 USD.
- Los anuncios de Workcare con el objetivo "Visitar el sitio web" llevan al
  diagnóstico gratuito, con la campaña `wc-anuncios` en el enlace.
- El público es un radio desde el centro de la ciudad (o de varias), con las edades como
  límite (sin Público Advantage+). Los anuncios salen en Facebook e Instagram.

## Cómo sale una publicación

- Publicaciones no necesita cuenta publicitaria: usa `META_ADS_ACCESS_TOKEN` y
  `META_ADS_PAGE_ID`. El Instagram se lee de la página.
- El reloj toma las vencidas de `social_posts` y las publica. Los reels pueden
  tardar unos minutos más, mientras Instagram procesa el video.
- **Cuadrícula** muestra el mes como quedará en el perfil, con lo que falta en cada
  pieza, y aparte las campañas pagadas. **Calendario** muestra los días.
- **Cargar calendario** recibe un archivo `.json` con publicaciones y campañas ya
  preparadas, imágenes incluidas (`src/lib/operaciones/social-import.ts`). Un reel entra con
  su texto y su portada; el video se elige después en el formulario. Todo
  entra como borrador. **Programar borradores** programa los del mes.
- Un carrusel lleva de 2 a 10 imágenes. En Facebook sale como una publicación
  con varias fotos.
- **Hecho con IA** declara a Meta que la pieza lleva personas o escenas realistas
  creadas con IA (`is_ai_generated`). En las fotos de Facebook se agrega justo
  después de publicar y necesita la versión 27 de la API, que ese paso usa siempre.
  Las historias de Facebook no lo admiten.
- La **portada** de un reel va aparte y el video empieza sin ella. Instagram la
  recibe al crear el reel (`cover_url`). Facebook la recibe después, sobre el
  video ya publicado (`/thumbnails`); su documentación no menciona los reels. Si
  no la acepta en cinco minutos, el reel queda publicado con un cuadro del video
  y el CRM lo avisa.
- En Instagram los enlaces del texto no se pueden tocar: el CRM les quita
  `https://` y las etiquetas `utm_`. En Facebook salen completos.
- Si falla en un solo lugar, **Publicar ahora** repite solo ese. Si Facebook no
  confirma, el CRM no repite por su cuenta: hay que revisar la página.
- Si el CRM estuvo caído más de dos horas, la publicación no sale tarde: queda
  marcada con el motivo.

Meta retira versiones de su API cada cierto tiempo. `META_ADS_API_VERSION`
cambia la versión sin tocar el código.
