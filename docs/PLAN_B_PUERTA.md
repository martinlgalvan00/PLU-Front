# Plan B de la puerta — hoja para imprimir

Una página para cada puesto y para el responsable de puerta. El detalle técnico
está en [`EVENT_DAY_RUNBOOK.md`](./EVENT_DAY_RUNBOOK.md); esto es lo que hace
la persona que está en la fila.

**Regla de oro:** ante la duda, la persona **no pasa** y va a la **mesa de
ayuda**. La fila no se discute en la fila.

---

## Nivel 1 — Todo funciona

Escanear el QR (celular o PDF impreso). La pantalla decide:

| Pantalla | Qué hago |
|---|---|
| Verde **Ingresó** | Pasa |
| **Ya usada** (con hora y puerta) | No pasa. Mesa de ayuda con esa hora y puerta |
| **No corresponde a este evento** | No pasa |
| **Resultado incierto** | Escaneo **el mismo código** otra vez. No es rechazo ni ingreso |
| **No encontrada** | Pido el **código de puerta** (6 caracteres, está en el PDF) o busco por DNI. Si no aparece, mesa de ayuda |

El QR no lee (pantalla rota, papel arrugado, poco brillo): tipeo el **código de
puerta** del PDF. Vale lo mismo que el QR y pasa por el mismo control.

## Nivel 2 — Se cae Internet en mi puesto

El puesto sigue con la lista que bajó mientras tenía señal.

- **Pasa · guardado sin señal**: pasa. El ingreso se envía solo cuando vuelve
  la señal.
- **No está en la lista del teléfono** / **Sin lista guardada**: no es fraude.
  No pasa y va a la mesa de ayuda.
- **No cierro el puesto ni la app** con ingresos pendientes.
- Aviso al responsable de puerta.
- **Todo pendiente se envía el mismo día, antes de la medianoche.** Si el
  chip dice "N por sincronizar", llevo el teléfono a un lugar con señal y toco
  **Enviar ahora** hasta que diga "No hay ingresos esperando en este teléfono".

> **Por qué importa la medianoche.** Las entradas de **1 día** ("sea día 1 o
> día 2") quedan trabadas en el día en que se usan. Un ingreso del sábado que
> llega al sistema después de las 00:00 **no traba el sábado** y la entrada
> queda libre para volver a entrar el domingo. Lo mismo vale para las planillas
> de papel del Nivel 3.

## Nivel 3 — Sin Internet más de 5 minutos, o la app no anda

Lo decide **solo el responsable de puerta**.

1. **Parte la fila por la primera letra del nombre tal como figura en la
   entrada** (ej. A–M y N–Z): un rango por puesto. Es el orden del listado
   impreso: "Jorge Guillermo Galván" está en la **J**, no en la G. Cada puesto
   atiende solo su rango. Quien no es de mi rango, va al otro puesto.
2. Cada puesto usa **su listado impreso** (padrón o listado de entradas de su
   rango). Hay **una sola copia activa por rango**; si se reimprime, la vieja se
   retira.
3. Verifico: QR o código de puerta coincide con una fila **sin marcar** del
   listado, y el nombre coincide con el documento.
4. Marco casillero, **hora** e **iniciales**. Lo que no cierra (no figura, ya
   está marcado, nombre distinto) va a la **hoja de incidencias**, no se
   resuelve en la fila.
5. Al terminar, el responsable **digitaliza las planillas el mismo día, antes
   de la medianoche**, desde el panel del evento → Zonas y seguridad → En vivo
   → "Digitalizar planilla en papel". Una planilla del sábado cargada el
   domingo traba el domingo, no el sábado.
6. Si se usó la **planilla de puerta completa en Excel** (Zonas y seguridad →
   Papel → "Planilla en Excel"), se sube ese mismo archivo marcado en
   "Cargar la planilla marcada": cada fila con algo en **Ingresó (X)** se
   carga sola por el mismo camino. Con **Hora**, el ingreso queda con esa hora;
   con la X sola, entra con el **día de las marcas** y queda como "hora no
   anotada" (registra la hora de la carga, no inventa otra). Antes de enviar
   muestra cuántas filas están marcadas y cuáles no se entienden (sin código,
   código repetido, hora ilegible). Elegir bien el **día de las marcas**: es
   el que traba los pases de 1 día.
7. **Lista del puesto en el teléfono.** Cada guardia baja desde su puesto
   (abajo, "Respaldo sin sistema" → **Bajar lista (PDF)**) la lista de quienes
   pueden entrar por su puerta: nombre, tipo, días, la **primera mitad del
   código** (ABC-•••) y los **últimos 4 del DNI**. El código entero no va: abre
   la puerta dictado, y un PDF reenviado o un teléfono perdido daría los de
   toda la zona. Si alguien dicta el código, se coteja que empiece igual y que
   el nombre y los últimos 4 coincidan. Se abre sin señal y se busca con la lupa del lector
   de PDF. Las marcas van en papel (nombre o código, hora, iniciales) y las
   carga el responsable. Se baja **con señal al empezar el turno** y se abre
   una vez para que quede en el teléfono. Es de uso interno: no se reenvía.

## Prohibido

- Dejar pasar con una captura que "parece" válida sin escanearla ni buscarla.
- Marcar dos veces una misma fila o atender a alguien de otro rango "por las
  dudas".
- Compartir la cuenta del puesto entre dos teléfonos.
- Confirmar pagos en la puerta: quien dice que pagó y no tiene entrada va a la
  mesa de ayuda.
- **Forzar ingreso por vigencia** a una entrada de **1 día** sin que el
  responsable confirme antes que no ingresó el otro día: el forzado no traba el
  día y la entrada podría entrar dos veces.

---

## Antes de abrir (responsable de puerta)

- [ ] Cada puesto abierto **con señal** (baja la lista y ajusta el reloj).
- [ ] Teléfonos cargados, batería externa por puesto y un teléfono de repuesto
      con cuenta de puerta propia.
- [ ] Listados impresos por rango (padrón en PDF desde Zonas y seguridad →
      Documentos) y hoja de incidencias, en un sobre por puesto.
- [ ] Planilla de puerta completa en Excel (Zonas y seguridad → Papel) bajada
      el mismo día, con todos: competidores y entradas, con código de puerta.
- [ ] Cada guardia bajó la **lista del puesto en PDF** y la abrió una vez sin
      señal (modo avión) para comprobar que se ve.
- [ ] Al cambiar de guardia: **tocar Salir con señal** antes de pasar el
      teléfono. Sin señal la sesión anterior puede quedar abierta.
- [ ] Simulacro de 10 minutos: un ingreso bueno, uno repetido, uno de otro
      evento, uno con código de puerta y uno con el puesto en modo avión.
- [ ] Avisar a los asistentes: **llevar el PDF descargado** (funciona sin
      señal) o impreso.

## Cierre de cada jornada (responsable de puerta)

Antes de guardar los teléfonos, **y siempre antes de la medianoche**:

- [ ] Cada puesto, **con señal**, muestra "No hay ingresos esperando en este
      teléfono". Si alguno tiene "N por sincronizar", se resuelve ahora, no
      mañana.
- [ ] Si hay "ingresos de otra cuenta" en un teléfono, entra con esa cuenta y
      los envía.
- [ ] Planillas en papel del día digitalizadas.
- [ ] Hoja de incidencias entregada a la mesa de ayuda.
