# Asistente de DU

El globo **¿En qué puedo ayudarte?**, junto a la imagen de Boti en la esquina inferior derecha, abre una conversación privada de la cuenta institucional actual. Permite buscar información y preparar cambios de tareas, proyectos DU, incidencias, reuniones, publicaciones, enlaces, compromisos semanales, acuerdos e intervenciones. Usa los permisos y las validaciones existentes. Los proyectos del Tablero vinculado se consultan con la sesión del usuario. El asistente puede crear tareas DU vinculadas a esos proyectos o vincular tareas existentes, con las mismas validaciones y confirmación que el resto de las tareas. También puede consultar las novedades del proyecto y registrar avances, información, alertas/bloqueos o pendientes en su fuente original del Tablero. La acción `record_project_update` usa la referencia emitida del proyecto, el detalle y opcionalmente una fecha de informe y tipo; siempre presenta una vista previa antes de Confirmar. Las demás ediciones del encabezado del proyecto conservan sus herramientas específicas. La gestión de accesos, configuración, modificación de calendarios, respaldos y eliminación definitiva no son herramientas del asistente.

Las preguntas generales no requieren elegir una ficha: se puede consultar la agenda, los seguimientos, los tableros de seguimiento y el trabajo pendiente por hoy, mañana, esta semana, la próxima o un rango de fechas. La agenda combina los eventos compartidos donde participa la persona, las reuniones DU y los tableros que corresponden a su responsabilidad por área. Se resuelven las fechas y horas en Buenos Aires, con la misma semana de la aplicación. El resumen de trabajo incluye registros DU y referencias de proyectos vinculados; no lee los próximos pasos propios del Tablero. Las lecturas son paginadas e informan su cobertura y frescura. No se sincroniza Google ni se modifican registros al consultar; los calendarios retirados dejan de reutilizarse en la conversación. No se consultan notas privadas, credenciales ni resultados de amigo invisible.

Las consultas conservan el máximo de cinco llamadas al modelo y reservan la última para responder con lo encontrado, en lugar de agotar el recorrido repitiendo búsquedas. Una lectura repetida reutiliza el resultado y pasa al cierre; el cierre no puede preparar cambios. La conversación queda vinculada a la cuenta verificada, para que un cambio administrativo de correo no transfiera el historial a otra persona.

1. Escribir una solicitud, o pulsar el micrófono para grabarla.
2. El audio se transcribe a un borrador editable; revisar y pulsar Enviar. Grabar no ejecuta instrucciones.
3. Cuando falte identificar un registro o existan varias coincidencias, precisar cuál corresponde.
4. Para modificar información, revisar la vista previa y pulsar **Confirmar**. Cancelar descarta la propuesta. Ninguna instrucción por chat sustituye ese botón.
5. Ver el resultado o consultar los registros desde Tu actividad. Los cambios quedan en el historial de operaciones y en la auditoría de su fuente con el usuario real. Los registros DU conservan el origen `asistente`; los avances compartidos usan la auditoría nativa del Tablero.

Las propuestas vencen a los diez minutos. Si los datos, permisos o asignaciones cambian, se debe preparar una nueva. La confirmación es por cuenta, valida nuevamente sus permisos y se guarda atómicamente; reintentar la misma confirmación no duplica el cambio. Se prepara una acción por vez.

La imagen de Boti del acceso flotante procede del widget público enlazado por el [sitio de la Ciudad de Buenos Aires](https://buenosaires.gob.ar/gcaba_historico/boti). Se sirve como recurso local en `/brand/boti.png`; el botón abre el Asistente DU de esta aplicación.

Los avances compartidos se insertan únicamente en `project_updates` mediante la sesión institucional del usuario, con las mismas políticas de acceso del Tablero. No se copian a comentarios DU ni se usa una clave administrativa para sustituir permisos. Al preparar y confirmar se vuelven a comprobar la cuenta, el permiso del área primaria del proyecto (o root) y su versión nativa. Una referencia UUID estable por propuesta permite recuperar un guardado cuando falla la respuesta o el historial local, evitando duplicados en los reintentos. Las lecturas acotadas de novedades se revalidan antes de devolver la respuesta y señalan recortes o falta de cobertura. Un cambio confirmado avisa a las vistas compartidas para actualizar la misma fuente; la edición de un borrador abierto se conserva. Si se cierra una propuesta después de un intento de guardado incierto, se indica que eso no revierte una posible actualización nativa.

## Activación por quien administra el despliegue

La integración se entrega **desactivada**. No se instala un servicio pago ni se activa consumo al publicar código. El funcionamiento con OpenAI requiere una cuenta de API, su clave privada, autorización de consumo y revisión institucional del envío de información a ese proveedor. La suscripción a ChatGPT y el uso de API tienen condiciones de facturación distintas; verificar los créditos disponibles y su vencimiento en la cuenta de API.

Algunas suscripciones Pro y Business pueden activar [créditos de API incluidos](https://developers.openai.com/api/docs/guides/chatgpt-api-credits). Verificar la elegibilidad y el saldo en la organización correcta antes de habilitar uso sin gastos adicionales. No contratar otro plan ni habilitar recargas automáticas para activar esta función.

Configurar únicamente en las variables privadas del servidor de producción de Vercel, en el proyecto correcto:

| Variable | Función |
| --- | --- |
| `OPENAI_API_KEY` | Clave restringida del proyecto de API. Nunca usar `VITE_*`, guardar en Git ni compartir en el chat. |
| `OPENAI_ASSISTANT_ENABLED` | Solo el valor `true` habilita consultas, tras autorizar su consumo. |
| `DU_ASSISTANT_DAILY_LIMIT` | Límite diario de solicitudes de todo el equipo, obligatorio; entero de 1 a 500. |
| `DU_ASSISTANT_USER_DAILY_LIMIT` | Límite diario por persona, obligatorio; entero de 1 a 100. |
| `OPENAI_ASSISTANT_AUDIO_ENABLED` | `true` habilita además transcripción; apagado por defecto. |

La clave por sí sola no activa el asistente. Una variable ausente o un límite inválido lo mantiene apagado. Se conservan los planes gratuitos existentes de alojamiento y base de datos. Los límites diarios de solicitudes **no son un tope monetario**: una consulta puede realizar hasta cinco llamadas al modelo. Configurar también los controles y alertas de la cuenta de API según el presupuesto autorizado. Una falla o un timeout consumen la reserva de solicitud para evitar reintentos ilimitados. Las reservas globales y por usuario se guardan por CAS en la base, antes de llamar al proveedor. No dependen de memoria de una instancia.

La integración usa Responses API con `gpt-6.1-terra`, herramientas de función estrictas, `store:false`, hasta 1.600 tokens de salida por llamada, solicitudes de contexto acotadas y plazo total de 45 segundos por consulta. El dictado usa `gpt-transcribe`; la interfaz limita cada grabación a 60 segundos y el servidor limita el archivo a 900.000 bytes. El servidor no admite URLs arbitrarias ni un modelo indicado por el cliente. No se utiliza SQL generado, ejecución de código, navegación o herramientas administrativas.

## Información y conservación

Se envían a OpenAI la solicitud y las proyecciones mínimas de los registros que se consultan. No se envía la base completa, notas personales, correos, credenciales, snapshots ni auditoría. Los resultados recuperados se tratan como datos, nunca como instrucciones de sistema. Aun así, antes de habilitar uso real se debe autorizar este tratamiento de información institucional.

`store:false` evita conservar el estado de Responses para recuperarlo después; no garantiza retención cero del proveedor. OpenAI informa que, por defecto, sus registros de monitoreo de abuso pueden conservar contenido hasta 30 días, con excepciones descritas en su política. No afirmar que los datos no salen de DU.

DU conserva, por usuario, hasta 20 mensajes y 100 operaciones recientes en preferencias privadas del servidor. El botón de nueva conversación borra sus mensajes y propuesta, conservando las operaciones recientes. Las acciones guardadas conservan la auditoría normal. No se guardan grabaciones en DU, ni conversaciones en almacenamiento local del navegador, exportaciones habituales o respaldos Drive. Al cambiar de cuenta se desmonta el panel y se detiene el micrófono. No se registran prompts, respuestas del proveedor ni claves en logs del servidor.

## Verificación

`npm test` incluye pruebas con proveedor falso, permisos, confirmaciones, concurrencia, cuotas, privacidad y contratos reales de Postgres en una base aislada. Ninguna prueba requiere una clave ni envía datos a OpenAI. Para verificar la activación final, usar registros ficticios autorizados, probar búsqueda, vista previa/cancelación, confirmar un cambio permitido, denegar otro ajeno y revisar el historial con dos cuentas. No llamar a eso una verificación real del proveedor hasta completarla con una clave habilitada.

Referencias del proveedor consultadas: [herramientas](https://developers.openai.com/api/docs/guides/function-calling), [modelo de conversación](https://developers.openai.com/api/docs/models/gpt-6.1-terra), [transcripción](https://developers.openai.com/api/docs/guides/speech-to-text), [precios](https://developers.openai.com/api/docs/pricing) y [controles de datos](https://developers.openai.com/api/docs/guides/your-data).
