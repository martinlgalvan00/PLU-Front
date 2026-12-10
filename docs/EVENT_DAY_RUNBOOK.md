# Runbook del día del torneo y recuperación ante desastres

Guía para quien opera la puerta, los cobros y la plataforma durante un torneo.
Complementa [`PRODUCTION_READINESS.md`](./PRODUCTION_READINESS.md), que lista
los hallazgos y los límites conocidos. Antes del torneo hay que pasar el
[`GO_LIVE_CHECKLIST.md`](./GO_LIVE_CHECKLIST.md).

---

## 1. La víspera (T-24 h)

1. **Pasar el checklist completo.** Lo importante es confirmar que
   `/api/ready` responde 200 y que el monitor de uptime está
   configurado y avisa.
2. **Crear las cuentas de puerta:** una por puesto físico, asignada al evento.
   Una cuenta de puerta sin evento asignado no entra (deny-by-default). Hay
   que evitar compartir una cuenta entre dos teléfonos: el sistema reconoce
   "esto lo entré yo" por cuenta, no por dispositivo. Además, el tope de
   pedidos es por cuenta: dos teléfonos escaneando a buen ritmo con la misma
   cuenta lo agotan y los dos pasan a validar con la lista del teléfono.
   **Cada cuenta de la puerta general tiene que tener su zona asignada.** Un
   escáner sin zona (una cuenta "Sin zona" o el escáner del panel) no aplica
   la regla de una persona por juego ni la de zona equivocada: el QR de
   ENTRENADOR entra aunque el de Espectador ya haya entrado. El panel se usa
   en la mesa de acreditación, no en la fila general
   (`DOOR_INDEPENDENT_AUDIT.md`, A-05).
3. **Abrir cada puesto en su teléfono con conexión** antes de que abra la
   puerta, para que el reloj del puesto se ajuste al del servidor
   (`doorClock`).
4. **Lista sin señal:** el puesto de seguridad la baja solo con conexión
   (dejarlo abierto con señal antes de abrir la puerta). Si se va a usar el
   scanner del panel en modo offline, sincronizar la lista lo más tarde
   posible. En los dos casos, volver a abrir con señal después de cualquier
   cancelación de último momento (ver §3, "Lo que el offline no ve").
5. **Teléfonos cargados**, con batería externa por puesto. Tener al menos un
   teléfono de repuesto con una cuenta de puerta de reserva ya creada.
6. **Avisar a los asistentes** que lleven el pase descargado o en captura de
   pantalla. Que el pase se muestre sin red en su teléfono no está
   verificado.
7. **Capacitación de puerta: corregir el capítulo "Sin señal" del tutorial.**
   El video muestra validar un código dictado sin conexión, y eso **no
   funciona** con la lista real: por privacidad, la lista del teléfono no trae
   los códigos de 6 caracteres (`server/lib/doorPrivacy.js`). Sin señal se
   escanea el QR; si no hay QR legible, se deriva a la mesa o al listado de
   papel. Decirlo explícitamente en la charla previa hasta regrabar el video.
8. **No practicar con "entradas de prueba" en producción.** Son entradas
   reales: ocupan cupo, su ingreso queda registrado y suman en el Command
   Center. Para practicar, usar el tutorial y las tarjetas de resultado.

---

## 2. Operación normal en la puerta

El puesto de seguridad (`/evento/<slug>/seguridad`, que monta `SecurityStationPage`) es la única
pantalla que usan las cuentas `seguridad_plu_arg`. El scanner del panel les
responde 403 a propósito.

| El puesto muestra | Qué significa | Qué hacer |
|---|---|---|
| **Ingresó** (verde) | Ingreso registrado en el servidor | Dejar pasar |
| **Ingresó** después de un reintento | El primer intento se había registrado y la respuesta se perdió. El puesto lo reconoce si es la misma cuenta, el mismo código y menos de 2 minutos | Dejar pasar |
| **Ya usada**, con hora y puerta | Ya entró antes, en ese u otro puesto | No dejar pasar. Si la persona dice que nunca entró, llamar al responsable con la hora y la puerta que muestra la pantalla |
| **No corresponde a este evento** | Entrada de otro evento | No dejar pasar |
| **Resultado incierto** | Se cortó la conexión en medio de la validación | **Volver a escanear el mismo código.** No tomarlo como rechazo ni como ingreso |
| No encontrada | El código no existe | Probar con el código manual o la búsqueda por DNI. Si tampoco aparece, no dejar pasar |

**Si la cámara falla o el QR está dañado:** usar el código manual de 6
caracteres que trae el pase. **Solo funciona con señal**: sin conexión el
puesto responde "Sin señal el código dictado no se valida" y hay que escanear
el QR o derivar a la mesa (§3). Hay un límite de 90 códigos por minuto por
puesto; si aparece "Demasiados códigos de puerta", esperar un minuto.

**No reemitir credenciales con la puerta abierta.** Mientras la migración
`20280105` no esté aplicada, una reemisión que coincide con un escaneo puede
dejar entrar el QR viejo en esa ventana. Si hace falta reemitir, avisar a la
puerta y hacerlo con la fila parada.

**Para decidir con números, usar los KPI de personas del Command Center**
(espectadores y competidores acreditados). El conteo de "admitidos" por puesto
suma también los escaneos "habilitado" que todavía no son ingreso, y
"conflictos" mezcla rechazos del operador con conflictos de sincronización:
sirve como tendencia, no como total.

**Turnos largos (puesto abierto 24/7):**

- La sesión del puesto dura lo que el acceso de puerta (hasta el cierre del
  evento) y sobrevive a reiniciar el navegador o a una noche con la pantalla
  apagada. Se corta antes solo si se da de baja la cuenta o se reemite su acceso.
- Los topes de pedidos cuentan por cuenta, no por IP: un puesto no le resta
  cupo a los demás aunque todos salgan por el mismo wifi del estadio.
- La pantalla no se apaga mientras el escáner está abierto, con cámara o en
  modo código.
- Una versión nueva de la app se instala sola, solo con el puesto libre y con
  señal hasta el servidor. Sin señal, el puesto sigue con la versión que tiene.

---

## 3. Sin conexión

### Qué sigue funcionando

- **Puesto de seguridad**, con la lista que bajó solo mientras tenía señal
  (se renueva cada minuto; la hora de la lista se ve en la línea de estado):
  - sin señal, o con señal pero el servidor sin responder, valida contra la
    lista del teléfono con las mismas reglas que el scanner del panel;
  - un ingreso válido sale **"Pasa · guardado sin señal"** (borde punteado,
    reloj, "Validado con la lista de las HH:MM"): la persona pasa, pero el
    ingreso todavía no está confirmado en el servidor;
  - "No está en la lista del teléfono" o "Sin lista guardada" **no es
    fraude**: no pasa y se deriva a la mesa;
  - los ingresos quedan en una cola que sobrevive a cerrar la app y se envían
    solos al volver la señal ("Enviando N ingresos…");
  - al salir del puesto, o si vence la sesión o cierra el evento, la lista se
    borra del teléfono. La cola no: se envía la próxima vez que se abra el
    puesto. **No salir del puesto con ingresos pendientes y sin señal**: el
    diálogo de salida lo avisa.
- **Scanner del panel**, con la lista offline sincronizada:
  - admite contra la lista local;
  - guarda los ingresos en una cola (IndexedDB) que sobrevive a cerrar la
    app;
  - sincroniza cuando vuelve la red;
  - informa los conflictos.
- **Datos de quien ya se escaneó con conexión** (`credentialCache`): se
  muestran como "última verificación conocida", marcados como diferidos. No
  autorizan: decide la persona.

### Qué no funciona

- **Un puesto que nunca tuvo señal** no tiene lista: muestra "Sin conexión y
  sin lista guardada" y no escanea. Pasar a otro teléfono que sí la tenga o a
  la lista impresa (ver "Corte largo" más abajo).
- **El código dictado de 6 caracteres y el número impreso de la entrada
  (`TCK-…`).** La lista del teléfono no trae los códigos dictados, y sin el QR
  el puesto no tiene con qué sincronizar el ingreso: responde "Sin señal el
  código dictado no se valida". Sin señal, **solo el QR**; si no se puede
  leer, mesa o papel.
- **En el scanner del panel, no admitir sin señal por búsqueda (nombre o
  DNI).** Ese ingreso se encola sin QR y su sincronización no está
  garantizada. Usar el QR o el listado de papel, y digitalizarlo después.
- **Foto del competidor y entrada en calor:** sin servidor no se muestran. La
  credencial del calentamiento (zona de atletas y entrenadores) se confirma
  con internet: sin señal, ese puesto deriva a la mesa.
- Si el puesto quedó en "incierto" y se recarga la página, el reintento del
  mismo código en los 2 minutos siguientes igual se reconoce como "ingresó"
  (la duda queda guardada en esa pestaña).

### Lo que el offline no ve (limitaciones conocidas)

- **Cancelaciones posteriores a la última sincronización.** Una entrada
  cancelada después de sincronizar sigue entrando offline. Se está
  corrigiendo (B-P2-5). Mientras tanto: resincronizar después de cada
  cancelación, y no cancelar durante el torneo sin avisar a la puerta.
- **Dos puestos offline a la vez:** la misma entrada puede entrar en ambos.
  Se detecta recién al sincronizar.
- **Un teléfono que muere antes de sincronizar** se lleva sus ingresos
  pendientes. Si vuelve a encender, la cola sigue ahí; si se perdió, esos
  ingresos no existen en el servidor.
- **La cola vive en el almacenamiento del navegador sin "persistencia"
  pedida.** Con el teléfono casi lleno, el navegador puede borrarla. Usar
  teléfonos con espacio libre, no limpiar datos del navegador durante el
  torneo y sincronizar apenas vuelve la señal.
- **El "ingresó" después de un reintento** sobrevive a recargar la pestaña
  durante 2 minutos, pero no a cerrar el navegador. Pasado eso, el reintento
  muestra "ya usada" con hora y puerta: si la hora es de hace instantes y la
  puerta es la propia, la persona ya está registrada.

- **Un ingreso sin señal vale para el día en que se hizo.** Si no se
  sincroniza antes de la medianoche, queda "para revisión" y no se registra
  solo; y cuando el evento cierra (medianoche de la última jornada) el puesto
  ya no puede enviarlo. Antes de irse, cada puesto tiene que quedar con señal
  y sin "ingresos por enviar". Si quedó alguno, anotar el teléfono y cuántos
  eran y avisar a quien coordina: esos ingresos no están en el servidor y hay
  que contarlos aparte (`DOOR_INDEPENDENT_AUDIT.md`, O-02 y O-03).

### Corte largo: particiones y papel

Dos puestos sin señal no se ven entre sí: la misma entrada puede entrar en los
dos. Lo único que lo evita es que no puedan recibir la misma entrada.

1. **Si la red no vuelve en 5 minutos, el responsable de puerta parte la fila**
   en rangos disjuntos por la primera letra del nombre tal como figura en la
   entrada (por ejemplo, A–M y N–Z), que es como ordena y corta el listado
   impreso, y asigna un rango por puesto. No se parte por apellido: el listado
   no lo separa del nombre. Cada operador deriva al puesto que corresponde a quien no es de su
   rango. No se atiende "por las dudas" a alguien de otro rango.
2. **Papel:** un único listado activo por rango (`LST-…-AM-v1`, `LST-…-NZ-v1`).
   Si se reimprime, la versión vieja se retira físicamente: dos copias activas
   del mismo rango son dos puertas que no se ven.
3. En el listado se marca casillero, hora, iniciales y, si hace falta,
   observación. Lo que no cierra (no figura, está marcado, nombre distinto) va
   a la hoja de incidencias y al supervisor; no se resuelve en la fila.
4. **Digitalizar el mismo día**, desde el panel del evento → "Digitalizar
   planilla en papel": número de listado y una línea por fila marcada
   (`TCK-00012 14:05 JP`). Una fila de otro día queda a revisión y no cuenta
   como ingreso. El ingreso queda con la hora anotada en el papel, no con la
   de la carga, así que escribila bien: es la que ve el historial.
5. Revisar los **conflictos** que devuelve la carga (ya había ingresado con el
   QR): no se pisan; se anotan como incidencia.

---

## 4. Cobros durante el torneo

| Síntoma | Causa probable | Acción |
|---|---|---|
| Alguien pagó y su orden sigue pendiente | El webhook no llegó o Mercado Pago tardó | Panel → Cobros → diagnóstico de pagos → **Revalidar con Mercado Pago** (`PaymentDiagnosticsPanel`). Consulta a MP con la cuenta que cobró esa orden, sea la global o la vinculada |
| Varias órdenes trabadas después de un corte de MP | Notificaciones perdidas | Botón **Recuperar** del mismo panel. Si no, el job diario `payment-recovery` mira 26 horas hacia atrás |
| La orden muestra "Pagó sin cupo: devolver desde Mercado Pago" | MP aprobó el pago después del vencimiento y el lugar ya se había vendido | Devolver el pago desde Mercado Pago. El webhook de reembolso limpia la marca y le avisa al comprador. **No reactivar a mano** |
| "No se pudo consultar Mercado Pago" | MP caído o credenciales vencidas | Reintentar en unos minutos. Si se repite, revisar en el log de Vercel `payment.profile_secrets_unreadable` y `payment.profile_list_failed` |
| No llega el mail | Brevo lento o caído | La compra no se pierde: el pase está en la cuenta y se reenvía desde el panel |

**Nunca confirmar un pago a mano desde el frontend.** La acreditación entra
solo por el webhook o por la revalidación contra Mercado Pago.

---

## 5. Plataforma caída o lenta

1. **Ver `/api/ready`:**
   - **200**: la API y las dos bases responden.
   - **503**: el cuerpo dice en `failing` qué falló (`prisma`, `supabase`
     o `config`). Con `config` falta una variable de entorno y el log de
     Vercel dice cuál.

   El resultado se reusa durante 10 segundos.
2. **503 intermitente con Supabase sano en su dashboard** = saturación de los
   15 slots del pooler (Nano). Bajar el polling de las pantallas del panel
   que no hagan falta (tableros abiertos en varias PCs).
3. **Respuestas lentas sin errores.** Cada consulta a Supabase corta a los
   20 s y la función de Vercel a los 60 s. Si todo tarda cerca de 20 s, el
   cuello es la base.
4. **Supabase caído:** la puerta pasa a modo offline (§3). La venta online
   queda detenida. No hay nada que hacer del lado de la app más que esperar y
   avisar.
5. **Vercel caído:** lo mismo que el punto 4. El estado de Vercel y de
   Supabase está en sus páginas públicas de status.

---

## 6. Recuperación ante desastres

> **No ensayado.** Este procedimiento está escrito pero nunca se practicó.
> Antes de depender de él, hacer un simulacro sobre un proyecto de prueba.

### Qué hay que tener verificado de antemano (checklist)

- Backups diarios activos en Supabase y cuántos días de retención tienen.
- PITR (point-in-time recovery), si el plan lo incluye; es un add-on aparte.
- Que las migraciones aplicadas en la hosteada estén todas en git. Ya pasó
  que no lo estaban: comparar con `npx supabase migration list` antes de
  cualquier restauración.

### Restaurar la base

1. **Congelar la escritura.** Pausar la venta (cerrar el cupo de los eventos
   abiertos) y avisar a la puerta que pase a offline.
2. **Elegir el punto de restauración:** el último backup diario, o el minuto
   previo al incidente si hay PITR.
3. **Restaurar desde el dashboard de Supabase.** Restaurar **pisa** la base:
   todo lo posterior al punto elegido se pierde.
4. **Reconciliar los pagos del hueco.** Los pagos aprobados después del punto
   de restauración siguen existiendo en Mercado Pago. Correr **Recuperar** y
   **Revalidar** desde el panel, o los jobs `payment-recovery` y
   `payment-revalidation`, para que vuelvan a entrar.
5. **Reconciliar la puerta.** Los ingresos posteriores al punto se pierden en
   el servidor. Las colas offline que todavía no sincronizaron los vuelven a
   subir; los que ya habían sincronizado no vuelven.
6. **Revisar los grants.** El job diario `security-user-lifecycle` purga los
   permisos de organizador que apuntan a eventos inexistentes.

### Rotar un secreto comprometido

| Secreto | Efecto de rotarlo |
|---|---|
| `AUTH_SECRET` | Cierra todas las sesiones del staff |
| Clave de cifrado de perfiles de cobro | Las cuentas de MP vinculadas quedan ilegibles hasta volver a vincularlas. Aparece `payment.profile_secrets_unreadable` en el log |
| Clave de MP o secreto del webhook | Actualizarlo en Vercel y en el panel de MP al mismo tiempo. Si no, los webhooks firmados se rechazan; la recuperación diaria los rescata |
| `CRON_SECRET` | Actualizarlo en Vercel; los crons de Vercel lo toman solos |

Después de cualquier rotación, redeploy de Vercel y verificación con
`/api/ready`.
