# Exportaciones — PLU ARG / PLU USA

## Tipos

| Export | Archivo | Permiso | Origen |
|--------|---------|---------|--------|
| Admin operativo | `plu-arg-admin-export[-slug].csv\|xls` | `admin.exports.admin` | `GET /api/athletes/admin/export?type=admin` |
| Consolidado PLU USA | `plu-usa-export[-slug].csv\|xls` | `admin.exports.plu_usa` | `GET /api/athletes/admin/export?type=plu_usa` |
| Lifters (LiftingCast) | `lifters-export[-slug].xls` | `admin.exports.admin` | `GET /api/athletes/admin/export?type=lifters&format=xls\|json` |

## Endpoint

```
GET /api/athletes/admin/export?type=admin|plu_usa&format=csv|xls&eventSlug=opcional
```

- Join real `event_registrations` → `athletes` (incluye `birth_date`, dirección, emergencia).
- No usa el snapshot del panel (límite 400): pagina hasta 5000 filas.
- Si se corta, responde con header `X-PLU-Export-Truncated: 1`.
- `eventSlug` acota al meet (slug o título, igual que el filtro del panel).
- CSV lleva BOM UTF-8 para Excel Windows.
- Fechas de nacimiento y membresía en `YYYY-MM-DD` vía `normalizeExportDate`.
- **División por edad:** la columna `division` se calcula en export con
  `resolveCompetitionDivision` ([`shared/ageDivision.js`](../shared/ageDivision.js))
  según DOB y edad al `event.starts_at` (o día del export). Franjas PLU §1.3 →
  `Youth` (10–12), `Junior` (13–23), `Open` (24–34), `Sub-Masters` (35–39),
  `Masters` (40+). Sin DOB usable se mantiene la división declarada. El género
  sigue en columna aparte (`sexo` / `gender`); no se concatena en `division`.
  No escribe de vuelta a DB.
- **Auditoría de división:** `division` = franja calculada por DOB al
  `event.starts_at` (indexable). Viajan también la inscrita
  (`division_inscrita` / `division_entered` / `DivisionEntered`), desajuste duro
  (`division_desajuste` / `division_mismatch` / `DivisionMismatch=Yes`) y upgrade
  Open válido (`division_open_upgrade` / `DivisionMismatch=Open`).
  Open upgrade (p. ej. Junior inscrito Open) **no** es mismatch: PLU §1.3 lo
  permite. Mismatch duro = inscrita fuera de la franja + Open. En Lifters, filas
  con mismatch duro (sin faltantes) van en azul; incompletas en amarillo.
  Headers `X-PLU-Export-Division-Mismatch` y `X-PLU-Export-Division-Open-Upgrade`.
- **Template LiftingCast:** el header de abajo es el que genera el sistema.
  No hay un CSV oficial del importador en el repo, así que el esquema sigue
  pendiente de comparación externa (nombres, orden, mayúsculas, delimitador
  y encoding). Hasta esa comparación no se lo trata como contrato cerrado.
- **Lifters:** header fijo de importación LiftingCast (`name` … `notes`,
  incluyendo `lot`, `platform`, `session`, `flight`, openers, racks,
  `declaredAwardsWeightClass` y `bodyWeight`). `declaredAwardsWeightClass`
  lleva la categoría oficial del pesaje cuando está cargada; si no, la
  categoría declarada en la inscripción. `bodyWeight` usa el peso del pesaje
  cuando está cargado; si no, el peso declarado. Ninguno de los dos se pisa
  al cargar el otro. `session` es la jornada, `flight` la tanda y `platform`
  la plataforma ya asignadas en la grilla. `lot` es el orden por nombre
  dentro de esa tanda; sin tanda queda vacío. La plantilla `official`/`audit` no se descarga si falta
  una columna.
  Una celda sin dato queda vacía;
  la columna no se omite. Fechas `DD/MM/YYYY`. El peso conserva decimales.
  La auditoría de división va en la hoja Summary, no en el header de importación.
  `format=json` incluye `divisionMismatch` y `divisionOpenUpgrade` en readiness.
- **Studio Lifters (UI Inscripciones):** cada columna se puede incluir o
  sacar. Los presets `audit` y `official` marcan el header completo de
  LiftingCast; `minimal` y `contact` arrancan con un subconjunto. El Excel
  descarga exactamente las columnas marcadas, en el orden del template, con
  celda vacía si el dato no está. Siguen el filtro de filas
  (`all`/`complete`/`incomplete`), resaltar vacíos, freeze y la hoja
  **Summary**. Opciones en query (`preset`, `columns`, `rowFilter`,
  `highlightEmpty`, `freezeHeader`, `includeSummarySheet`) y persistidas en
  `localStorage` (`plu-lifters-export-options-v1`).

## Columnas admin

```
atleta, documento, email, telefono, pais, provincia, ciudad, gimnasio, sexo,
fecha_nacimiento, division, division_inscrita, division_desajuste,
division_open_upgrade, segunda_division, modalidades, categoria, peso, codigo_afiliado, estado_afiliacion,
evento, estado_inscripcion, estado_pago, referencia_pago
```

## Columnas PLU USA

```
member_code, first_name, last_name, document_id, birth_date, gender,
country, state, city, gym, division, division_entered, division_mismatch,
division_open_upgrade, category, bodyweight, membership_year,
membership_status, membership_start, membership_expiration, event_name,
registration_status, payment_status
```

## Implementación

| Pieza | Rol |
|-------|-----|
| [`shared/ageDivision.js`](../shared/ageDivision.js) | Edad al día de referencia → división del sistema |
| [`shared/exportRows.js`](../shared/exportRows.js) | Builders + serializeCsv / serializeSpreadsheet |
| [`src/services/exportService.js`](../src/services/exportService.js) | Download en browser + re-exports |
| [`server/modules/athletes/supabaseAthleteRepository.js`](../server/modules/athletes/supabaseAthleteRepository.js) `adminExportDataset` | Query paginada con join |
| [`server/routes/athletes.js`](../server/routes/athletes.js) `GET /admin/export` | Auth + archivo |
| [`src/hooks/useAppData.js`](../src/hooks/useAppData.js) | Wiring + toast vacío/error/truncado |

Demo mode sigue armando el CSV en cliente desde el estado en memoria.

## Tablero en Excel de un evento

Bloque **Tablero en Excel** en el Resumen de la consola del evento (columna
derecha, debajo de Operación). Permiso `admin.exports.admin`; una cuenta por
evento no lo ve y el servidor le responde 403.

```
GET /api/exports/events/:slug/dashboard
```

Devuelve filas ya normalizadas (`shared/eventDashboard.js`) y el navegador arma
un `.xlsx` real (OOXML, `shared/eventDashboardWorkbook.js`, con `fflate`):

- **Tablero:** 8 indicadores (entradas válidas, recaudado, pendientes, público
  que ingresó, competidores confirmados y acreditados, escaneos, hora pico) y
  8 gráficos nativos (venta acumulada, tipo y estado, canal, ingresos por hora,
  por tanda, por división, acreditación por día, por puerta).
- **Filtros:** 5 desplegables (Día, Tipo de entrada, Canal, Sexo, División,
  nombres `fDia`…`fDivision`). Cada hoja de datos tiene una columna «En filtro»
  que vale 1 si la fila entra; indicadores y gráficos cuentan con ella.
- **Hojas de datos** con autofiltro: Entradas (una fila por persona: un juego de
  2 QR cuenta una vez), Competidores, Ingresos, Órdenes. Más «Cálculos» y
  «Cómo usar».
- **Excel y Google Sheets:** solo funciones de 2007 (COUNTIFS, SUMIFS, INDEX,
  MATCH, SEARCH, TEXT), sin macros ni matrices dinámicas. Cada fórmula lleva su
  valor calculado (filtros en «Todos») para que la vista previa de Drive muestre
  números, y el libro pide recálculo completo al abrirse.
- **Reglas:** hora argentina; los escaneos anteriores a las 00:00 del primer
  día del evento son pruebas de la puerta y no cuentan, ni el acceso a la zona
  de calor (`warmup:`, como en la planilla de puerta); con un día elegido,
  «Público que ingresó» cuenta a quien entró ese día; montos de órdenes en
  otra moneda no se suman a los pesos.
- **Rótulos de día:** siempre «Sáb 12/12 · Día 1» (o «Día N»). Un rótulo como
  «Domingo 13/12» lo toma Google Sheets como fecha al elegirlo y el filtro da
  cero.
- **Privacidad:** no lee ni devuelve mail, teléfono ni DNI; el operador de la
  puerta va sin id interno (y sin dominio si es un mail).
- **Lectura:** consultas comunes paginadas de a 1 000 filas por clave
  (`id > último`, estable aunque entren escaneos mientras se lee; tope 20 000
  por tabla; si se pasa, `truncated` y el panel lo avisa). No necesita migración.
  Mismo limitador que Participantes y auditoría `event.dashboard_exported`; sin
  auditoría no se entregan datos.

## Listado a medida

Bloque **Armá tu listado** del centro de exportaciones. Permiso
`admin.exports.admin`.

- **Personas:** afiliados vigentes, con alguna afiliación, sin afiliación
  vigente, afiliados sin talle, todas las cuentas y cada evento. Los grupos se
  suman o se cruzan. No cuentan las inscripciones en borrador ni canceladas.
- **Datos:** catálogo de `shared/peopleExport.js`. El nombre va siempre; el
  resto se elige, se ordena y puede agrupar el listado.
- **Formatos:** PDF, Excel, CSV y mails para copiar (sin repetir ni rebotados).
  El PDF (`shared/peoplePdf.js`) usa tabla vertical, tabla horizontal o una
  ficha por persona según el ancho que piden los datos elegidos.

```
POST /api/exports/people/count   { groups, match }
POST /api/exports/people         { groups, match, fields, groupBy, format }
```

La API entrega solo los campos pedidos y registra `people.exported` con grupos,
campos, formato y cantidad; sin auditoría no hay datos. `count` devuelve
cantidades, sin datos personales, y no se audita. La última combinación queda en
el navegador (opciones, nunca personas).

## Participantes de un evento (§16 acreditación)

Panel **Exportar participantes** en la pestaña Inscripciones del evento. Permiso
`admin.exports.admin`; el rol por evento y la cuenta de puerta no lo ven y el
servidor les responde 403.

```
GET /api/exports/events/:slug/:dataset?format=preview|csv|xlsx|pdf|print
```

| Juego de datos | Qué trae |
|---|---|
| `participants` | Una fila por persona: competidores (inscripciones) y público (entradas; un juego de varias credenciales cuenta una vez), con primer ingreso, puerta y cantidad de ingresos |
| `records` | Cada ingreso confirmado (`check_ins`) con hora, puerta y operador |
| `incidents` | Incidencias de la puerta (`checkin_incidents`) |
| `sync_conflicts` | Ingresos que un puesto sin señal subió y el servidor rechazó (`checkin_scan_events` offline no admitidos). Mismo criterio que `rejectedOffline` del Command Center: sin las filas de planilla de papel |
| `paper_rejections` | Filas de una planilla de papel que el servidor rechazó al digitalizarla (`device_id` `paper:<listado>`): un error de tipeo no es un conflicto de la puerta, pero el supervisor lo revisa |

**Instantánea consistente.** Todo sale de `staff_get_event_export_snapshot`
(migración `20271231100000`), una función `stable`: todas sus sentencias leen
la misma foto aunque se esté escaneando en la puerta. `cutoff` es ese
instante y va impreso en cada archivo ("datos al …"). Tope 20 000 filas por
foto; si se corta, `truncated` y la UI lo avisa.

**Una consulta por descarga.** Recortes, filtros (categoría, acceso, rango
alfabético con la misma regla que el listado de contingencia, búsqueda sin
tildes), orden y columnas se aplican en el navegador sobre la foto. Al
descargar se pide una foto nueva con `format`, así la auditoría
(`event.participants_exported`: dataset, formato, filas, corte) dice qué
salió. Sin auditoría no se entregan datos. Limitador propio
(`eventExportLimiter`, 30 cada 10 min) además de `staffLimiter`; respuesta
`no-store`, sin URLs públicas ni archivos guardados en el servidor.

**Recortes de participantes:** todos, competidores habilitados (`confirmada`),
competidores pendientes (`borrador`, `pendiente_pago`, `observada`), entradas
emitidas, válidas (`pagada`) y canceladas, acreditados (con ingreso) y no
acreditados (habilitados sin ingreso). No hay "entradas revocadas": el
modelo de entradas no tiene ese estado (una entrada anulada queda
`cancelada`).

**Formatos:** CSV (BOM, `neutralizeCsvFormula`), Excel `.xlsx`
(`write-excel-file`, todo como texto), PDF A4 apaisado
(`createExportTablePdf`: encabezado repetido, "uso interno", N / M, banda por
categoría si se ordena por categoría) y vista de impresión (iframe del mismo
origen armado con DOM, encabezado de tabla repetido, filas sin cortar).
Medido: PDF de 5 000 filas en ~0,3 s; la foto de 10 000 personas en ~140 ms y
3,2 MB.

**Vigencia del QR** (columna marcada por defecto, solo para entradas): responde
"si compro un QR de un día, ¿para qué días vale?". La base manda la regla del
tipo de entrada (`qr_validity_mode`, días de `ticket_type_days`,
`access_usage_mode`, duración o ventana), el día elegido de la fila
(`chosen_event_day_id`) y la excepción de acceso si staff la cargó;
`qrValidityLabel` arma la frase con la misma regla que la puerta
(`resolveTicketAccessUsageMode`). Ejemplos: "Solo sáb 12/12"; "sáb 12/12 y dom
13/12 · un ingreso por jornada"; "sáb 12/12 y dom 13/12 · un solo ingreso en
total"; "Un solo día a elección: sáb 12/12 o dom 13/12" (y, una vez que entró,
"dom 13/12 (el día en que entró)"); "12 h desde el pago"; "Excepción de acceso:
del … al …". La foto de 10 000 personas con esta columna: ~205 ms en local.
Test: `tests/qrValidityLabel.test.js`.

**Datos personales:** nombre y últimos 4 dígitos del documento
(`***1222`). Nunca el documento completo, el token del QR ni el código de
puerta (lo verifica la propia migración). El operador se reduce en la base
(`plu_private.export_actor_label`): `scanned_by_label`/`actor_label` guardan
`<userId>:<email>` o `Nombre · email`, y al archivo sale el nombre o la parte
local del email, nunca el id ni el email completo. En los ingresos cargados
desde una planilla, la puerta dice `Planilla <listado>`, el operador es la
cuenta que digitalizó y las iniciales anotadas en el papel van en su propia
columna (`metadata.paper.operator` del intento). Para cotejar identidad con DNI
completo está el padrón de puerta (`door-roster`).

Piezas: `server/routes/exports.js`, `src/services/participantsExport.js`,
`src/components/admin/AdminEventExports.jsx`. Tests:
`tests/api.exports.test.js`, `tests/participantsExport.test.js`,
`tests/adminEventExports.render.test.jsx`.

## Target (follow-up)

- Registrar cada export en tabla `Export` (auditoría).
- Sección Admin **Exports** dedicada (hoy es placeholder; los botones viven en Inscripciones).
- `first_name` / `last_name` explícitos en schema (el split de `fullName` tiene limitaciones).

## OpenPowerlifting

Para resultados de competencia, alinear columnas con [spec OpenPowerlifting](https://openpowerlifting.gitlab.io/opl-csv/bulk-csv-docs.html).
