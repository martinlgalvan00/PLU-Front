# Genera compositions/*.html con la misma base de marca (piel pública de la app).
# Uso: python build-scenes.py   (después: npx hyperframes check --json)
# Medidas de las capturas 3x tomadas de la app real (scratch boxes.mjs, 08/12/2026).
from pathlib import Path

OUT = Path(__file__).parent / "compositions"
OUT.mkdir(exist_ok=True)

BASE_CSS = """
@font-face { font-family: 'Barlow Condensed'; font-weight: 700; src: url('assets/fonts/barlow-condensed-700.woff2') format('woff2'); }
#root { position: absolute; inset: 0; font-family: Poppins, sans-serif; color: #f5faff; }
.kick { position: absolute; left: 100px; top: 244px; font: 600 28px/1 Poppins, sans-serif; letter-spacing: .16em; text-transform: uppercase; color: #75bfea; }
.rule { position: absolute; left: 100px; top: 286px; width: 72px; height: 4px; border-radius: 2px; background: #75bfea; }
.head { position: absolute; left: 100px; top: 306px; width: 680px; margin: 0; font-family: 'Barlow Condensed', sans-serif; font-weight: 700; font-size: 88px; line-height: .92; letter-spacing: 0; text-transform: uppercase; color: #f5faff; }
/* Pantalla partida: la app vive en 410–1010; abajo de 1160 está la cara. */
.zone { position: absolute; left: 0; right: 0; top: 410px; height: 600px; display: flex; align-items: center; justify-content: center; transform: scale(var(--z, .9)); }
.all { position: absolute; inset: 0; }
.crop, .screen { box-shadow: 0 0 0 1px rgba(220,231,240,.10); }
.obj { position: relative; filter: drop-shadow(0 36px 70px rgba(0,0,0,.6)); }
.crop { position: relative; overflow: hidden; border-radius: 26px; }
.crop img { position: absolute; left: 0; display: block; }
.screen { position: relative; width: 560px; height: 700px; overflow: hidden; border-radius: 30px; background: #f3f7fb; }
.screen video { position: absolute; left: 0; top: 0; width: 560px; height: 1212px; }
.ring { position: absolute; border: 4px solid #75bfea; border-radius: 999px; opacity: 0; }
.scrim { position: absolute; left: 0; right: 0; bottom: 0; height: 1100px; background: linear-gradient(to bottom, rgba(5,7,10,0) 0%, rgba(5,7,10,.62) 38%, rgba(5,7,10,.9) 100%); }
"""

# Titular: entra por máscara desde abajo y queda quieto.
HEAD_IN = """
  tl.fromTo("#{p}-kick", {{ opacity: 0 }}, {{ opacity: 1, duration: 0.3, ease: "power2.out" }}, {t});
  tl.fromTo("#{p}-rule", {{ scaleX: 0, transformOrigin: "0 50%" }}, {{ scaleX: 1, duration: 0.4, ease: "power3.out" }}, {t});
  tl.fromTo("#{p}-head", {{ clipPath: "inset(0 0 100% 0)", y: 24 }}, {{ clipPath: "inset(0 0 0% 0)", y: 0, duration: 0.46, ease: "power3.out" }}, {t2});
"""


def head(p, kick, text, t=0.0):
    html = (
        f'<p id="{p}-kick" class="kick">{kick}</p>\n'
        f'    <span id="{p}-rule" class="rule"></span>\n'
        f'    <h1 id="{p}-head" class="head">{text}</h1>'
    )
    return html, HEAD_IN.format(p=p, t=t, t2=t + 0.08)


import re

# Duración de cada escena en la versión larga (≈57 s) y en la de 30 s (None = no entra).
D60 = {"s1": 3.4, "s2": 6.6, "s3": 6.8, "s4": 10.7, "s5": 7.8, "s6": 5.6, "s7": 5.8, "s8": 5.8, "s9": 4.2}
D30 = {"s1": 3.0, "s2": 5.4, "s3": 6.0, "s4": 4.5, "s5": 3.8, "s6": None, "s7": 2.5, "s8": None, "s9": 4.8}


def _doc(cid, comp_id, dur, markup, script, extra_css, exit_):
    def clamp(m):  # video del puesto: nada después del final de la escena
        tag = m.group(0)
        st = float(re.search(r'data-start="([\d.]+)"', tag).group(1))
        du = float(re.search(r'data-duration="([\d.]+)"', tag).group(1))
        if st >= dur - 0.05:
            return ""
        return re.sub(r'data-duration="[\d.]+"', f'data-duration="{round(min(du, dur - st), 2)}"', tag)
    markup = re.sub(r'<video [^>]*></video>', clamp, markup)
    script = script.replace("__END__", str(dur))
    if exit_:
        script += f'\n  // Salida común: la escena baja al fondo antes del corte.\n  tl.to("#{cid}-all", {{ opacity: 0, duration: 0.22, ease: "power2.in" }}, {round(dur - 0.24, 2)});'
    return f"""<template>
  <style>{BASE_CSS}{extra_css}
  </style>
  <div id="root" data-composition-id="{comp_id}" data-width="1080" data-height="1920" data-duration="{dur}">
    <div id="{cid}-all" class="all">
    {markup}
    </div>
  </div>
  <script>
  const tl = gsap.timeline({{ paused: true }});
{script}
  window.__timelines["{comp_id}"] = tl;
  </script>
</template>
"""


def scene(cid, _dur, markup, script, extra_css="", exit_=True):
    (OUT / f"{cid}.html").write_text(_doc(cid, cid, D60[cid], markup, script, extra_css, exit_), encoding="utf-8", newline="\n")
    if D30[cid]:
        (OUT / f"{cid}c.html").write_text(_doc(cid, cid + "c", D30[cid], markup, script, extra_css, exit_), encoding="utf-8", newline="\n")


def ST(id_, src, start, dur, media):
    """Pantalla del puesto (clip 780x1688 a 2x): sólo el tercio de arriba, la ficha."""
    return (f'<div class="zone"><div id="{id_}" class="obj" style="opacity:0"><div class="screen" data-layout-allow-overflow>'
            f'<video id="{id_}-v" class="clip" data-start="{start}" data-duration="{dur}" data-media-start="{media}" muted playsinline src="assets/station/{src}.mp4"></video></div></div></div>')


# ── 1 · Apertura: cara completa, titular ya en el cuadro 0 (miniatura) ─────────
scene("s1", 3.4, """<div class="scrim"></div>
    <p id="s1-kick" class="kick" style="top: 900px">Pitbull Classic 2026 · 12 y 13 dic</p>
    <span id="s1-rule" class="rule" style="top: 944px"></span>
    <h1 id="s1-head" class="head" style="top: 966px; width: 880px; font-size: 112px">Tu entrada,<br>paso a paso</h1>""",
"""  // Sin entrada animada: el cuadro 0 ya es la miniatura. Sólo la regla se dibuja.
  tl.fromTo("#s1-rule", { scaleX: 0.25, transformOrigin: "0 50%" }, { scaleX: 1, duration: 0.6, ease: "power3.out" }, 0);
  tl.to("#s1-head, #s1-kick, #s1-rule", { opacity: 0, duration: 0.25, ease: "power2.in" }, 3.1);""")

# ── Tomas filmadas del teléfono (entrada-flujo/scripts/capture.mjs, 390x844 a 2x) ──
# PH: una ventana w x h sobre el clip; la cámara (#id-pan) se mueve con V(px, py, pw): muestra la
# región del teléfono que empieza en (px, py) y mide pw de ancho (en px CSS del teléfono).
def V(px, py, pw, w):
    s = 390 / pw
    k = w / 390
    return f'{{ x: {round(-px * k * s, 1)}, y: {round(-py * k * s, 1)}, scale: {round(s, 4)}, transformOrigin: "0 0" }}'


def RING(id_, x, y, bw, bh, view, w, pad=10):
    """Aro sobre un control del teléfono (caja en px del teléfono), en coordenadas de la ventana."""
    px, py, pw = view
    f = w / pw
    return (f'<span id="{id_}" class="ring" style="left:{round((x - px) * f - pad)}px;top:{round((y - py) * f - pad)}px;'
            f'width:{round(bw * f + 2 * pad)}px;height:{round(bh * f + 2 * pad)}px"></span>')


def PH(id_, src, start, dur, media, w, h, extra=""):
    return (f'<div class="zone"><div id="{id_}" class="obj" style="opacity:0"><div class="crop phone" data-layout-allow-overflow style="width:{w}px;height:{h}px">'
            f'<div id="{id_}-pan" class="pan"><video id="{id_}-v" class="clip" data-start="{start}" data-duration="{dur}" data-media-start="{media}" muted playsinline src="assets/phone/{src}.mp4" style="width:{w}px"></video></div>'
            f'{extra}</div></div></div>')


PHONE_CSS = "\n.phone { background: #05070a; }\n.pan { position: absolute; left: 0; top: 0; }\n.pan video { display: block; }"

# ── 2 · El QR: sellado (cuenta regresiva) -> el pase vivo se imprime ───────────
# sealed.mp4: la tarjeta en x 48-342, y 48-503 · wallet.mp4 desde 0: el QR se imprime en ~0.7 s
h, hs = head("s2", "Mi cuenta → Mis entradas", "Antes del evento")
scene("s2", 0, f"""{h}
    {PH("s2-sealed", "sealed", 0, 2.95, 0.3, 600, 680)}
    {PH("s2-live", "wallet", 2.6, 4.0, 0.0, 600, 680)}""",
hs + f"""
  tl.set("#s2-sealed-pan", {V(30, 30, 330, 600)}, 0);
  tl.fromTo("#s2-sealed", {{ opacity: 0, scale: 0.94 }}, {{ opacity: 1, scale: 1, duration: 0.6, ease: "power3.out" }}, 0.1);
  // Acercamiento lento a la cuenta regresiva: el reloj corre en la toma.
  tl.to("#s2-sealed-pan", {{ ...{V(40, 90, 300, 600)}, duration: 2.3, ease: "sine.inOut" }}, 0.25);
  // El candado cede: el sellado sale hacia arriba y entra el pase con el QR que se imprime.
  tl.to("#s2-sealed", {{ opacity: 0, y: -60, scale: 0.97, duration: 0.32, ease: "power2.in" }}, 2.3);
  tl.set("#s2-live-pan", {V(35, 40, 340, 600)}, 0);
  tl.fromTo("#s2-live", {{ opacity: 0, y: 70 }}, {{ opacity: 1, y: 0, duration: 0.45, ease: "power3.out" }}, 2.6);""",
PHONE_CSS)

# ── 3 · La puerta: toque real en «Mostrar en la puerta» -> pase de puerta -> código ──
# wallet.mp4: toque 11.71 en (209,421) · pase de puerta abierto 12.13 · código de puerta en y ~577
TAP3 = 11.71
VB3 = (15, 250, 360)
h, hs = head("s3", "En la puerta", "Brillo al máximo")
scene("s3", 0, f"""{h}
    {PH("s3-ph", "wallet", 0, 6.8, round(TAP3 - 1.1, 2), 600, 680,
        RING("s3-tap", 40, 404, 338, 34, VB3, 600))}""",
hs + f"""
  tl.set("#s3-ph-pan", {V(*VB3, 600)}, 0);
  tl.fromTo("#s3-ph", {{ opacity: 0, x: 80 }}, {{ opacity: 1, x: 0, duration: 0.5, ease: "power3.out" }}, 0.1);
  // El toque: un aro que se cierra sobre el botón, justo cuando el dedo lo toca en la toma.
  tl.fromTo("#s3-tap", {{ opacity: 0, scale: 1.08 }}, {{ opacity: 1, scale: 1, duration: 0.25, ease: "power3.out" }}, 0.85);
  tl.to("#s3-tap", {{ opacity: 0, duration: 0.2, ease: "power2.in" }}, 1.35);
  // Se abre el pase de puerta: la cámara sube al QR y al nombre.
  tl.to("#s3-ph-pan", {{ ...{V(0, 70, 390, 600)}, duration: 0.7, ease: "power3.inOut" }}, 1.45);
  // ¿No lo lee? Acercamiento al código de puerta para dictarlo.
  tl.to("#s3-ph-pan", {{ ...{V(45, 330, 300, 600)}, duration: 0.9, ease: "power3.inOut" }}, 3.2);
  // Corte por el QR: empuje hacia adelante justo antes de pasar al puesto.
  tl.fromTo("#s3-ph", {{ scale: 1, transformOrigin: "50% 50%" }}, {{ scale: 2.3, opacity: 0, duration: 0.6, ease: "power2.in", immediateRender: false }}, __END__ - 0.62);
  tl.to("#s3-kick, #s3-rule, #s3-head", {{ opacity: 0, duration: 0.2, ease: "power2.in" }}, __END__ - 0.66);""",
PHONE_CSS)


# ── 4 · Lo que ve Seguridad: leer no es entrar (gate: nombre; athlete: foto) ───
# gate.mp4 desde 1.9: ficha azul 0.49, confirmar 3.22, verde 3.35 · athlete.mp4 desde 1.5: azul 0.38 (local 5.28), verde 3.66 (8.56)
scene("s4", 10.0, f"""<p id="s4-kick" class="kick">Lo que ve Seguridad</p>
    <span id="s4-rule" class="rule"></span>
    <h1 id="s4-head" class="head" style="font-size: 88px">Leer no es entrar</h1>
    <h1 id="s4-head2" class="head" style="opacity:0; font-size: 88px">Y ahí entrás</h1>
    <h1 id="s4-head3" class="head" style="opacity:0; font-size: 88px">Y con tu foto</h1>
    """ + ST("s4-gate", "gate", 0, 4.75, 1.9) + """
    """ + ST("s4-ath", "athlete", 4.9, 5.8, 1.5),
"""  tl.fromTo("#s4-kick", { opacity: 0 }, { opacity: 1, duration: 0.3, ease: "power2.out" }, 0);
  tl.fromTo("#s4-rule", { scaleX: 0, transformOrigin: "0 50%" }, { scaleX: 1, duration: 0.4, ease: "power3.out" }, 0);
  tl.fromTo("#s4-gate", { opacity: 0, scale: 1.14 }, { opacity: 1, scale: 1, duration: 0.5, ease: "power3.out" }, 0.0);
  // El titular cae con la nota plana (ficha azul) y cambia con las tres notas (verde).
  tl.fromTo("#s4-head", { clipPath: "inset(0 0 100% 0)", y: 24 }, { clipPath: "inset(0 0 0% 0)", y: 0, duration: 0.4, ease: "power3.out" }, 0.5);
  tl.to("#s4-head", { opacity: 0, duration: 0.15, ease: "power2.in" }, 3.3);
  tl.fromTo("#s4-head2", { opacity: 0, clipPath: "inset(0 0 100% 0)", y: 24 }, { opacity: 1, clipPath: "inset(0 0 0% 0)", y: 0, duration: 0.4, ease: "power3.out" }, 3.36);
  // "Y ahí entrás" sólo mientras se ve el verde; la ficha azul del atleta lleva su propio titular.
  tl.to("#s4-head2", { opacity: 0, duration: 0.15, ease: "power2.in" }, 4.55);
  tl.fromTo("#s4-head3", { opacity: 0, clipPath: "inset(0 0 100% 0)", y: 24 }, { opacity: 1, clipPath: "inset(0 0 0% 0)", y: 0, duration: 0.4, ease: "power3.out" }, 5.0);
  tl.to("#s4-gate", { opacity: 0, x: -60, duration: 0.3, ease: "power2.in" }, 4.55);
  tl.fromTo("#s4-ath", { opacity: 0, x: 60 }, { opacity: 1, x: 0, duration: 0.4, ease: "power3.out" }, 4.9);""")

# ── 8 · Sin señal: el PDF en la billetera y el puesto que sigue ────────────────
# wallet.mp4 en la pausa de beneficios (4.4-9.9): «Descargar PDF» en y 237 · offline.mp4 desde 5.9
VW8 = (10, 150, 380)
h, hs = head("s8", "Sin señal", "Igual entrás")
scene("s8", 0, f"""{h}
    {PH("s8-ph", "wallet", 0, 2.3, 4.6, 840, 560, RING("s8-tap", 48, 220, 322, 34, VW8, 840))}
    """ + ST("s8-st", "offline", 2.2, 3.6, 5.9),
hs + f"""
  tl.set("#s8-ph-pan", {V(*VW8, 840)}, 0);
  tl.fromTo("#s8-ph", {{ opacity: 0, x: 80 }}, {{ opacity: 1, x: 0, duration: 0.5, ease: "power3.out" }}, 0.1);
  tl.fromTo("#s8-tap", {{ opacity: 0, scale: 1.08 }}, {{ opacity: 1, scale: 1, duration: 0.3, ease: "power3.out" }}, 0.8);
  tl.to("#s8-ph", {{ opacity: 0, duration: 0.25, ease: "power2.in" }}, 1.95);
  tl.fromTo("#s8-st", {{ opacity: 0, y: 40 }}, {{ opacity: 1, y: 0, duration: 0.45, ease: "power3.out" }}, 2.2);""",
PHONE_CSS)

# ── 5 · Zonas: el pase del entrenador, deslizamiento real entre los dos QR ─────
# coach.mp4: pase abierto 1.56, deslizamiento 4.18 · pastilla «Mostralo en …» en y 169-202
VC5 = (0, 66, 390)
h, hs = head("s5", "Si sos entrenador/a", "Un QR por puesto")
scene("s5", 0, f"""{h}
    {PH("s5-ph", "coach", 0, 4.1, 1.5, 560, 680,
        RING("s5-ring-a", 82, 169, 226, 33, VC5, 560) + RING("s5-ring-b", 87, 169, 213, 33, VC5, 560))}
    <p id="s5-kick2" class="kick" style="opacity:0">Si mostrás el otro</p>
    <div class="zone"><div id="s5-zone" class="obj" style="opacity:0"><div class="screen" data-layout-allow-overflow><video id="s5-zone-v" class="clip" data-start="4.2" data-duration="3.6" data-media-start="3.0" muted playsinline src="assets/station/zoneCoach.mp4"></video></div></div></div>""",
hs + f"""
  tl.set("#s5-ph-pan", {V(*VC5, 560)}, 0);
  tl.fromTo("#s5-ph", {{ opacity: 0, scale: 0.95 }}, {{ opacity: 1, scale: 1, duration: 0.5, ease: "power3.out" }}, 0.1);
  tl.fromTo("#s5-ring-a", {{ opacity: 0, scale: 1.12 }}, {{ opacity: 1, scale: 1, duration: 0.35, ease: "power3.out" }}, 0.75);
  // El deslizamiento es el de la app (toma 4.18 -> escena 2.68): el aro se va antes y vuelve sobre el otro.
  tl.to("#s5-ring-a", {{ opacity: 0, duration: 0.15, ease: "power2.in" }}, 2.5);
  tl.fromTo("#s5-ring-b", {{ opacity: 0, scale: 1.12 }}, {{ opacity: 1, scale: 1, duration: 0.35, ease: "power3.out" }}, 3.2);
  // Si muestra el QR equivocado: lo que ve Seguridad en Entrada en calor.
  tl.to("#s5-ph", {{ opacity: 0, scale: 0.96, duration: 0.3, ease: "power2.in" }}, 3.95);
  tl.fromTo("#s5-zone", {{ opacity: 0, scale: 0.96 }}, {{ opacity: 1, scale: 1, duration: 0.4, ease: "power3.out" }}, 4.2);
  tl.fromTo("#s5-kick2", {{ opacity: 0 }}, {{ opacity: 1, duration: 0.3 }}, 4.2);
  tl.to("#s5-kick", {{ opacity: 0, duration: 0.2 }}, 4.1);""",
PHONE_CSS)

# ── 6 · Beneficios: la lista real de la billetera, aro en «Canjeado» ───────────
# wallet.mp4 en la pausa de beneficios: «Tus beneficios» y ~599, Remera ~639 (tilde en x ~56)
VW6 = (10, 575, 380)
h, hs = head("s6", "Con el mismo QR", "Canje en la mesa")
scene("s6", 0, f"""{h}
    {PH("s6-ph", "wallet", 0, 5.6, 4.4, 840, 560, RING("s6-ring", 46, 629, 21, 21, VW6, 840, 14))}""",
hs + f"""
  tl.set("#s6-ph-pan", {V(*VW6, 840)}, 0);
  tl.fromTo("#s6-ph", {{ opacity: 0, y: 50 }}, {{ opacity: 1, y: 0, duration: 0.5, ease: "power3.out" }}, 0.15);
  tl.to("#s6-ph-pan", {{ ...{V(20, 590, 350, 840)}, duration: 4.0, ease: "sine.inOut" }}, 0.7);
  tl.fromTo("#s6-ring", {{ opacity: 0, scale: 1.4 }}, {{ opacity: 1, scale: 1, duration: 0.4, ease: "power3.out" }}, 2.7);
  tl.to("#s6-ring", {{ opacity: 0, duration: 0.2 }}, 4.6);""",
PHONE_CSS)

# ── 7 · Ya entraste: el QR vivo se apaga (toma real de la entrada usada) ───────
# wallet.mp4 desde 1.0: QR vivo (x 68-351, y 97-374) · spent.mp4: «Ya ingresaste» y la tarjeta en y 48-450
h, hs = head("s7", "Al entrar", "El QR se apaga")
scene("s7", 0, f"""{h}
    <p id="s7-kick2" class="kick" style="opacity:0">Lo que ve Seguridad</p>
    <div class="zone"><div id="s7-st" class="obj" style="opacity:0"><div class="screen" data-layout-allow-overflow><video id="s7-st-v" class="clip" data-start="2.6" data-duration="3.2" data-media-start="1.0" muted playsinline src="assets/station/used.mp4"></video></div></div></div>
    {PH("s7-used", "spent", 0.5, 2.0, 0.5, 600, 680)}
    {PH("s7-live", "wallet", 0, 1.3, 1.0, 600, 680)}""",
hs + f"""
  tl.set("#s7-live-pan", {V(35, 40, 340, 600)}, 0);
  tl.set("#s7-used-pan", {V(20, 30, 350, 600)}, 0);
  tl.set("#s7-live", {{ opacity: 1 }}, 0);
  tl.to("#s7-live", {{ opacity: 0, scale: 0.96, duration: 0.5, ease: "power2.inOut" }}, 0.7);
  tl.fromTo("#s7-used", {{ opacity: 0, scale: 1.02 }}, {{ opacity: 1, scale: 1, duration: 0.5, ease: "power2.out" }}, 0.75);
  // Si alguien la vuelve a usar: la ficha de Seguridad con la hora y la puerta del ingreso.
  tl.to("#s7-used", {{ opacity: 0, scale: 0.96, duration: 0.3, ease: "power2.in" }}, 2.35);
  tl.fromTo("#s7-st", {{ opacity: 0, scale: 0.96 }}, {{ opacity: 1, scale: 1, duration: 0.4, ease: "power3.out" }}, 2.6);
  tl.to("#s7-kick", {{ opacity: 0, duration: 0.2 }}, 2.5);
  tl.fromTo("#s7-kick2", {{ opacity: 0 }}, {{ opacity: 1, duration: 0.3 }}, 2.6);""",
PHONE_CSS)


# ── 7 · Cierre: cara completa + sello + tres recordatorios ─────────────────────
scene("s9", 3.6, """<div class="scrim"></div>
    <div id="s9-seal" style="position:absolute;left:100px;top:800px;display:flex;align-items:center;gap:22px">
      <img src="assets/brand/logo-pitbullclassic2.png" style="width:128px;height:128px;border-radius:50%;box-shadow:0 0 0 2px rgba(117,191,234,.45)">
      <span style="font:500 34px/1 Poppins,sans-serif;color:#a8b7c8">×</span>
      <img src="assets/brand/plu-argentina-emblem-ui.png" style="width:128px;height:128px;object-fit:contain">
    </div>
    <ul id="s9-list" style="position:absolute;left:100px;right:100px;top:950px;margin:0;padding:0;list-style:none">
      <li id="s9-l1" class="li">Brillo al máximo</li>
      <li id="s9-l2" class="li">DNI a mano</li>
      <li id="s9-l3" class="li">PDF por si no hay señal</li>
    </ul>""",
"""  tl.fromTo("#s9-seal", { opacity: 0, y: 30 }, { opacity: 1, y: 0, duration: 0.5, ease: "power3.out" }, 0.1);
  tl.fromTo("#s9-l1", { opacity: 0, x: -24 }, { opacity: 1, x: 0, duration: 0.4, ease: "power3.out" }, 0.35);
  tl.fromTo("#s9-l2", { opacity: 0, x: -24 }, { opacity: 1, x: 0, duration: 0.4, ease: "power3.out" }, 0.5);
  tl.fromTo("#s9-l3", { opacity: 0, x: -24 }, { opacity: 1, x: 0, duration: 0.4, ease: "power3.out" }, 0.65);""",
"""
.li { padding: 14px 0; border-top: 1px solid rgba(220,231,240,.18); font: 600 40px/1.2 'Barlow Condensed', sans-serif; letter-spacing: .02em; text-transform: uppercase; color: #f5faff; }
.li:last-child { border-bottom: 1px solid rgba(220,231,240,.18); }""", exit_=False)

# ── Subtítulos, fases del QR, sonidos y raíz: una tabla por versión ────────────
# Todo en tiempo local de escena: si una escena cambia de largo, lo demás la sigue.
ORDER = {
    "60": ["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9"],
    "30": ["s1", "s2", "s3", "s4", "s5", "s7", "s9"],
}
CAPS = {
    "60": [
        ("s1", 0.15, 1.9, "¿Ya tenés tu entrada para el Pitbull?"),
        ("s1", 1.9, 3.3, "Te muestro todo, de tu teléfono a la puerta."),
        ("s2", 0.1, 2.6, "Está en Mi cuenta, Mis entradas."),
        ("s2", 2.6, 6.45, "Tu QR aparece antes del evento: hasta ahí, un candado."),
        ("s3", 0.1, 3.2, "En la puerta: «Mostrar en la puerta» y brillo al máximo."),
        ("s3", 3.2, 6.1, "¿No lo lee? Decí tu código de puerta."),
        ("s4", 0.1, 3.1, "Seguridad lee tu QR… pero leer no es entrar."),
        ("s4", 3.1, 4.85, "Entrás cuando te confirman con tu nombre."),
        ("s4", 4.9, 10.55, "Si competís, también miran tu foto."),
        ("s5", 0.1, 2.2, "¿Sos entrenador? Tenés dos QR,"),
        ("s5", 2.2, 4.2, "y cada uno te dice dónde mostrarlo."),
        ("s5", 4.2, 7.65, "Si mostrás el otro, te avisan: no abre esta zona."),
        ("s6", 0.1, 2.6, "Tus extras se canjean en la mesa con el mismo QR."),
        ("s6", 2.6, 5.45, "Y acá ves cuáles ya retiraste."),
        ("s7", 0.1, 2.5, "Cuando entrás, el QR se apaga: ya cumplió."),
        ("s7", 2.5, 5.65, "Si alguien lo vuelve a usar, Seguridad ve a qué hora entraste."),
        ("s8", 0.1, 2.2, "Sin señal: tu QR queda guardado, y tenés el PDF."),
        ("s8", 2.2, 5.65, "Y si se corta internet, el puesto sigue funcionando."),
        ("s9", 0.2, 2.1, "Brillo alto, DNI a mano,"),
        ("s9", 2.1, 4.15, "¡y nos vemos en la plataforma!"),
    ],
    "30": [
        ("s1", 0.15, 2.95, "¿Ya tenés tu entrada? Así la usás."),
        ("s2", 0.1, 2.4, "Está en Mi cuenta, Mis entradas."),
        ("s2", 2.4, 5.3, "Tu QR aparece antes del evento."),
        ("s3", 0.1, 3.2, "En la puerta: «Mostrar en la puerta» y brillo alto."),
        ("s3", 3.2, 5.35, "¿No lo lee? Decí tu código."),
        ("s4", 0.1, 4.4, "Seguridad lo lee, y entrás cuando te confirman."),
        ("s5", 0.1, 3.7, "¿Entrenador? Cada QR te dice dónde mostrarlo."),
        ("s7", 0.1, 2.4, "Al entrar, tu QR se apaga."),
        ("s9", 0.2, 2.3, "Brillo alto, DNI a mano,"),
        ("s9", 2.3, 4.75, "¡y nos vemos en la plataforma!"),
    ],
}
# Sonidos reales del puesto (checkinFeedback.js), 1 cuadro después de cada estado (marks.json).
SFX = [
    ("s4", 0.52, "notice", 0.8), ("s4", 3.38, "checkin_ok", 0.9),
    ("s4", 5.31, "notice", 0.55), ("s4", 8.59, "checkin_ok", 0.65),
    ("s5", 5.06, "warning", 0.8),  # zoneCoach desde 3.0: wrongZone 3.83
    ("s7", 3.0, "error", 0.75), ("s8", 2.68, "offline", 0.8),
]


def starts(v):
    t, out = 0.0, {}
    for cid in ORDER[v]:
        out[cid] = round(t, 2)
        t += (D60 if v == "60" else D30)[cid]
    return out, round(t, 2)


def dur_of(v, cid):
    return (D60 if v == "60" else D30)[cid]


def build(v):
    st, total = starts(v)
    sfx_ = "c" if v == "30" else ""
    # Subtítulos
    # Con la cara entera (apertura y cierre) el subtítulo baja; en la pantalla partida va en la unión.
    caps = [(round(st[c] + a, 2), round(st[c] + b, 2), txt, c in ("s1", "s9")) for c, a, b, txt in CAPS[v]]
    groups = "\n    ".join(
        f'<p id="cap-{i}" class="clip cap{' cap--full' if full else ''}" data-start="{a}" data-duration="{round(b - a, 2)}"><span>{txt}</span></p>'
        for i, (a, b, txt, full) in enumerate(caps, 1))
    fades = "\n".join(
        f'  tl.fromTo("#cap-{i} span", {{ opacity: 0, y: 10 }}, {{ opacity: 1, y: 0, duration: 0.18, ease: "power2.out" }}, {a});'
        for i, (a, b, txt, full) in enumerate(caps, 1))
    cap_id = f"captions{sfx_}"
    (OUT / f"{cap_id}.html").write_text(f"""<template>
  <style>
  #root {{ position: absolute; inset: 0; }}
  .cap {{ position: absolute; left: 100px; right: 100px; top: 1034px; margin: 0; font: 600 44px/1.22 Poppins, sans-serif; color: #f5faff; text-wrap: balance; text-shadow: 0 2px 18px rgba(0,0,0,.55); }}
  .cap--full {{ top: 1290px; }}
  .cap span {{ display: inline-block; }}
  </style>
  <div id="root" data-composition-id="{cap_id}" data-width="1080" data-height="1920" data-duration="{total}">
    {groups}
  </div>
  <script>
  const tl = gsap.timeline({{ paused: true }});
{fades}
  window.__timelines["{cap_id}"] = tl;
  </script>
</template>
""", encoding="utf-8", newline="\n")

    # Las tres fases del QR: sellado -> activo -> usado, del pase sellado hasta que se apaga.
    show = round(st["s2"] + 0.15, 2)
    active = round(st["s2"] + 2.8, 2)
    used = round(st["s7"] + 0.7, 2)
    hide = round(st["s7"] + dur_of(v, "s7") - 0.24, 2)
    rail_id = f"rail{sfx_}"
    (OUT / f"{rail_id}.html").write_text(f"""<template>
  <style>
  #root {{ position: absolute; inset: 0; }}
  #rail {{ position: absolute; left: 100px; top: 178px; display: flex; gap: 18px; }}
  .ph {{ width: 190px; }}
  .ph b {{ display: block; font: 600 28px/1 Poppins, sans-serif; letter-spacing: .1em; text-transform: uppercase; color: #f5faff; opacity: .38; }}
  .ph i {{ position: relative; display: block; margin-top: 12px; height: 3px; border-radius: 2px; background: rgba(245,250,255,.16); overflow: hidden; }}
  .ph i em {{ position: absolute; inset: 0; background: #75bfea; transform-origin: 0 50%; }}
  </style>
  <div id="root" data-composition-id="{rail_id}" data-width="1080" data-height="1920" data-duration="{total}">
    <div id="rail" style="opacity:0">
      <div class="ph"><b id="ph1-l">Sellado</b><i><em id="ph1-f"></em></i></div>
      <div class="ph"><b id="ph2-l">Activo</b><i><em id="ph2-f"></em></i></div>
      <div class="ph"><b id="ph3-l">Usado</b><i><em id="ph3-f"></em></i></div>
    </div>
  </div>
  <script>
  const tl = gsap.timeline({{ paused: true }});
  tl.set("#ph1-f, #ph2-f, #ph3-f", {{ scaleX: 0 }}, 0);
  tl.fromTo("#rail", {{ opacity: 0 }}, {{ opacity: 1, duration: 0.3, ease: "power2.out" }}, {show});
  tl.fromTo("#ph1-l", {{ opacity: 0.38 }}, {{ opacity: 1, duration: 0.25 }}, {show});
  tl.fromTo("#ph1-f", {{ scaleX: 0 }}, {{ scaleX: 1, duration: 0.45, ease: "power3.out" }}, {show});
  // El QR se imprime: la fase pasa a Activo.
  tl.to("#ph1-l", {{ opacity: 0.38, duration: 0.25 }}, {active});
  tl.to("#ph1-f", {{ opacity: 0.4, duration: 0.25 }}, {active});
  tl.fromTo("#ph2-l", {{ opacity: 0.38 }}, {{ opacity: 1, duration: 0.25 }}, {active});
  tl.fromTo("#ph2-f", {{ scaleX: 0 }}, {{ scaleX: 1, duration: 0.6, ease: "power3.out" }}, {active});
  // Al entrar: Usado.
  tl.to("#ph2-l", {{ opacity: 0.38, duration: 0.25 }}, {used});
  tl.to("#ph2-f", {{ opacity: 0.4, duration: 0.25 }}, {used});
  tl.fromTo("#ph3-l", {{ opacity: 0.38 }}, {{ opacity: 1, duration: 0.25 }}, {used});
  tl.fromTo("#ph3-f", {{ scaleX: 0 }}, {{ scaleX: 1, duration: 0.5, ease: "power3.out" }}, {used});
  tl.to("#rail", {{ opacity: 0, duration: 0.22, ease: "power2.in" }}, {hide});
  window.__timelines["{rail_id}"] = tl;
  </script>
</template>
""", encoding="utf-8", newline="\n")

    # Raíz
    hosts = []
    for i, cid in enumerate(ORDER[v]):
        comp = cid + sfx_
        hosts.append(f'      <div id="{comp}" class="scene" data-composition-id="{comp}" data-composition-src="compositions/{comp}.html" '
                     f'data-start="{st[cid]}" data-duration="{dur_of(v, cid)}" data-track-index="{1 + i % 2}" data-track-kind="graphics" data-width="1080" data-height="1920"></div>')
    audio = []
    for n, (cid, t, f, vol) in enumerate(SFX, 1):
        if cid in st and t < dur_of(v, cid) - 0.1:
            audio.append(f'      <audio id="sfx-{n}" class="clip" data-start="{round(st[cid] + t, 2)}" data-duration="0.6" data-track-index="{6 + n % 2}" data-volume="{vol}" src="assets/sfx/{f}.wav"></audio>')
    pip, back = round(st["s2"] - 0.2, 2), round(st["s9"] - 0.2, 2)
    root = ROOT.format(total=total, hosts="\n".join(hosts), audio="\n".join(audio), cap_id=cap_id, rail_id=rail_id,
                       pip=pip, back=back, cam=cam_html(total), face_drop=FACE_DROP, face_clip=SPLIT_TOP - FACE_DROP, split_top=SPLIT_TOP)
    name = "index.html" if v == WANT else None
    if name: (Path(__file__).parent / name).write_text(root, encoding="utf-8", newline="\n")
    print(v, "total", total, "->", name)


# Pantalla partida: la app arriba (hasta ~1010), subtítulos en 1034–1145, la cara desde SPLIT_TOP.
# FACE_DROP: cuánto baja la toma; con la cara a ~y 670 de la toma queda centrada a ~1420.
SPLIT_TOP = 1160
FACE_DROP = 750
# La toma del usuario (una sola, con su voz): raw/toma.mp4 o raw/toma.mov. TAKE_IN = segundo de la toma
# en que arranca el reel (saltea el silencio del principio). Sin toma, queda el recuadro de relleno.
TAKE_IN = 0.0


def cam_html(total):
    raw = Path(__file__).parent / "raw"
    take = next((f for f in sorted(raw.glob("toma.*")) if f.suffix.lower() in (".mp4", ".mov")), None) if raw.exists() else None
    if not take:
        return '        <div id="cam-ph"><span class="head"></span><span class="body"></span><p class="lbl">TU CÁMARA</p></div>'
    return (f'        <video id="cam" class="clip" src="raw/{take.name}" data-start="0" data-duration="{total}" '
            f'data-media-start="{TAKE_IN}" data-has-audio="true" data-volume="1" playsinline></video>')


ROOT = """<!doctype html>
<html lang="es">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1080, height=1920" />
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
    <!-- Generado por build-scenes.py: editar ahí, no acá. -->
    <style>
      * {{ margin: 0; padding: 0; box-sizing: border-box; }}
      html, body {{ width: 1080px; height: 1920px; overflow: hidden; background: #05070a; }}
      #root {{ position: relative; width: 100%; height: 100%; font-family: Poppins, sans-serif; }}
      /* Piel pública de la app: una sola luz estática arriba a la izquierda. */
      #ground {{ position: absolute; inset: 0; background: radial-gradient(110% 60% at 0% 0%, #101e30 0%, #05070a 64%); }}
      /* La cámara del usuario: cuadro completo en la apertura y el cierre, burbuja en el medio. */
      #cam-frame {{ position: absolute; left: 0; top: 0; width: 1080px; height: 1920px; overflow: hidden; z-index: 1; }}
      #cam-ph {{ position: absolute; inset: 0; background: linear-gradient(180deg, #1a2433 0%, #0d131c 100%); }}
      #cam-ph .head {{ position: absolute; left: 370px; top: 470px; width: 340px; height: 400px; border-radius: 50%; background: #2a3546; }}
      #cam-ph .body {{ position: absolute; left: 190px; top: 900px; width: 700px; height: 900px; border-radius: 350px 350px 0 0; background: #222c3b; }}
      #cam-ph .lbl {{ position: absolute; left: 0; right: 0; top: 700px; text-align: center; font: 600 40px/1 Poppins, sans-serif; letter-spacing: .16em; color: #8fa2b8; }}
      #cam {{ position: absolute; left: 0; top: 0; width: 1080px; height: 1920px; object-fit: cover; }}
      /* La unión: la app se funde sobre la cara en 120 px, con una regla fina. */
      #seam {{ position: absolute; left: 0; top: {split_top}px; width: 1080px; height: 140px; z-index: 1; opacity: 0;
        background: linear-gradient(#05070a 0%, rgba(5, 7, 10, .55) 45%, rgba(5, 7, 10, 0) 100%); border-top: 1px solid rgba(220, 231, 240, .14); }}
      .scene {{ z-index: 2; }}
      #{rail_id} {{ z-index: 3; }}
      #{cap_id} {{ z-index: 4; }}
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="{total}" data-width="1080" data-height="1920">
      <div id="ground"></div>

      <div id="cam-frame">
{cam}
      </div>
      <span id="seam"></span>

{hosts}

{audio}

      <div id="{rail_id}" data-composition-id="{rail_id}" data-composition-src="compositions/{rail_id}.html" data-start="0" data-duration="{total}" data-track-index="3" data-track-kind="graphics" data-width="1080" data-height="1920"></div>
      <div id="{cap_id}" data-composition-id="{cap_id}" data-composition-src="compositions/{cap_id}.html" data-start="0" data-duration="{total}" data-track-index="4" data-track-kind="captions" data-width="1080" data-height="1920"></div>
    </div>
    <script>
      window.__timelines = window.__timelines || {{}};
      const tl = gsap.timeline({{ paused: true }});
      // Cuadro completo -> burbuja de 228 px con centro en (914, 350): el círculo de radio 430
      // alrededor de la cara (540, 760) escalado a 0.2651.
      // Pantalla partida: la toma baja {face_drop} px y se recorta desde y {split_top}; la cara queda
      // abajo durante todo el recorrido. Al cierre vuelve a cuadro completo.
      const FULL = {{ y: 0, clipPath: "inset(0px 0px 0px 0px)" }};
      const SPLIT = {{ y: {face_drop}, clipPath: "inset({face_clip}px 0px 0px 0px)" }};
      tl.fromTo("#cam-frame", {{ ...FULL }}, {{ ...SPLIT, duration: 0.6, ease: "power3.inOut" }}, {pip});
      tl.fromTo("#seam", {{ opacity: 0 }}, {{ opacity: 1, duration: 0.3, ease: "power2.out" }}, {pip} + 0.3);
      tl.to("#seam", {{ opacity: 0, duration: 0.2, ease: "power2.in" }}, {back});
      tl.fromTo("#cam-frame", {{ ...SPLIT }}, {{ ...FULL, duration: 0.6, ease: "power3.inOut", immediateRender: false }}, {back});
      window.__timelines["main"] = tl;
    </script>
  </body>
</html>
"""

for old in ("captions.html",):
    (OUT / old).unlink(missing_ok=True)
import sys
WANT = sys.argv[1] if len(sys.argv) > 1 else "60"  # una sola raíz: index.html = la versión pedida
build("60")
build("30")
print("ok")
