# Sonido del reel

Sin música: la voz manda, los pitidos reales del puesto la acompañan y la interfaz apenas se siente.
Regla general: si un sonido de interfaz se nota como "efecto", está alto o sobra.

## Archivos

`assets/sfx-ui/` sale de `python scripts/sfx-ui.py`, sintetizado en local con semilla fija. Son
48 kHz, mono, con pico en −1 dBFS.

`data-volume` está calculado con la voz normalizada a ~1.0 y la toma cerca de −18 LUFS. Si la voz
queda más baja o más alta, mové todos estos valores juntos.

| Archivo | Qué es | Dónde va | vs. voz | `data-volume` |
|---|---|---|---|---|
| `tap.wav` (50 ms) | toque en vidrio, con cuerpo | cuadro en que el aro se cierra sobre el botón | −14 dB | 0.20 |
| `swipe.wav` (250 ms) | dedo que arrastra | arranque del deslizamiento entre los dos QR del entrenador | −16 dB | 0.12 |
| `whoosh-in.wav` (320 ms) | barrido que crece hasta el corte | empieza 0,30 s antes del corte; termina en el corte | −12 dB | 0.18 |
| `whoosh-out.wav` (320 ms) | barrido que se aleja | empieza en el corte | −12 dB | 0.18 |
| `sheet.wav` (300 ms) | hoja que sube (pase de puerta) | arranque de la subida del pase | −20 dB | 0.06 |
| `print.wav` (600 ms) | el QR que se imprime de arriba a abajo | inicio del barrido de impresión (s2, local 2,8 s) | −18 dB | 0.23 |
| `lock.wav` (200 ms) | el candado que cede | salida del pase sellado (s2, local 2,55 s) | −14 dB | 0.25 |
| `hit.wav` (420 ms) | golpe grave suave | sólo el título de apertura; una vez en todo el reel | −8 dB | 0.21 |

Los sonidos del puesto (`assets/sfx/`) son los reales de la app y son protagonistas: quedan a unos
−6 dB de la voz, como ya están (0.55–0.9). Van un cuadro después de cada estado, según
`marks.json`.

## Para que no suene a IA

- **Barridos:** whoosh sólo en los cortes grandes (el pase que empuja hacia el QR y entra el
  puesto). No en cada escena. Un par in/out por corte como máximo.
- **Separación:** nunca dos sonidos de interfaz a menos de 150 ms entre sí, y ninguno encima de un
  pitido del puesto. El pitido real siempre gana.
- **Sin "audio-logo":** el golpe grave va una sola vez, en la apertura.
- **Volumen:** debajo de la voz sin excepción. Si al escuchar en el parlante del teléfono el tap o
  el swipe se oyen como efecto, bajalos 3 dB.
- **Graves:** el golpe tiene armónicos entre 150 Hz y 1 kHz para que se escuche en el parlante del
  teléfono; el resto de los sonidos no tiene nada por debajo de 150 Hz.

## Master

`bash scripts/master.sh renders/entrada.mp4 renders/salida-ig.mp4`

Entrega −14 LUFS integrado y ≤ −1 dBTP, medidos ya en AAC 320k estéreo a 48 kHz. El video no se
recodifica y el archivo lleva +faststart.

Hace pasadas de ganancia más un limitador sobremuestreado hasta quedar a ±0,2 LU del objetivo, e
imprime cada pasada y el resultado final.

Probado sobre `reel-entrada-60s-filmado.mp4`: dio −14,1 LUFS y −1,1 dBTP en 7 pasadas. Ese render
todavía no tiene voz: son sólo los pitidos, así que necesitó +17,7 dB y bastante limitador. Con la
voz real la ganancia va a ser chica y el limitador casi no va a trabajar.

Si una pasada muestra más de ~8 dB de ganancia con voz, revisá el nivel de la toma antes de
masterizar.
