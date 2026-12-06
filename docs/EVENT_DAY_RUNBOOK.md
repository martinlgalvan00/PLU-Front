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
   "esto lo entré yo" por cuenta, no por dispositivo.
3. **Abrir cada puesto en su teléfono con conexión** antes de que abra la
   puerta, para que el reloj del puesto se ajuste al del servidor
   (`doorClock`).
4. **Si se va a usar el scanner del panel en modo offline**, sincronizar la
   lista lo más tarde posible y volver a sincronizar después de cualquier
   cancelación de último momento (ver §3, "Lo que el offline no ve").
5. **Teléfonos cargados**, con batería externa por puesto. Tener al menos un
   teléfono de repuesto con una cuenta de puerta de reserva ya creada.
6. **Avisar a los asistentes** que lleven el pase descargado o en captura de
   pantalla. Que el pase se muestre sin red en su teléfono no está
   verificado.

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
caracteres que trae el pase. Hay un límite de 90 códigos por minuto por
puesto; si aparece "Demasiados códigos de puerta", esperar un minuto.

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

- **El puesto de seguridad no tiene lista offline.** Sin red, cada escaneo
  termina en "incierto". Si la red no vuelve en pocos minutos, pasar a un
  teléfono con el scanner del panel y la lista sincronizada, o a control
  manual con la lista impresa.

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
- **El "ingresó" después de un reintento** vive en memoria: si se recarga la
  página, el reintento muestra "ya usada" con hora y puerta. Si la hora es de
  hace instantes y la puerta es la propia, la persona ya está registrada.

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
