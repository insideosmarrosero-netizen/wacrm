# Mensajes automáticos de Workcare (solo Salud Digna)

Nace apagado. Con el recorrido apagado solo se guardan autorizaciones y bajas; no sale ningún mensaje.

## Recorrido

1. Escribe por WhatsApp y nombra Workcare: recibe el enlace a los servicios y al diagnóstico. Si deja su correo, le llega la bienvenida y se le pide autorización.
2. Autorizó y no hizo el diagnóstico en 2 días laborables: una invitación.
3. Termina el diagnóstico: su resultado, por correo y WhatsApp.
4. No responde en 3 días laborables: una propuesta de reunión.
5. Pasan 2 más: aviso en la campana para llamar. No sale nada más.

Las empresas de Posibles clientes no entran solas. Lo que nadie espera (pasos 2, 4 y 5) va de lunes a viernes, de 9:00 a 17:00; los feriados cuentan como día laborable. Tope: 80 correos al día y 3 resultados al día por dirección.

Una baja (la palabra BAJA, el enlace del correo o lo que anote el equipo) detiene todo, deja a la persona fuera de las difusiones y se ve en la ficha de la empresa. Un diagnóstico nuevo en el sitio no la deshace.

## Activarlo, en este orden

1. Aplicar la migración 085 y luego la 086 en la base de Salud Digna.
2. Publicar el CRM con `SMTP_USER` y `SMTP_PASS` (y `SMTP_HOST` o `SMTP_PORT` si no es Hostinger) y `NEXT_PUBLIC_SITE_URL`, que forma el enlace de baja.
3. Llamar a `GET /api/automations/cron` cada minuto, con `x-cron-secret` o una clave de API con permiso `cron:run`. En Supabase se puede con las extensiones `pg_cron` y `pg_net`. La pantalla Workcare muestra cuándo pasó por última vez.
4. En la pantalla Workcare, guardar un correo y un teléfono propios, pedir los cuatro correos y elegir Prueba: un día dura un minuto y solo se escribe a esas direcciones.
5. Crear los borradores de las plantillas y enviarlos a Meta desde Configuración. Sin aprobar, el recorrido va solo por correo.
6. Publicar la página del diagnóstico y elegir Activo. Solo cuenta lo que llegue desde ese momento.

El CRM no lee las respuestas a los correos: el equipo marca «Ya respondió».

## Código

`src/lib/workcare/`: `modelo.ts` (reglas), `mensajes.ts` (textos), `motor.ts` (envíos), `panel.ts` (pantalla), `baja.ts` (enlace de baja).
