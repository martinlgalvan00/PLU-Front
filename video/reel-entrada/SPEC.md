# Reel "Tu entrada, en 30 segundos" — Pitbull Classic 2026

GOAL:    quien compró la entrada sabe dónde está su QR, cómo mostrarlo, qué abre, cómo canjear y qué
         pasa al entrar; termina con ganas de ir.
OUTPUT:  HyperFrames, 1080 x 1920, 30 fps. Vertical para Instagram/WhatsApp y la guía de Mis entradas.
TIME:    30 s x 30 = 900 frames. Voz del usuario (una toma continua de 30 s) + subtítulos quemados.
LOOK:    piel pública de la app (scripts/lib/tutorialSkin.mjs SKIN).
         ground: radial-gradient(110% 60% at 0% 0%, #101e30 0%, #05070a 64%), una sola luz arriba a la izquierda.
         ink #f5faff, secundaria #a8b7c8, reglas rgba(220,231,240,.12). Acento único: celeste #75bfea,
         sólo en el kicker, la regla de 72x4 y el aro del toque/sello.
         display: Barlow Condensed 700, mayúscula, 104 px, line-height .92, tracking 0.
         kicker: Poppins 600, 26 px, tracking .16em. Subtítulos: Poppins 600, 46 px, line-height 1.25.
         medium: pantallas reales de la app (capturas 3x de las stories, datos ficticios) como objetos
         con sombra drop-shadow(0 36px 70px rgba(0,0,0,.6)); nunca un mockup de teléfono chico.
OBJECTS: pase sellado (candado + cuenta regresiva), pase vivo (QR), botón «Mostrar en la puerta»,
         pase de puerta (QR grande + código), par del entrenador (dos zonas), beneficios
         (canjeado / por canjear), QR usado ("Ya ingresaste"), sello Pitbull x PLU.
MOTION:  enter power3.out 18 f; exit power2.in 9 f; cámara/push sine.inOut 12-24 f; titulares por
         máscara (clip-path inset desde abajo) 14 f y quietos después. Una jugada principal por plano.
         El QR se "imprime" (barrido de arriba a abajo, 20 f) como en la app.
SHOTS:   0-3.4    cara completa + "TU ENTRADA, EN 30 SEGUNDOS" ya en el cuadro 0 (es la miniatura)
         3.4-9.0  sellado (candado, 24 h antes) -> el pase se imprime con el QR
         9.0-14.6 toque en «Mostrar en la puerta» -> el pase de puerta sube como hoja; push al código
         14.6-19.4 entrenador: deslizamiento entre los dos QR; foco en "Mostralo en …"
         19.4-24.4 beneficios: filas que se revelan, aro en "Canjeado"
         24.4-27.0 el QR vivo pasa a "Ya ingresaste"
         27.0-30  cara completa + sello Pitbull x PLU + tres recordatorios
         Cara: cuadro completo en 1 y 7; burbuja de 228 px arriba a la derecha (x 800, y 196) en 2-6.
BANNED:  vacío oscuro con cosas chicas flotando (el héroe ocupa >= 60 % del ancho); glow, partículas,
         vidrio; todo centrado (titulares a la izquierda, x 72); todo entrando con fade+subida;
         texto que se mueve mientras se lee; logo en una esquina; numeración 01/02; corchetes de esquina.
SAFE:    nada en y < 168; texto entre 168 y 1330; subtítulos en 1190-1320; debajo de 1330 sólo cara/fondo.
QA:      f0 (cara + titular), f150 (QR impreso), f390 (pase de puerta legible), f510 (pastilla de zona),
         f660 (Canjeado), f780 (Ya ingresaste), f880 (sello + recordatorios).
