# Posibles clientes (Salud Digna)

Lista de empresas por contactar. Se llena y se actualiza sola cada lunes con
lo que publica la Superintendencia de Compañías.

## De dónde salen los datos

| Dato | Archivo público | Se actualiza |
| --- | --- | --- |
| RUC, nombre, situación legal, dirección, teléfono, representante legal, actividad | Directorio de Compañías (`directorio_companias.xlsx`) | cada noche |
| Número de trabajadores | Ranking empresarial (`bi_ranking.csv`) | el archivo, a diario; el dato es el del último balance anual |

No publican correos ni contactos de Talento Humano: los completa el equipo en
la ficha. No incluyen personas naturales, cooperativas ni entidades públicas.

## Qué entra

Compañías activas con 10 o más trabajadores en Azuay, Cañar, Morona Santiago,
Loja y el cantón Machala. La zona y el mínimo se cambian al inicio de
`scripts/posibles-clientes/actualizar.py`. Una empresa nueva entra cuando
presenta su primer balance con 10 o más trabajadores.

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
