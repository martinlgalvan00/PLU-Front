# "Descargá tu video de competidor" — 15 s, 1080 x 1920, 30 fps

GOAL:    quien compite sabe dónde se baja su video «Compito en»: Credencial → Compartir en redes
         → (se arma solo) → Guardar en la galería. Termina con el video real a pantalla completa.
MEDIUM:  toma REAL de la app (scripts/capture.mjs: story Demo/TutorialAtleta, persona ficticia
         Martina Rivas, Android emulado) dentro de un teléfono dibujado (graphite, perforación,
         barra de estado, barra de Chrome con plu-arg.com, barra de gestos). El video final es el
         mp4 que bajó la app en esa misma toma (assets/app/historia.mp4).
LOOK:    piel pública (igual que video/reel-entrada): ground radial #101e30 -> #05070a, ink #f5faff,
         secundaria #a8b7c8, acento único #75bfea (kicker y toques). Display Barlow Condensed 700
         mayúscula 104 px / .92; kicker Poppins 600 26 px tracking .16em.
MOTION:  cámara sobre el teléfono (push-in al toque, power2.inOut 0.7-0.85 s); el teléfono entra
         inclinado (rotY -12, rotX 8) y asienta en 1.9 s; pulso de mano ±3 px / ±0.25°.
         Titulares por palabra con blur 8->0 (0.15 s, 0.07 s entre palabras), quietos al llegar.
         Toque = círculo blanco translúcido de Android ("mostrar toques").
SHOTS:   0-1.8    titular "DESCARGÁ TU VIDEO DE COMPETIDOR" ya en el cuadro 0, el teléfono con el
                  final del video en pantalla, asentando
         1.8-4.85 paso 1: credencial, scroll real, push y toque en «Compartir en redes»
         4.85-8.2 paso 2: el modal arma el video solo (progreso acelerado x8 y salto) y lo reproduce
         8.2-10.1 paso 3: scroll, toque en «Guardar en la galería», mensaje real "Listo…"
         10.1-11.0 notificación de descarga en el teléfono; toque
         11.0-12.9 el video se abre y la cámara entra a la pantalla: queda a pantalla completa
         12.9-15  se achica a tarjeta + "LISTO PARA TU HISTORIA / plu-arg.com › Mi cuenta › Credencial"
SOUND:   sin música (como el reel de la entrada); efectos de UI en cada acción visible.
SAFE:    texto entre 168 y 1330.
