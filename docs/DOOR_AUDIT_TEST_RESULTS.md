# Auditoría independiente de la puerta — pruebas y resultados (09/12/2026)

Evidencia de [`DOOR_INDEPENDENT_AUDIT.md`](./DOOR_INDEPENDENT_AUDIT.md). Todo
lo que figura acá se ejecutó; lo que no, está en §9. Los números son de una PC
(Windows 11, Docker Desktop, Node 24) contra un Supabase local: sirven para
comparar y para encontrar el punto de saturación, **no** como capacidad de
Vercel + Supabase Nano.

## 1. Cómo reproducir

Requiere un Supabase local levantado con las migraciones del repo
(`npx supabase start`, `npx supabase db reset`) y las variables
`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY` y
`DATABASE_URL` apuntando a él. Nunca cargar el `.env` del repo: apunta a la
base hosteada.

```bash
# Reglas de la puerta en SQL (cada archivo corre en una transacción con rollback)
for f in supabase/tests/*.sql; do
  docker exec -i supabase_db_PLU-Front psql -U postgres -d postgres -v ON_ERROR_STOP=1 < "$f"
done

# Carreras e invariantes por HTTP contra Postgres real
npx vitest run --project integration tests/integration/doorAdversarial.integration.test.js

# Evento completo por las rutas reales de Express, con conciliación contra la base
node scripts/load/door-event-simulation.mjs --attendees 3000 --gates 14 --concurrency 50 --seed 23 --code-share 0.02

# Carga directa sobre la RPC y caos (base sembrada con seed-door-load.sql)
node scripts/load/door-checkin-load.mjs --slug load-door --same 200 --distinct 5000 --concurrency 50 --retry 300
node scripts/load/door-restart-chaos.mjs --slug load-door --container supabase_db_PLU-Front --tickets 4500 --concurrency 12 --restart-after 150

# E2E de la puerta contra un stack aislado y puertos propios
SUPABASE_WORKDIR=<carpeta del stack> E2E_API_PORT=3477 E2E_WEB_PORT=5677 npx playwright test e2e/ticket-credentials.spec.js e2e/security-gate.spec.js
```

Los scripts de carga se niegan a correr si el host no es local.

## 2. Resultado por suite

| Suite | Antes de tocar nada | Código final |
|---|---|---|
| `supabase db reset` (360 migraciones) + `db lint --fail-on warning` | — | aplica limpio; sin errores |
| SQL `supabase/tests/*.sql` | 21 archivos: 20 pasan, **1 falla** (`ticket_first_entry_day_flow`) | 23 archivos: 23 pasan |
| Unitarios `vitest --project default` | 910 archivos, 7.891 pasan, 1 salteado | 910 archivos, 7.900 pasan, 1 salteado |
| Integración `vitest --project integration` | 36 archivos, 157 pasan, **2 fallan** | 37 archivos, 172 pasan, **1 falla** |
| `doorAdversarial.integration` (nueva, `retry: 0`) | — | 15 de 15 |
| E2E de la puerta (Playwright, Chromium, 6 specs) | sin ejecutar | 19 tests: 16 pasan, **3 fallan** |
| `npm run lint` | sin errores | sin errores (42 avisos preexistentes) |
| `npm run build` | — | compila |

Fallas que quedan, ninguna introducida por esta rama:

- `securityEventScope.integration`: espera 201 y recibe 409. Bomba de tiempo
  de 72 h en la transferencia manual del Pitbull sembrado. La corrige el PR
  #163, abierto.
- E2E `ticket-first-entry-day` (2) y `ticket-gate-code` (1): buscan
  `.buyer-tickets-wallet__gate-value` dentro de la confirmación de compra, que
  ya no se renderiza ahí. Mismo PR #163.

La otra falla inicial de integración (`eventCommandCenter`) codificaba la
regla vieja del juego de credenciales y está corregida.

Una prueba mía también falló en el camino y vale contarlo: la ruta nueva
`/checkin/by-ticket/:ticketId` hizo saltar `api.eventScopeContract.test.js`
(contrato "cerrado por defecto" del rol por evento). Se sumó a la lista
revisada con su justificación.

## 3. Matriz de casos

Dónde se prueba cada caso obligatorio. "adv" es
`tests/integration/doorAdversarial.integration.test.js` (HTTP real + Postgres
real); "sim" es la simulación; "sql" es `supabase/tests/`.

| Caso | Prueba | Resultado |
|---|---|---|
| QR válido entra una vez; repetido, rechazado | adv "uso único", sim | 1 fila |
| QR inexistente, de otro evento, de otra jornada, cancelado | adv "credenciales que no abren" | sin fila; 404/403/409 |
| QR reemitido: el viejo no entra | adv "baja y reemisión", sql `ticket_reissue_rotates_gate_code` | sin fila |
| QR de orden reembolsada | sql `ticket_refund_with_pending_payment`, `ticket_order_lifecycle_flow` | `PLU05` |
| QR alterado, truncado, vacío, enorme, con caracteres raros | fuzz de parsers (§8) | 0 aceptaciones indebidas |
| QR con firma inválida o versión desconocida | fuzz PT1 (§8); adv "lo escaneado no puede sacar…" | rechazado |
| Código dictado = mismo derecho que su QR | adv "uso único" (QR + código simultáneos), sql `athlete_gate_code_flow` | 1 fila |
| Código inexistente, de otro evento, de entrada reemitida | adv; `api.doorPrivacyRoutes.test.js` | `not_found`, sin distinguir |
| Muchos intentos inválidos | `tests/doorCodeAttempts.test.js` | traba a los 12 fallos/min |
| Ceros iniciales, 5 o 7 signos, número, nulo, Unicode | `tests/doorSpokenCode.test.js`, fuzz legado (§8) | malformado, nunca otro código |
| 60 pedidos simultáneos, QR + código, puestos + panel | adv "uso único" | 1 fila, 0 errores 5xx |
| 50 / 100 / 200 / 400 / 1.000 simultáneos sobre una entrada | carga `same` (§6) | 1 fila siempre |
| Respuesta perdida y reintento | sim (reintentos), carga `retry`, caos | 1 fila; el reintento da "ya usada" |
| Sincronización repetida ×10 | adv "reintentos y sincronización repetida" | 1 fila |
| Cancelación contra escaneo en vuelo (12 rondas) | adv | nunca una fila sobre una entrada cancelada |
| Reemisión contra escaneo del QR viejo en vuelo (12 rondas) | adv | entra a lo sumo una vez |
| Operador de otro evento, sin sesión, cuenta de puesto en el panel | adv | 403 / 401 / 403 |
| Vista previa no consume; "no dejar pasar" no registra | adv | sin fila |
| Juego Espectador + ENTRENADOR: una persona en la puerta general; el ENTRENADOR que sólo abre el calor no la gasta (10/12) | adv, sql `ticket_bundle_one_entry_per_person` | 1 fila en la general |
| Mail parecido no abre la compra ajena | adv "la compra de otro…" | 404; cuenta sin órdenes |
| Pase de 2 días: una vez por jornada | adv, sql `ticket_bundle_entry_day_flow`, E2E | 1 fila por día |

Sin prueba automática: dos QR en el mismo cuadro de cámara, QR sostenido en
el encuadre, captura de pantalla contra impreso (son el mismo token: lo decide
el servidor), todo lo que depende de una cámara.

## 4. Concurrencia

- **Por HTTP (Express → RPC):** 60 pedidos simultáneos sobre una entrada,
  mezclando QR y código dictado, tres puestos y el panel: 1 admitido, 1 fila,
  ningún 5xx. 12 juegos × 4 escaneos simultáneos: solo el Espectador entra en
  la general, el ENTRENADOR recibe `wrong_zone` y la entrada en calor sigue
  funcionando.
- **Directo a la RPC (PostgREST):**

| Simultáneos sobre una entrada | Filas | Errores de transporte | p95 |
|---|---|---|---|
| 50 | 1 | 0 | 95 ms |
| 100 | 1 | 0 | 234 ms |
| 200 | 1 | 0 | 460 ms |
| 400 | 1 | 79 (`UND_ERR_SOCKET`) | — |
| 1.000 | 1 | 753 (`UND_ERR_SOCKET`); los otros 246 recibieron `PLU06` | 1.564 ms |

  Desde 400 sockets simultáneos de un solo cliente el gateway local corta
  conexiones. La integridad se mantiene (1 fila); el script marca la corrida
  como fallida por los errores de transporte, y así se reporta.
- **Mecanismo:** índice único `(ticket_id, access_window_key)` más
  `lock_ticket_bundle`. No depende de memoria del proceso ni del cliente.

## 5. Simulación de un evento completo

`scripts/load/door-event-simulation.mjs`: emite por la ruta real de cortesías
(60 % general, 25 % pase de dos días, 10 % entrenador con dos credenciales,
5 % válidas recién mañana), cancela 3 %, reemite 2 %, pasa a la gente por las
puertas con duplicados, reintentos por respuesta perdida, QR viejos, otra
jornada, zona equivocada e inexistentes; un puesto trabaja sin señal y después
sincroniza dos veces. Al final concilia contra la base.

| Corrida | Pedidos | Filas en `check_ins` | Esperadas | Duplicadas | Sin explicar | Sobre impagas | Juegos con 2 en la general |
|---|---|---|---|---|---|---|---|
| 600 personas, 6 puertas, 30 en vuelo | 851 | 614 | 614 | 0 | 0 | 0 | 0 |
| 1.000 personas, 14 puertas, 14 en vuelo | 1.407 | 1.020 | 1.020 | 0 | 0 | 0 | 0 |
| 3.000 personas, 14 puertas, 50 en vuelo (código final) | 4.190 | 3.065 | 3.065 | 0 | 0 | 0 | 0 |
| 5.000 personas, 14 puertas, 50 en vuelo | 6.993 | 5.110 | 5.110 | 0 | 0 | 0 | 0 |

Detalle de la corrida de 3.000 sobre el código final: 3.300 entradas emitidas,
54 canceladas; 2.921 ingresos en línea y 144 del puesto sin señal (3.065);
781 "ya usada", 195 zona equivocada, 150 todavía no vigente, 89 no
encontrada, 54 sin pagar. Del puesto sin señal: 171 en cola, 144 aceptados,
**27 conflictos** (la persona ya había entrado en línea por otra puerta), 0
resultados inesperados; el reenvío completo de la cola no creó ninguna fila.

La primera corrida de 5.000 terminó con 606 violaciones. Todas venían de la
simulación y no del sistema: comprimir horas de puerta en segundos con 25 % de
códigos dictados disparaba el límite de 90 códigos por minuto por cuenta
(HTTP 429). Se corrigió la simulación (espera el `ratelimit-reset` como haría
una persona) y se repitió. Queda como dato operativo: **ese límite es por
cuenta**, no por teléfono.

## 6. Rendimiento

| Escenario | Tasa | p50 | p95 | p99 | máx |
|---|---|---|---|---|---|
| Express, 14 en vuelo (un pedido por puerta, sin pausa) | 254/s | 41,5 ms | 61,5 ms | 79,4 ms | 99 ms |
| Express, 30 en vuelo | 235/s | 90,6 ms | 151,5 ms | 200,2 ms | — |
| Express, 50 en vuelo, 3.000 personas | — | 111,5 ms | 230,4 ms | 556 ms | 965 ms |
| Express, 50 en vuelo, 5.000 personas | — | 110,4 ms | 292,1 ms | 602,5 ms | — |
| RPC directa, 5.000 entradas, 50 en vuelo | 454/s | 81,5 ms | 307,5 ms | 474,7 ms | 1.072 ms |
| Command Center consultado durante la carga | 1/s | 150 ms | 379 ms | — | 379 ms |

- **Objetivo p95 < 200 ms y p99 < 500 ms:** se cumple hasta 30 pedidos en
  vuelo. Con 50 sostenidos no (p95 230–292 ms, p99 556–602 ms).
- **Saturación:** alrededor de 250 pedidos por segundo por Express en esta
  máquina; pasado ese punto la tasa no sube y crece la latencia. Catorce
  puestos escaneando una persona cada dos segundos son 7 por segundo.
- **No medido:** el tiempo entre que la cámara lee y aparece el veredicto en
  un teléfono, y todo lo que agrega la red, Vercel y la instancia hosteada.

## 7. Caos

`scripts/load/door-restart-chaos.mjs` reinicia el contenedor de Postgres
durante una carga de ingresos por el camino de producción y verifica contra
la base.

| Corrida | Confirmados (200) | Sin respuesta | Confirmados sin fila | Guardados sin respuesta | Tras reintentar |
|---|---|---|---|---|---|
| 1.500 entradas, 25 en vuelo | 1.500 | 0 | 0 | 0 | **No válida:** la carga terminó antes de que el reinicio hiciera efecto; el script la marca fallida a propósito |
| 4.500 entradas, 12 en vuelo, reinicio a los 140 ms | 2.415 | 2.085 (2.082 × 503, 3 × 400) | 0 | 1 | 4.500 entradas con exactamente 1 fila; el guardado sin respuesta volvió como `PLU06` |

Conteo independiente en la base al final: 6.000 filas, 6.000 entradas
distintas. Ningún ingreso confirmado se perdió y ninguno se duplicó.

No se inyectó: latencia artificial, pérdida de paquetes, caída de DNS,
reinicio del backend Express, cambio de instancia, ni fallas del proveedor.

## 8. Fuzz y propiedades (funciones puras)

Ejecutado por el agente de criptografía sobre los módulos reales, sin red:

- **PT1 (firma Ed25519, hoy apagada):** más de 100.000 mutaciones (bits
  invertidos, sustituciones, truncados, inserciones, extensiones, prefijos,
  maleabilidad de la firma, tipos raros, cadenas de 1 y 16 MB). 0 aceptaciones
  indebidas de contenido alterado y 0 excepciones. Sí acepta escrituras no
  canónicas de una credencial válida (minúsculas, caracteres invisibles): O-12.
- **Parsers del QR legado y del código dictado:** 200.000 entradas aleatorias
  por tres rutas y seis parsers: 0 excepciones, 0 UUID no canónicos, 0 códigos
  fuera del alfabeto. Con valores raros aparecieron las dos excepciones de A-09.
- **Freno del código dictado:** con el perdón por acierto, 5.000 fallos
  alternados 1:1 con un código válido, 0 trabas (A-08).
- **QR decodificable:** jsQR sobre rasters sintéticos del QR del PDF (ECC M,
  vectorial, zona muda de 4 módulos) y del de pantalla (ECC H con logo). El
  del PDF se lee desde 3 px por módulo con desenfoque; el de pantalla, desde
  ~240 px de lado. **No** es una cámara, ni `BarcodeDetector`, ni un PDF
  impreso.

## 9. No ejecutado

- Teléfonos, cámaras, linterna, autofoco, permisos revocados, pantalla
  bloqueada, sesiones de una jornada entera, memoria en gama baja.
- Wi-Fi sin Internet, latencia alta, pérdida de paquetes, batería agotada.
- Carga o caos contra Vercel o la base hosteada (prohibido por el alcance).
- Restauración de un backup.
- Mutation testing.
- Test de render de `SecurityStationPage` (A-06 queda cubierto por la función
  y por la respuesta real del servidor, no por la pantalla).
- Storybook y el resto de los E2E fuera de los seis specs de la puerta.
- Los hallazgos marcados "relevado" en el informe.

## 10. Segunda ronda (09/12 a la noche): nivel productivo

### 10.1 La fila a ritmo de llegada fijo

`door-event-simulation.mjs --rate N` deja de esperar a que haya un lugar libre:
entran N personas por segundo (llegadas de Poisson) pase lo que pase. Mide si
la latencia se sostiene a un ritmo dado, que es lo que pasa en la puerta; el
modo `--concurrency` de la sección 5 mide el techo.

Base aislada local, 14 puestos, 2 % de códigos dictados:

| Llegadas | Pedidos | p50 | p95 | p99 | Peor | Filas = admitidos | Diferencias |
|---|---|---|---|---|---|---|---|
| 7 por segundo | 825 | 46,9 ms | 66 ms | 67 ms | 82,8 ms | 610 = 610 | 0 |
| 50 por segundo | 2.071 | 23,4 ms | 49,6 ms | 61,4 ms | 78,7 ms | 1.534 = 1.534 | 0 |
| 150 por segundo | 4.143 | 19,4 ms | 47,7 ms | 108,6 ms | 261,4 ms | 3.057 = 3.057 | 0 |

En las tres: 0 filas duplicadas, 0 ingresos sin fila, 0 filas sin explicar, 0
ingresos de entradas impagas o de otra jornada, 0 juegos con dos ingresos a la
puerta general. A 150 por segundo hubo 126 respuestas 429: es el límite de 90
códigos dictados por minuto por cuenta, que la simulación alcanza porque
comprime horas en segundos; esos pedidos esperaron y reintentaron.

### 10.2 Cuánto pide la puerta de verdad

Una persona tarda en pasar lo que tarda en mostrar el teléfono y recibir el
veredicto. El escáner del panel no lee más de una vez cada ~2,2 s
(`SCAN_COOLDOWN_MS` = 2.200 ms), así que el techo físico es de unos 0,45 ingresos por
segundo por puesto:

| Puestos | Techo físico | Para 1.000 personas | Para 3.000 personas |
|---|---|---|---|
| 4 | 1,8 por segundo | 9 min | 28 min |
| 8 | 3,6 por segundo | 5 min | 14 min |
| 14 | 6,3 por segundo | 3 min | 8 min |

El servidor local sostuvo 150 por segundo sin acumular latencia y satura cerca
de 250 (sección 6). El cuello de botella de la fila son las personas, no el
sistema: la capacidad se compra con puestos, no con servidor.

### 10.3 Costo de un escaneo

Cada escaneo del puesto hace **4,26 idas a la base** en promedio, en tres
etapas en serie: resolver la credencial y el evento (en paralelo), registrar el
ingreso (una RPC, la única que escribe) y leer la ficha para la respuesta (en
paralelo). En producción cada etapa es un viaje de red de la función a la base.

Medido en producción, solo lectura y sin sesión (09/12, 22:10 ART):

- La función corre en `gru1` y la base en `sa-east-1`: las dos en São Paulo.
  No hay nada que ganar moviendo regiones.
- Piso de la función sin tocar la base (`/api/health`): mediana 78 ms, peor
  106 ms, medido desde Buenos Aires.
- `/api/ready`, que sondea las dos bases: 177 a 384 ms.

De ahí sale una **estimación**, no una medición: un escaneo en producción
debería costar entre 250 y 350 ms. El tiempo real del puesto no se midió: hace
falta una sesión de Seguridad y un teléfono en el lugar.

### 10.4 Contrato cliente → servidor

`tests/api.clientServerContract.test.js` lee cada llamado del frontend con un
literal (`apiPost('/api/…')`, 290 llamados) y exige que la ruta exista en
Express con ese método. Es lo que faltaba para A-02: el test incluye el caso de
esa ruta ausente y falla sin ella. 4 de 4.

### 10.5 Producción, solo lectura

`npm run verify:production` (`scripts/verify-production-readonly.mjs`) no inicia
sesión, no manda cookies y no llega a ningún handler con efecto. Corrida del
09/12 a las 22:10 ART contra `https://www.powerliftingunited.ar`:

| Control | Resultado |
|---|---|
| Portada, cabeceras de seguridad, redirección del dominio sin www | En orden |
| API viva | En orden |
| Rutas de la puerta sin sesión (4) | 401, sin datos |
| POST sin la marca del navegador | 403 |
| Registrar un ingreso sin sesión | 401 |
| `/api/ready` | **503: falla `config`** |
| Secreto de las tareas programadas | **Falta: no corre ninguna** |
| Ingreso por fila sin señal (A-02) | **No desplegado** (producción corre `main`) |

Las dos fallas son la misma causa y ya se habían visto el 08/12: al despliegue
de producción le falta al menos una variable obligatoria (la lista está en
`GO_LIVE_CHECKLIST.md`), entre ellas el secreto de las tareas programadas. Sin
él no se recuperan pagos colgados ni vencen las órdenes. Se arregla desde
Vercel (cargar la variable y redesplegar), no desde el código.

### 10.6 Pipeline pesado

`.github/workflows/door-heavy.yml` corre a pedido y los lunes: suite
adversarial, evento completo en modo cerrado y a ritmo fijo, carrera sobre una
misma entrada y reinicio de Postgres en plena carga. Todo contra el Supabase
local del runner. No se ejecutó todavía en GitHub: los workflows a pedido solo
aparecen cuando el archivo llega a la rama por defecto.

