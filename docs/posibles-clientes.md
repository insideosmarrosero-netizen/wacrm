# Posibles clientes (Salud Digna)

Lista de empresas por contactar. Se llena y se actualiza sola cada lunes con
lo que publican la Superintendencia de Compañías, el SRI y
la Superintendencia de Economía Popular y Solidaria (SEPS).

## De dónde salen los datos

| Dato | Archivo público | Se actualiza |
| --- | --- | --- |
| RUC, nombre, situación legal, dirección, teléfono, representante legal, actividad | Directorio de Compañías (`directorio_companias.xlsx`) | cada noche |
| Número de trabajadores | Ranking empresarial (`bi_ranking.csv`) | el archivo, a diario; el dato es el del último balance anual |
| Personas naturales y cooperativas: RUC, nombre, cantón, parroquia, actividad, locales abiertos | Catastro RUC del SRI, un archivo por provincia | cada mes |
| Cooperativas no financieras: teléfono, dirección, gerente, situación legal | Catastro EPS de la SEPS | a diario |

No publican correos ni contactos de Talento Humano: los completa el equipo en
la ficha. De las personas naturales y las cooperativas de ahorro y
crédito tampoco hay teléfono ni calle, y ni el SRI ni la SEPS publican el
número de trabajadores. No se
incluyen entidades públicas.

## Qué entra

Compañías activas con 10 o más trabajadores en Azuay, Cañar, Morona Santiago,
Loja y el cantón Machala. La zona y el mínimo se cambian al inicio de
`scripts/posibles-clientes/actualizar.py`. Una empresa nueva entra cuando
presenta su primer balance con 10 o más trabajadores.

Personas naturales activas y obligadas a llevar contabilidad, con dos o más
locales abiertos en la zona o que sean contribuyentes especiales. Es una
aproximación al tamaño: ninguna fuente pública revisada da sus trabajadores.
Cuando el equipo anota el número en la ficha, la actualización lo respeta.

Cooperativas activas del catastro de la SEPS, más las de ahorro y crédito, que
se reconocen por su nombre en el del SRI. Si la SEPS no responde, esa semana
se usa solo el SRI. Si una de las dos la da por cerrada, no entra.

## Qué se toca y qué no

La actualización agrega empresas, sigue al representante legal y la situación
legal, renueva los trabajadores con cada balance nuevo y llena campos vacíos.
Nunca cambia estado, asesor, notas, servicios, prioridad, correo ni contacto.
Una empresa que cierra queda marcada, no se borra. Para no volver a contactar
a una, márcala como Descartada: si se borra, vuelve a entrar el lunes.

## Puesta en marcha

1. Aplicar la migración 084 en la base de Salud Digna (la 072 no).
2. Publicar el CRM.
3. En el CRM, Configuración > API, crear una clave con el permiso
   `prospects:write`.
4. En GitHub, Settings > Secrets and variables > Actions, guardarla como
   `SALUD_DIGNA_CRM_API_KEY`.
5. En Actions, abrir "Posibles clientes" y pulsar Run workflow para la primera
   carga.

GitHub apaga las tareas programadas de un repositorio público tras 60 días sin
cambios, y avisa por correo antes.
