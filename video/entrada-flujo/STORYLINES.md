# Reel "Flujo de la entrada" — tres guiones

Vertical 1080×1920, 45–60 s, sin locución (la voz la pone el tramo con la cara del usuario), títulos grandes,
música suave + los sonidos REALES del puesto sintetizados desde `src/lib/checkinFeedback.js`.
Todas las pantallas son capturas reales (Storybook + Playwright con datos ficticios: Lucía Ferraro,
Martina Rivas), nunca dibujadas. Pieza complementaria del reel de 30 s para clientes de la sesión plu-front-2e.

Hechos de base (de `es.js` → `securityGate.station.guide` y `checkinFeedback.js`):
- Leer el QR no deja pasar a nadie: entra cuando Seguridad confirma.
- Azul "Cotejá y confirmá" (una nota plana, 740 Hz) → Verde "Ingreso registrado" (tres notas que suben).
- Atleta: la ficha trae foto → cotejar la cara. Entrada / entrenador: sin foto → cotejar el nombre.
- Rojo "ya ingresó" (zumbido grave que cae, dos veces) muestra hora y puerta. Ámbar "no abre esta zona"
  (dos notas que bajan). Rojo "no encontrada". Verde punteado "guardado sin señal" (dos notas cortas).
- Pase del atleta: anillo que gira + "En vivo" con la hora corriendo (una captura tiene la hora quieta).
- Código XXX-XXX debajo del QR para cuando no lee. Sin QR ni código → mesa (el puesto no busca DNI/socio).
- Sin señal: el puesto sigue, guarda en el teléfono y envía solo al volver internet.

## A. Una entrada, de punta a punta (recomendado)

Recorrido de UNA entrada real, de la billetera al verde. Cadena de objetos: cada toma termina en lo que
abre la siguiente (el QR del cliente se vuelve el visor de la cámara de Seguridad; el verde se vuelve el
contador de ingresos). Se entiende sin sonido y tiene cortes naturales para intercalar la cara.

- Primeros 2 s: el teléfono de Lucía ya en pantalla, el QR imprimiéndose con el barrido; título
  "¿Qué pasa con tu QR en la puerta?".
- Beats: hook → billetera y pase de puerta (barrido, anillo en vivo, código XXX-XXX) → el QR entra al
  visor de Seguridad → ficha azul + nota plana ("todavía no entró") → cotejar: foto del atleta /
  nombre de la entrada → Confirmar → verde + tres notas → "¿y si…?" ráfaga de estados con su sonido
  (ya ingresó · no abre esta zona · no encontrada · sin señal) → claim "Leer no es entrar" → cierre PLU.
- Look: escenario oscuro de marca (tokens de `palette.css`), los teléfonos grandes y nítidos,
  la tipografía de la marca; el color de cada estado es el único acento.
- Sonido: cama musical baja; cada estado suena con su secuencia real, sincronizada al cuadro.

## B. El sonido es la puerta (el atrevido)

Organizado alrededor de los seis sonidos. Cada estado es un golpe: la forma de onda de sus notas se dibuja
en pantalla (sube = pasa, baja = esperá, grave = no) y debajo la ficha real de ese estado.

- Primeros 2 s: pantalla en negro roto por las tres notas del ingreso, con la onda subiendo y la palabra
  "Entró." — "Así suena alguien entrando al Pitbull".
- Beats: hook sonoro → "leer no es entrar" (nota plana + ficha azul) → verde → rojo ya ingresó →
  ámbar otra zona → verde punteado sin señal → "cada color, un sonido" en grilla que se arma → cierre.
- Look: tipografía gigante sobre campos de color de cada estado, cortes al pulso.
- Sonido: sin música; los tonos son la banda.

## C. Dos pantallas, un ingreso

Pantalla partida: arriba el teléfono del cliente, abajo el de Seguridad, sincronizados. Lo que pasa en
uno provoca algo en el otro. En el Confirmar se funden en una sola pantalla verde.

- Primeros 2 s: dos teléfonos enfrentados, el de arriba con el QR, el de abajo con "Listo para escanear".
- Beats: hook → cliente abre el pase / Seguridad apunta → ficha azul abajo, cliente espera arriba →
  cotejo → confirmar → fusión en verde → mitades vuelven para los casos (captura vs. en vivo,
  ya ingresó, otra zona, sin señal) → cierre.
- Look: dos mundos — cliente oscuro y Seguridad claro (como es la app real) — divididos por una línea.
- Sonido: música con pulso, tonos reales en cada evento.
