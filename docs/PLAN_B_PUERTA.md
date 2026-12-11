# Plan B de la puerta — hoja para imprimir

Una página para cada puesto y para el responsable de puerta. El detalle técnico
está en [`EVENT_DAY_RUNBOOK.md`](./EVENT_DAY_RUNBOOK.md) y el protocolo por
escenario, con la fuente de cada paso, en
[`PROTOCOLO_PUERTA.md`](./PROTOCOLO_PUERTA.md); esto es lo que hace la persona
que está en la fila. Textos de pantalla verificados contra el código el
11/12/2026.

**Regla de oro:** ante la duda, la persona **no pasa** y va a la **mesa de
ayuda**. La fila no se discute en la fila.

---

## Nivel 1 — Todo funciona

Escanear el QR (celular o PDF impreso). **Leer el QR no deja pasar a nadie:**
sale la ficha **azul "Cotejá y confirmá el ingreso"**. Miro la cara (si es
competidor trae foto) o el nombre. Si coincide, **Confirmar ingreso**; si no,
**No pasa**. Después la pantalla decide:

| Pantalla | Qué hago |
|---|---|
| Verde **Ingreso registrado correctamente** | Pasa |
| Ámbar **Ingreso registrado hace X s** | Era el ingreso que quedó en duda en este teléfono. Si es la misma persona, pasa; si es otra, mesa de ayuda |
| Rojo **Ya ingresó** (con hora y puerta) | No pasa. Mesa de ayuda con esa hora y puerta |
| Rojo **Esta credencial es de otro evento** | No pasa |
| Ámbar **No pudimos confirmar el ingreso** / **El servidor no respondió** | Escaneo **el mismo código** otra vez. No es rechazo ni ingreso |
| Rojo **Credencial no encontrada** | Pido el **código XXX-XXX** o busco por **DNI**. Si no aparece, mesa de ayuda |
| Rojo **Código inválido** | No es un QR de PLU: le pido el QR de su cuenta o de su entrada |
| Rojo **No habilitado para ingresar** / **Este QR ya venció** / **Este QR todavía no está vigente** | No pasa. Mesa de ayuda |
| Ámbar **Esta credencial no abre esta zona** | Le indico a qué puerta ir |

El QR no lee (pantalla rota, papel arrugado, poco brillo): primero que suba el
brillo y lo aleje un palmo. Si igual no lee:

1. Pestaña **Código**: el **XXX-XXX** del PDF de la entrada o de la credencial
   del atleta en su cuenta. Pasa por el mismo control que el QR.
2. Sin código: pestaña **DNI**, con el **documento en la mano** y el número
   completo. La ficha dice "Encontrado por DNI": cotejo número y nombre antes
   de confirmar.
3. Nada de eso aparece: mesa de ayuda.

## Nivel 2 — Se cae Internet en mi puesto

El puesto sigue con la lista que bajó mientras tenía señal. La nube de arriba a
la derecha dice **Sin conexión**.

- **Solo QR.** Sin señal el código XXX-XXX, el `TCK-` y el DNI **no se
  validan** ("Sin señal el código dictado no se valida" / "Sin señal no se busca
  por DNI"): mesa de ayuda.
- **Pase de 1 día: no pasa sin señal.** Sale en rojo "Esta credencial se
  confirma con internet. No se puede dejar pasar sin señal.": mesa de ayuda o
  planilla de papel. El pase de 2 días y los competidores sí pasan.
- Igual sale la ficha azul y confirmo. **Pasa · guardado sin señal** (verde con
  borde punteado): pasa. El ingreso se envía solo cuando vuelve la señal.
- **No está en la lista** / **Sin lista en el teléfono**: no es fraude. No pasa
  y va a la mesa de ayuda.
- **No cierro el puesto ni la app** con ingresos pendientes: sin señal, el
  botón Salir no me deja.
- Aviso al responsable de puerta.
- **Todo pendiente se envía el mismo día, antes de la medianoche.** Si la nube
  dice "N por sincronizar", llevo el teléfono a un lugar con señal y toco la
  nube → **Enviar ahora**, hasta que diga **Todo sincronizado**.
- Si la nube se pone en rojo **"N para revisar"**: son personas que entraron
  sin señal y el sistema no las registró (ya habían entrado por otra puerta,
  fuera de vigencia…). La abro, veo nombre y motivo, y aviso al responsable.

> **Por qué importa la medianoche.** Un ingreso sin señal que llega al sistema
> después de las 00:00 **no se registra como ingreso**: queda "para revisión"
> y hay que contarlo aparte. (El pase de 1 día no entra en la cola sin señal:
> ver arriba.) Lo mismo vale para las planillas de papel del Nivel 3.

## Nivel 3 — Sin Internet más de 5 minutos, o la app no anda

Lo decide **solo el responsable de puerta**.

1. **Parte la fila por la primera letra del nombre tal como figura en la
   entrada** (ej. A–M y N–Z): un rango por puesto. Es el orden del listado
   impreso: "Jorge Guillermo Galván" está en la **J**, no en la G. Cada puesto
   atiende solo su rango. Quien no es de mi rango, va al otro puesto.
2. Cada puesto usa **su listado impreso** de su rango (Check-in → "Lista
   completa en PDF", con iniciales desde/hasta y "A4 para imprimir"; sale con
   número `LST-…`). Hay **una sola copia activa por rango**; si se reimprime,
   la vieja se retira.
3. Verifico: QR o código de puerta coincide con una fila **sin marcar** del
   listado, y el nombre coincide con el documento.
4. Marco casillero, **hora** e **iniciales**. Lo que no cierra (no figura, ya
   está marcado, nombre distinto) va a la **hoja de incidencias**, no se
   resuelve en la fila.
5. Al terminar, el responsable **digitaliza las planillas el mismo día, antes
   de la medianoche**, desde el panel del evento → Zonas y seguridad →
   **Papel** → "Digitalizar planilla en papel". Ese cuadro toma **todas** las
   horas como del día en que se carga: una planilla del sábado cargada el
   domingo entra como del domingo. Si hay que cargar otro día, usar el Excel
   (punto 6) con el día correcto.
6. Si se usó la **planilla de puerta completa en Excel** (Zonas y seguridad →
   Papel → "Planilla en Excel"), se sube ese mismo archivo marcado en
   "Cargar la planilla marcada": cada fila con algo en **Ingresó (X)** se
   carga sola por el mismo camino. Con **Hora**, el ingreso queda con esa hora;
   con la X sola, entra con el **día de las marcas** y queda como "hora no
   anotada" (registra la hora de la carga, no inventa otra). Si el **día de las
   marcas** no es hoy, esas filas quedan **a revisión** (no cuentan como
   ingreso) y el pase de 1 día queda trabado en ese día. Antes de enviar
   muestra cuántas filas están marcadas y cuáles no se entienden (sin código,
   código repetido, hora ilegible).
7. **Lista del puesto en el teléfono.** Cada guardia baja desde su puesto
   (abajo, "Respaldo sin sistema" → **Bajar lista (PDF)**, con señal; hasta 6
   descargas cada 10 minutos) la lista de quienes hoy pueden entrar por su
   puerta: **un renglón por persona** con casillas **Entró** y **Hora**,
   nombre, tipo, días, la **primera mitad del código** (ABC-•••) y los
   **últimos 4 del DNI**. El código entero no va: abre la puerta dictado, y un
   PDF reenviado o un teléfono perdido daría los de toda la zona. Si alguien
   dicta el código, se coteja que empiece igual y que el nombre y los últimos 4
   coincidan. Si un renglón ya trae día y hora impresos (pase de 2 días o
   competidor que ya entró): si es de **hoy**, ya entró; si es de **otro día**,
   puede entrar. Se abre sin señal y se busca con la lupa del lector de PDF.
   Las marcas se hacen en la misma hoja (impresa) o en papel aparte; esta lista
   **no trae la referencia** `TCK-`/`INS-` para digitalizar: el responsable
   carga por el listado `LST-` o la planilla Excel. Es de uso interno: no se
   reenvía.

## Prohibido

- Dejar pasar con una captura que "parece" válida sin escanearla ni buscarla.
- Tocar **Confirmar ingreso** sin mirar la cara o el nombre de la ficha.
- Marcar dos veces una misma fila o atender a alguien de otro rango "por las
  dudas".
- Compartir la cuenta del puesto entre dos teléfonos.
- Confirmar pagos en la puerta: quien dice que pagó y no tiene entrada va a la
  mesa de ayuda.
- **Forzar ingreso por vigencia** (solo desde la mesa o el panel; el puesto no
  fuerza) a una entrada de **1 día** sin que el responsable confirme antes que
  no ingresó el otro día. Un "Ya ingresó" no se puede forzar en ningún lado.

---

## Antes de abrir (responsable de puerta)

- [ ] Cada puesto abierto **con señal** (baja la lista y ajusta el reloj).
- [ ] Cada cuenta con **su zona** asignada.
- [ ] Teléfonos cargados, batería externa por puesto y un teléfono de repuesto
      con cuenta de puerta propia.
- [ ] Listados impresos por rango (Check-in → Lista completa en PDF, A4) y
      hoja de incidencias, en un sobre por puesto.
- [ ] Planilla de puerta completa en Excel (Zonas y seguridad → Papel) bajada
      el mismo día, con todos: competidores y entradas, con código de puerta.
- [ ] Cada guardia bajó la **lista del puesto en PDF** y la abrió una vez sin
      señal (modo avión) para comprobar que se ve.
- [ ] Al cambiar de guardia: **tocar Salir con señal** antes de pasar el
      teléfono. Sin señal y con ingresos pendientes, Salir no deja.
- [ ] Simulacro de 10 minutos con la **Hoja de QR de práctica** del tutorial
      del puesto (no registra nada): un ingreso bueno, uno repetido, uno con
      código de puerta y uno con el puesto en modo avión. "Otro evento" no tiene
      QR de práctica.
- [ ] Avisar a los asistentes: **llevar el PDF descargado** (funciona sin
      señal) o impreso.

## Cierre de cada jornada (responsable de puerta)

Antes de guardar los teléfonos, **y siempre antes de la medianoche**:

- [ ] Cada puesto, **con señal**, muestra la nube **Todo sincronizado**. Si
      alguno tiene "N por sincronizar", se resuelve ahora, no mañana.
- [ ] Si una nube tiene **"N para revisar"**, se abre, se anotan nombre y
      motivo en la hoja de incidencias.
- [ ] Si hay "ingresos de otra cuenta" en un teléfono, entra con esa cuenta y
      los envía.
- [ ] Planillas en papel del día digitalizadas.
- [ ] Hoja de incidencias entregada a la mesa de ayuda.
