# REVIEW — v1 (10/12/2026)

Render: `renders/reel-venta-v1.mp4`, 1080×1920, 31,5 s, H.264 + AAC, 8,6 MB.

## Decisiones
- Reel de **venta**, no tutorial: compra → pago → comprobante → QR → puerta → precio y dónde comprar.
  Sin cara ni voz (salir el 11/12 sin esperar una toma) y sin música.
- Precios, tipos y medios: los publicados en powerliftingunited.ar/entradas el 10/12 (1 día $17.000,
  2 días $24.000, entrenador $27.000/$37.000; transferencia y efectivo en la sede, sin Mercado Pago).
  Story `Demo/ReelVenta` (src/pages/TicketsPage.reel.demo.stories.jsx); compradora ficticia.
- Billetera re-filmada: la de video/entrada-flujo decía "Sede: Maximal Strength Club" (dato de story);
  ahora "La Troupé, Banfield". La toma de la puerta (gate.mp4) es la de entrada-flujo.
- El checkout de la demo muestra "Titular: Solicitar a administración" (sin el titular real): un
  fundido abajo lo tapa en el tramo del alias, y el reencuadre lo deja bajo la banda en el resto.
- No se dice cuánto tarda la validación (la app dice "hasta 48 h" y el torneo es en ~36 h) ni el
  cupo restante (envejece): se dice "Cupo limitado".

## Medido
- check: 0 errores reales. Quedan `text_occluded` en 5,27 s y 22,82 s: mirados, son la máscara del
  titular a mitad de su entrada / texto entero visible (falsos positivos). `panel_out_of_canvas` por
  los empujes de cámara, a propósito.
- Sonido (`hyperframes audio`): toques en cada tap, barrido en el corte QR → puesto, nota azul y las
  tres notas del verde, golpe en el cierre. Medido, no escuchado. Sin voz ni música: el nivel
  integrado es bajo (sólo efectos).

## Mirado
Un cuadro por segundo del render: cada tramo legible a ancho de teléfono; precio visible en 0 s
(miniatura), 3–4 s y el cierre; ningún texto fuera de 168–1330 px.

## Lo más flojo / con más tiempo
- Cierre: la mitad de abajo queda vacía (zona de la UI de Instagram, a propósito).
- Con música baja o la voz del usuario en los primeros 2 s rendiría más en redes.
- "Válida únicamente: Día 1 · Día 2" en la tarjeta de 1 día es texto de la app (también en producción).
