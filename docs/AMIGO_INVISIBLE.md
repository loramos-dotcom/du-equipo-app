# Amigo invisible

El evento `du-amigo-invisible-2026` tiene un solo sorteo. La primera consulta autenticada fija la nómina de integrantes activos y sin suspensión. Requiere al menos tres participantes con identidades, correos institucionales y nombres distintos; al comparar nombres se ignoran mayúsculas y espacios repetidos. El reparto aleatorio no permite asignarse a uno mismo ni repetir destinatarios.

Cada cuenta consulta exclusivamente su propio destinatario. Coordinación sigue esa misma regla. Se congela también un hash del correo institucional normalizado de cada participante: si se cambia administrativamente el correo de un perfil, la cuenta nueva no recibe su asignación anterior. Los nombres quedan congelados al sortear; las altas posteriores no se incorporan y las bajas o suspensiones no cambian el reparto. No hay funciones de lista general, reinicio ni nuevo sorteo.

El servidor guarda una preferencia privada `secretSantaPrivate` con sobres AES-GCM individuales. Cada sobre usa un IV aleatorio y autentica el espacio, evento, sorteo, propietario y hash de cuenta. Los IDs y nombres de destinatarios solo están dentro del texto cifrado. La consulta no devuelve la nómina, hashes ni sobres. El estado de «visto» corresponde únicamente a la cuenta actual y no modifica el reparto.

`DU_SECRET_SANTA_KEY` es una clave de 32 bytes codificada en base64, almacenada únicamente como secreto del servidor. Debe conservarse para poder consultar el sorteo existente. Si se pierde, cambia o el registro cifrado no autentica, la consulta falla; no se crea otro reparto como recuperación automática. Nunca copiar esa clave a variables del navegador, documentación, registros o chats.

La persistencia usa la revisión del espacio y guardado atómico: ante primeras consultas simultáneas solo se guarda un reparto y las restantes leen ese mismo resultado. Las respuestas llevan `private, no-store`. Las preferencias privadas deben excluirse de estado público, exportaciones, auditoría visible, respaldos compartidos y contexto del asistente.

Una futura restauración de producción debe preservar el registro cifrado vigente y su clave. Los respaldos compartidos sanitizados no incluyen el sorteo: no deben usarse para reemplazarlo ni para iniciar automáticamente uno nuevo.
