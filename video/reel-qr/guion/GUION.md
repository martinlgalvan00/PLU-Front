# Guion — "Así funciona tu QR" (~50 s: tu cara y después el paso a paso)

> Generado por `scripts/build.mjs` desde el mismo guion que arma el video. Para cambiar una frase,
> cambiala ahí y volvé a correr `npm run build`: el video, este archivo y el teleprompter quedan iguales.

Grabás **una sola toma, a tu ritmo**, con el teleprompter (`guion/teleprompter.html`): muestra **una frase
por pantalla**; la leés, hacés **un segundo de silencio** (ahí corto) y pasás con espacio o un clic. Si te
trabás, volvé con ← y repetí la frase entera.

## Qué decís (166 palabras, ~75 s)

1. ¿Vas al Pitbull y no sabés cómo funciona el QR? Te lo explico rápido.  *(se ve tu cara)*
2. Comprás la entrada en la web, pagás, y cuando se acredita te aparece el QR en Mis entradas y en tu mail.
3. ¿No la compraste antes? En la puerta pagás en efectivo y te dan el QR al toque.
4. Si sacás entrada de entrenador, te llegan dos QRs: entrada en calor y puerta. Valen juntos, el mismo día.
5. Si competís, tu QR es tu credencial: dice «En vivo» con la hora corriendo, así que una captura no sirve.
6. En la puerta tocás «Mostrar en la puerta» y subís el brillo. Si no lo lee, dictás el código.
7. Seguridad escanea y ve tu nombre, tu entrada y, si competís, tu foto.
8. Te confirman, se pone en verde y pasaste.
9. Si sale rojo, algo no da, como un QR ya usado. Y aunque se corte internet, el puesto sigue.
10. Así que ya sabés: brillo alto, DNI a mano, ¡y nos vemos en el Pitbull!  *(se ve tu cara)*

## Cómo se ve

- **Bloque 1:** tu cara en pantalla completa, con el título arriba. Es el gancho.
- **Bloques 2 a 9:** el paso a paso a pantalla completa (la compra, tu QR, el pase del
  atleta y lo que ve Seguridad) con tu voz encima y los subtítulos. Tu cara no se ve.
- **Bloque 10:** placa final con la fecha y las marcas; se oye tu despedida.

## Cómo grabar

- **Teléfono vertical**, 1080p a 30 fps, a la altura de los ojos, sobre un soporte.
- **Encuadre de pecho para arriba**, cara al centro y aire arriba de la cabeza (el título va arriba).
- Tu cara solo se ve en el bloque 1, pero grabá todo de corrido: la voz de toda la toma es la del video.
- **Luz de frente** (ventana o lámpara detrás de la cámara), fondo simple, lugar silencioso; micrófono
  corbatero si tenés, si no el teléfono a menos de 50 cm.
- 1 segundo de silencio al principio y al final.
- Dejá el archivo en `video/reel-qr/raw/toma.mp4` (o `.mov`) y avisame.

## Después (lo hago yo)

1. `npm run transcribe` (Whisper local, gratis) → `transcript.json` con tus palabras y sus tiempos.
2. `npm run build`: cada bloque usa el tramo donde lo dijiste, sin los silencios; los subtítulos son
   tus palabras. Si repetiste algún bloque y el corte automático agarra el intento malo, se fija a mano
   en `raw/cortes.json`.
3. Reviso cuadros, nivelo la voz y renderizo.

Las personas en pantalla son ficticias: Lucía Ferraro (entrada) y Martina Rivas (atleta).
