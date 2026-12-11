# Checklist de salida a producción

Pasarlo antes de cada torneo y antes de desplegar esta rama. Cada punto dice
cómo se verifica.

Lo marcado como *(solo lectura)* se puede comprobar sin cambiar nada. Lo
marcado como **(requiere OK)** cambia producción y necesita autorización
explícita.

Contexto en [`PRODUCTION_READINESS.md`](./PRODUCTION_READINESS.md) y
[`EVENT_DAY_RUNBOOK.md`](./EVENT_DAY_RUNBOOK.md).

---

## 1. Decisiones pendientes

- [ ] **B-P2-1**: ¿un override puede convertir un pase por día en uso único
  total?
- [ ] Sentry: sí o no. Suma una dependencia; el monitor mínimo ya está en
  `.github/workflows/uptime.yml`.

## 2. Código

- [ ] B-P2-5 (lo cancelado sigue entrando offline) cerrado y con test.
- [ ] Gates en verde sobre el commit a desplegar:
  - `npm run lint`
  - `npm test`
  - `npx vitest run --project storybook`
  - `npm run build`
  - la suite de integración contra Supabase local
- [ ] Rama mergeada y desplegada en el orden de `DEPLOYMENT_FLOW.md`:
  migraciones antes que el código que las usa.

## 3. Base de datos

- [ ] *(solo lectura)* `npx supabase migration list`. Todas las migraciones
  aplicadas en la hosteada tienen que estar en git. Ya pasó que no estaban.
- [x] `20271209100000` (credenciales en vivo) y `20271210100000` (barrido
  de financiados): aplicadas el 05/12, con el barrido, los triggers y la RPC
  verificados contra la base.
- [ ] **(requiere OK)** Aplicar `20271211100000` (pago tardío) **en el mismo
  deploy** que el código de esta rama. Nunca la base sola: el código viejo
  mandaría la confirmación de una orden que quedó para devolver.
- [ ] **(requiere OK)** Aplicar `20271211120000` (reintento de inscripción).
- [ ] **(requiere OK)** Aplicar `20271213100000` (sello de la lista de puerta, B-P2-5). Es compatible con el código desplegado y se puede aplicar sola, antes del evento.
- [ ] **(requiere OK)** Aplicar `20271218100000` (bloques de landing: redes, documento PDF, más
  preguntas, sponsors con nombre/link; habilita PDF en `event-media`) **antes o junto con** el
  deploy de esta rama. Sin ella, guardar una landing con un bloque nuevo falla.
  Es compatible con el código desplegado.
- [ ] *(solo lectura)* `npm run db:verify:schema` en verde.
- [ ] *(solo lectura)* Dashboard de Supabase:
  - [ ] backups diarios activos;
  - [ ] días de retención anotados;
  - [ ] PITR sí/no anotado. Sin PITR, lo peor que se puede perder es un día.

## 4. Vercel

- [ ] *(solo lectura)* Variables cargadas en Production (nombres, no
  valores): `AUTH_SECRET`, `SUPABASE_URL`, la clave de
  servicio de Supabase, `DATABASE_URL`, el token y el secreto de webhook de
  MP, el collector id de MP, la clave de cifrado de perfiles de cobro y la
  clave de Brevo.
  - Con el código de esta rama, `/api/ready` responde 503 con
    `failing: ["config"]` si falta una de las críticas, y el log dice cuál.
  - `CRON_SECRET` y `PLU_SIGNING_KEYS` son opcionales. Sin `CRON_SECRET` los
    crons de Vercel responden 503 y las tareas (recuperación de pagos,
    vencimientos, mails, bajas de cuentas temporales) las dispara el panel
    abierto cada 5 minutos: si nadie del staff abre el panel, no corren. Sin
    `PLU_SIGNING_KEYS` la firma de documentos deriva su clave de `AUTH_SECRET`.
- [ ] *(solo lectura)* Vercel → Cron Jobs: los 10 crons muestran su última
  corrida con 200, sobre todo `payment-recovery`, `payment-revalidation` y
  `security-user-lifecycle`.
- [ ] *(solo lectura)* `GET /api/ready` responde 200 con
  `prisma: true` y `supabase: true`.

## 5. Mercado Pago

- [ ] *(solo lectura)* La URL de notificaciones de cada cuenta apunta al
  dominio **canónico** (el `www`). MP no sigue redirects, y un 308 del apex ya
  dejó sin registrar los webhooks una vez.
- [ ] *(solo lectura)* Cada perfil de cobro vinculado tiene su collector
  cargado. Sin el collector, el chequeo de `collector_id` se saltea.
- [ ] *(solo lectura)* No aparecen `payment.profile_secrets_unreadable` ni
  `payment.profile_list_failed` en el log de Vercel de las últimas 24 h.

## 6. Correo

- [ ] *(solo lectura)* El cupo diario de Brevo alcanza para todos los pases y
  credenciales que se van a enviar.
- [ ] Prueba real de envío a una casilla propia (credencial de puerta y
  pase).

## 7. Monitoreo

- [ ] `.github/workflows/uptime.yml` en la rama por defecto: los schedules
  de GitHub solo corren desde ahí. Probarlo con "Run workflow".
- [ ] Las notificaciones de Actions llegan a alguien que va a estar en el
  torneo (GitHub → Settings → Notifications → Actions).
- [ ] Para el día del torneo, además, un monitor externo sobre
  `https://www.powerliftingunited.ar/api/ready`, cada 1 a 5 minutos: GitHub
  puede demorar los schedules.
- [ ] Alguien sabe dónde mirar los logs de Vercel y las métricas del pooler
  de Supabase.

## 8. Puerta

- [ ] Una cuenta de puerta por puesto, asignada al evento **y a su zona**,
  más una de reserva. Sin zona no se aplican la regla de zona ni la de una
  persona por juego.
- [ ] Prueba punta a punta en el puesto (`/evento/<slug>/seguridad`) con la
  **Hoja de QR de práctica** del tutorial del puesto, que no registra nada
  (una entrada real de prueba ocupa cupo y queda registrada, runbook §1.8):
  - leer el QR abre la ficha azul "Cotejá y confirmá el ingreso"; Confirmar
    da verde "Ingreso registrado correctamente";
  - el segundo escaneo, rojo "Ya ingresó" con hora y puerta;
  - el código XXX-XXX responde (pestaña Código);
  - un QR de otro evento da "Esta credencial es de otro evento" (no hay QR de
    práctica para esto: **sin verificar** salvo con un QR real de otro
    evento); un código de otro evento da "Credencial no encontrada".
- [ ] Offline en el **puesto** (Seguridad recibe 403 en el escáner del panel):
  modo avión → la nube dice "Sin conexión" y la línea de estado "Sin señal ·
  validando con la lista de las HH:MM"; un QR de práctica sigue dando la ficha
  con la franja Práctica ("Práctica: no entró nadie"), no "Pasa · guardado sin
  señal". Ver el verde punteado y "Todo sincronizado" exige un ingreso real:
  **sin verificar** salvo que se acepte registrar uno. Al volver la señal, la
  nube tiene que quedar en "Todo sincronizado".
- [ ] Teléfonos cargados, baterías externas y un teléfono de repuesto.
- [ ] Los operadores leyeron [`PROTOCOLO_PUERTA.md`](./PROTOCOLO_PUERTA.md) y
  el runbook §2 y §3: sobre todo qué hacer con "No pudimos confirmar el
  ingreso" / "El servidor no respondió" (volver a escanear).

## 9. Recuperación

- [ ] Simulacro de restauración sobre un proyecto de prueba, al menos una vez.
  Hoy no está ensayado.
- [ ] Contactos a mano: quién tiene acceso al dashboard de Supabase, a Vercel
  y a las cuentas de MP.
