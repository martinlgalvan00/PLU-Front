# Reel "Tu entrada, paso a paso" — v2 (filmado, teléfono físico, subtítulos palabra por palabra).
# Uso: python build-reel.py [60|30]   -> compositions/*.html + index.html de la versión pedida.
# Después: npx --yes hyperframes@0.10.25 check --json
#
# Todo lo que se ve del teléfono son tomas reales de la app (entrada-flujo/scripts/capture.mjs,
# 390x844 a 2x): assets/phone/ (cliente) y assets/station/ (Seguridad). La "cámara" filma ese
# teléfono: CAM(fx, fy, z) pone el punto (fx, fy) de la pantalla (px CSS del teléfono) en el centro
# del escenario con zoom z. Personas ficticias: Lucía Ferraro, Tomás Gómez, Martina Rivas.
import re
import sys
import wave
from pathlib import Path

HERE = Path(__file__).parent
OUT = HERE / "compositions"
OUT.mkdir(exist_ok=True)

# ── Geometría ─────────────────────────────────────────────────────────────────
SPLIT_TOP = 1160          # pantalla partida: escenario arriba, cara abajo
FACE_DROP = 750           # cuánto baja la toma de la cara en la pantalla partida
TAKE_IN = 0.0             # segundo de raw/toma.* donde arranca el reel
K = 0.96                  # px del escenario por px CSS del teléfono (con zoom 1)
SW, SH = round(390 * K, 1), round(844 * K, 1)   # pantalla 374 x 810
B = 15                    # bisel
CX, CY = 540, 600         # centro del escenario (donde CAM pone el foco)

# Duración de cada escena: corte largo y corte de 30 s (None = no entra).
D60 = {"s1": 3.4, "s2": 6.6, "s3": 6.8, "s4": 10.7, "s5": 7.8, "s6": 5.6, "s7": 5.8, "s8": 5.8, "s9": 4.2}
D30 = {"s1": 3.0, "s2": 5.4, "s3": 6.0, "s4": 4.5, "s5": 3.8, "s6": None, "s7": 2.5, "s8": None, "s9": 4.8}
ORDER = {"60": ["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9"],
         "30": ["s1", "s2", "s3", "s4", "s5", "s7", "s9"]}


def CAM(fx, fy, z):
    return (f'{{ x: {round(CX - (B + fx * K) * z, 1)}, y: {round(CY - (B + fy * K) * z, 1)}, '
            f'scale: {z}, transformOrigin: "0 0" }}')


# ── Piezas ────────────────────────────────────────────────────────────────────
BASE_CSS = f"""
@font-face {{ font-family: 'Barlow Condensed'; font-weight: 700; src: url('assets/fonts/barlow-condensed-700.woff2') format('woff2'); }}
#root {{ position: absolute; inset: 0; font-family: Poppins, sans-serif; color: #f5faff; }}
.all {{ position: absolute; left: 0; top: 0; width: 1080px; height: {SPLIT_TOP}px; overflow: hidden; }}
.fx {{ position: absolute; width: 0; height: 0; }}
/* El teléfono: cuerpo de grafito, bisel negro, vidrio con un reflejo quieto. */
.rig {{ position: absolute; left: 0; top: 0; }}
.device {{ position: relative; width: {SW + 2 * B}px; height: {SH + 2 * B}px; border-radius: 64px;
  background: linear-gradient(150deg, #3a414b 0%, #161a20 22%, #0b0d11 60%, #262c35 100%);
  box-shadow: inset 0 0 0 1.5px rgba(255,255,255,.16), inset 0 0 0 5px #030405, 0 70px 120px -20px rgba(0,0,0,.75), 0 24px 44px rgba(0,0,0,.45); }}
.device i {{ position: absolute; width: 4px; border-radius: 2px; background: #2a3038; }}
.screen {{ position: absolute; left: {B}px; top: {B}px; width: {SW}px; height: {SH}px; border-radius: 50px; overflow: hidden; background: #05070a; }}
.screen--light {{ background: #f3f7fb; }}
.layer {{ position: absolute; inset: 0; }}
.screen video {{ position: absolute; left: 0; top: 0; width: {SW}px; height: {SH}px; display: block; }}
.glass {{ position: absolute; inset: 0; border-radius: 50px; pointer-events: none;
  background: linear-gradient(118deg, rgba(255,255,255,.075) 0%, rgba(255,255,255,0) 34%, rgba(255,255,255,0) 78%, rgba(255,255,255,.035) 100%); }}
/* Toque como en una grabación de pantalla: yema + onda. */
.touch {{ position: absolute; width: 52px; height: 52px; margin: -26px 0 0 -26px; border-radius: 50%; opacity: 0;
  background: rgba(255,255,255,.42); box-shadow: 0 0 0 2px rgba(255,255,255,.7), 0 6px 18px rgba(0,0,0,.35); }}
.ripple {{ position: absolute; width: 52px; height: 52px; margin: -26px 0 0 -26px; border-radius: 50%; opacity: 0; border: 2px solid rgba(255,255,255,.8); }}
.glow {{ position: absolute; border-radius: 999px; opacity: 0; box-shadow: 0 0 0 3px #75bfea, 0 0 28px rgba(117,191,234,.65); }}
.title {{ position: absolute; left: 90px; right: 90px; margin: 0; font-family: 'Barlow Condensed', sans-serif; font-weight: 700; text-transform: uppercase; line-height: .9; color: #f5faff; }}
.title span {{ display: inline-block; }}
.meta {{ position: absolute; left: 92px; font: 600 28px/1 Poppins, sans-serif; letter-spacing: .16em; text-transform: uppercase; color: #75bfea; }}
.scrim {{ position: absolute; left: 0; right: 0; bottom: 0; height: 1200px; background: linear-gradient(to bottom, rgba(5,7,10,0) 0%, rgba(5,7,10,.55) 40%, rgba(5,7,10,.88) 100%); }}
"""


def DEVICE(id_, layers, light=False, extra=""):
    """layers: [(layer_id, src, start, dur, media)]; src 'phone/wallet' o 'station/gate'."""
    vids = "".join(
        f'<div id="{lid}" class="layer"><video id="{lid}-v" class="clip" data-start="{s}" data-duration="{d}" '
        f'data-media-start="{m}" muted playsinline src="assets/{src}.mp4"></video></div>'
        for lid, src, s, d, m in layers)
    return (f'<div id="{id_}" class="rig"><div id="{id_}-hand"><div class="device">'
            f'<i style="left:-3px;top:190px;height:64px"></i><i style="left:-3px;top:270px;height:64px"></i>'
            f'<i style="right:-3px;top:230px;height:104px"></i>'
            f'<div class="screen{" screen--light" if light else ""}">{vids}{extra}<span class="glass"></span></div></div></div></div>')


def TOUCH(id_, x, y):
    return (f'<span id="{id_}-r" class="ripple" style="left:{round(x * K)}px;top:{round(y * K)}px"></span>'
            f'<span id="{id_}" class="touch" style="left:{round(x * K)}px;top:{round(y * K)}px"></span>')


def TAP_JS(id_, t):
    return f"""
  tl.fromTo("#{id_}", {{ opacity: 0, scale: 1.25 }}, {{ opacity: 1, scale: 0.86, duration: 0.12, ease: "power2.out" }}, {t - 0.12});
  tl.to("#{id_}", {{ opacity: 0, scale: 1, duration: 0.28, ease: "power2.in" }}, {t + 0.12});
  tl.fromTo("#{id_}-r", {{ opacity: 0.9, scale: 0.9 }}, {{ opacity: 0, scale: 2.6, duration: 0.5, ease: "power2.out" }}, {t});"""


def GLOW(id_, x, y, w, h, pad=6):
    return (f'<span id="{id_}" class="glow" style="left:{round(x * K - pad)}px;top:{round(y * K - pad)}px;'
            f'width:{round(w * K + 2 * pad)}px;height:{round(h * K + 2 * pad)}px"></span>')


def HAND(id_, dur, amp=1.0):
    """Pulso de mano: deriva lenta y finita (sin repeat infinito)."""
    n = max(1, int(dur / 1.6))
    return f"""
  tl.fromTo("#{id_}-hand", {{ x: 0, y: 0, rotation: 0 }}, {{ x: {round(5 * amp, 1)}, y: {round(-4 * amp, 1)}, rotation: {round(0.35 * amp, 2)}, duration: 1.6, ease: "sine.inOut", yoyo: true, repeat: {n - 1} }}, 0);"""


# Barridos: ventanas de desenfoque direccional (feGaussianBlur "X 0"), función pura del tiempo.
def BLUR_JS(cid, wins):
    w = ", ".join(f"[{a}, {d}, '{k}']" for a, d, k in wins)
    return f"""
  // Desenfoque de movimiento: tope 22 px, sólo en los barridos; se recalcula en cada cuadro buscado.
  const MB = document.getElementById("{cid}-mbv");
  const WINS = [{w}];
  const blurAt = (t) => {{
    let v = 0;
    for (const [a, d, k] of WINS) {{
      if (t < a || t > a + d) continue;
      const p = (t - a) / d;
      v = Math.max(v, 22 * (k === "in" ? (1 - p) ** 2 : k === "out" ? p ** 2 : Math.sin(Math.PI * p)));
    }}
    return v;
  }};
  tl.eventCallback("onUpdate", () => MB && MB.setAttribute("stdDeviation", blurAt(tl.time()).toFixed(2) + " 0"));
  if (MB) MB.setAttribute("stdDeviation", blurAt(0).toFixed(2) + " 0");"""


def ENTER(cid, kind):
    if kind == "whip":
        return f'\n  tl.fromTo("#{cid}-all", {{ x: 1080 }}, {{ x: 0, duration: 0.34, ease: "power3.out" }}, 0);', [(0, 0.34, "in")]
    if kind == "rise":
        return f'\n  tl.fromTo("#{cid}-all", {{ y: 520, opacity: 0 }}, {{ y: 0, opacity: 1, duration: 0.8, ease: "power3.out" }}, 0);', []
    return "", []


def EXIT(cid, kind, end):
    if kind == "whip":
        return f'\n  tl.to("#{cid}-all", {{ x: -1080, duration: 0.28, ease: "power3.in" }}, {round(end - 0.28, 2)});', [(round(end - 0.28, 2), 0.28, "out")]
    if kind == "sink":
        return f'\n  tl.to("#{cid}-all", {{ y: 640, opacity: 0, duration: 0.45, ease: "power2.in" }}, {round(end - 0.45, 2)});', []
    return "", []


SCENES = {}


def scene(cid, markup, js, enter="whip", exit_="whip", swaps=(), css=""):
    SCENES[cid] = dict(markup=markup, js=js, enter=enter, exit=exit_, swaps=list(swaps), css=css)


def write_scene(cid, comp_id, dur):
    sc = SCENES[cid]

    def clamp(m):  # ningún video pasa el final de la escena
        tag = m.group(0)
        st = float(re.search(r'data-start="([\d.]+)"', tag).group(1))
        du = float(re.search(r'data-duration="([\d.]+)"', tag).group(1))
        if st >= dur - 0.05:
            return tag.replace('class="clip"', 'class="clip" hidden').replace(f'data-duration="{du}"', 'data-duration="0.05"').replace(f'data-start="{st}"', f'data-start="{round(dur - 0.05, 2)}"')
        return re.sub(r'data-duration="[\d.]+"', f'data-duration="{round(min(du, dur - st), 2)}"', tag)
    markup = re.sub(r'<video [^>]*></video>', clamp, sc["markup"])
    js = sc["js"].replace("__END__", str(dur))
    ein, wi = ENTER(cid, sc["enter"])
    eout, wo = EXIT(cid, sc["exit"], dur)
    wins = wi + wo + [(a, d, "mid") for a, d in sc["swaps"] if a + d <= dur]
    blur = BLUR_JS(cid, wins) if wins else ""
    filt = f' style="filter:url(#{cid}-mb)"' if wins else ""
    (OUT / f"{comp_id}.html").write_text(f"""<template>
  <style>{BASE_CSS}{sc["css"]}
  </style>
  <div id="root" data-composition-id="{comp_id}" data-width="1080" data-height="1920" data-duration="{dur}">
    <svg class="fx"><filter id="{cid}-mb" x="-30%" y="0" width="160%" height="100%" color-interpolation-filters="sRGB"><feGaussianBlur id="{cid}-mbv" stdDeviation="0 0"/></filter></svg>
    <div id="{cid}-all" class="all"{filt}>
    {markup}
    </div>
  </div>
  <script>
  const tl = gsap.timeline({{ paused: true }});{ein}
{js}{eout}{blur}
  window.__timelines["{comp_id}"] = tl;
  </script>
</template>
""", encoding="utf-8", newline="\n")


# ── 1 · Apertura: cara completa, título que cae palabra por palabra ───────────
scene("s1", """<div class="scrim" style="height:1920px;top:0;background:linear-gradient(to bottom, rgba(5,7,10,0) 30%, rgba(5,7,10,.7) 100%)"></div>
    <p id="s1-meta" class="meta" style="top:820px">Pitbull Classic 2026 · 12 y 13 dic</p>
    <h1 id="s1-title" class="title" style="top:868px;font-size:150px"><span id="s1-w1">Tu</span> <span id="s1-w2">entrada,</span><br><span id="s1-w3">paso</span> <span id="s1-w4">a</span> <span id="s1-w5">paso</span></h1>""",
"""  // El cuadro 0 ya muestra el título (miniatura de IG); las palabras asientan con un golpe corto.
  tl.fromTo("#s1-w1, #s1-w2", { scale: 1.18, opacity: 0.0, transformOrigin: "0 80%" }, { scale: 1, opacity: 1, duration: 0.32, ease: "power4.out", stagger: 0.07 }, 0.02);
  tl.fromTo("#s1-w3, #s1-w4, #s1-w5", { scale: 1.18, opacity: 0.0, transformOrigin: "0 80%" }, { scale: 1, opacity: 1, duration: 0.32, ease: "power4.out", stagger: 0.07 }, 0.3);
  tl.fromTo("#s1-meta", { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.4, ease: "power3.out" }, 0.55);
  tl.to("#s1-title, #s1-meta", { opacity: 0, y: -30, duration: 0.3, ease: "power2.in" }, __END__ - 0.42);""",
enter=None, exit_=None,
css="\n.all { height: 1920px; }")

# ── 2 · Antes del evento: sellado con la cuenta regresiva -> el QR se imprime ──
scene("s2", DEVICE("s2-d", [("s2-sealed", "phone/sealed", 0, 2.7, 0.3), ("s2-live", "phone/wallet", 2.5, 4.1, 0.0)]),
f"""  tl.set("#s2-d", {CAM(195, 250, 1.25)}, 0);
  tl.set("#s2-live", {{ opacity: 0 }}, 0);{HAND("s2-d", 6.6)}
  // Acercamiento lento a la cuenta regresiva (el reloj corre en la toma).
  tl.to("#s2-d", {{ ...{CAM(170, 190, 1.75)}, duration: 2.2, ease: "sine.inOut" }}, 0.3);
  // El candado cede: corte seco al pase vivo y la cámara retrocede mientras el QR se imprime.
  tl.set("#s2-live", {{ opacity: 1 }}, 2.5);
  tl.fromTo("#s2-d", {{ ...{CAM(205, 230, 1.95)} }}, {{ ...{CAM(205, 250, 1.4)}, duration: 0.9, ease: "power3.out", immediateRender: false }}, 2.5);
  tl.to("#s2-d", {{ ...{CAM(205, 245, 1.5)}, duration: 3.0, ease: "sine.inOut" }}, 3.4);""",
enter="rise")

# ── 3 · La puerta: toque real en «Mostrar en la puerta» -> pase de puerta -> código ──
TAP3 = 11.71  # wallet.mp4: toque en (209,421); el pase de puerta queda abierto en 12.13
m3 = round(TAP3 - 1.1, 2)
scene("s3", DEVICE("s3-d", [("s3-l", "phone/wallet", 0, 6.8, m3)], extra=TOUCH("s3-t", 209, 421)),
f"""  tl.set("#s3-d", {CAM(209, 400, 1.55)}, 0);{HAND("s3-d", 6.8)}{TAP_JS("s3-t", 1.1)}
  tl.to("#s3-d", {{ ...{CAM(209, 415, 1.7)}, duration: 1.0, ease: "sine.inOut" }}, 0.1);
  // Se abre el pase de puerta: la cámara retrocede para ver nombre y QR.
  tl.to("#s3-d", {{ ...{CAM(195, 300, 1.2)}, duration: 0.75, ease: "power3.inOut" }}, 1.4);
  // ¿No lo lee? Al código de puerta, para dictarlo.
  tl.to("#s3-d", {{ ...{CAM(195, 578, 2.0)}, duration: 0.85, ease: "power3.inOut" }}, 3.2);
  // Vuelve al QR y empuja a través de él: corte a la cámara de Seguridad.
  tl.to("#s3-d", {{ ...{CAM(195, 330, 1.6)}, duration: 0.55, ease: "power3.inOut" }}, __END__ - 1.05);
  tl.to("#s3-d", {{ ...{CAM(195, 330, 6.0)}, duration: 0.5, ease: "power3.in" }}, __END__ - 0.5);
  tl.to("#s3-all", {{ opacity: 0, duration: 0.12, ease: "none" }}, __END__ - 0.12);""",
exit_="push")

# ── 4 · Lo que ve Seguridad: leer no es entrar (entrada: nombre; atleta: foto) ──
# gate.mp4 desde 1.9: ficha azul 0.49, toque en Confirmar 3.22 (195,455), verde 3.35
# athlete.mp4 desde 1.5 (escena 4.9): azul 5.28, toque ~8.43, verde 8.56
scene("s4", DEVICE("s4-a", [("s4-gate", "station/gate", 0, 4.75, 1.9)], light=True, extra=TOUCH("s4-ta", 195, 455))
      + DEVICE("s4-b", [("s4-ath", "station/athlete", 4.6, 6.1, 1.2)], light=True, extra=TOUCH("s4-tb", 195, 462)),
f"""  // Entra desde el QR: la cámara sale del visor del puesto hasta ver la ficha.
  tl.fromTo("#s4-a", {{ ...{CAM(195, 640, 5.0)} }}, {{ ...{CAM(195, 600, 1.45)}, duration: 0.55, ease: "power3.out" }}, 0);
  tl.fromTo("#s4-all", {{ opacity: 0 }}, {{ opacity: 1, duration: 0.1, ease: "none" }}, 0);{HAND("s4-a", 4.7)}
  // Aparece la ficha azul: la cámara sube a leerla.
  tl.to("#s4-a", {{ ...{CAM(195, 300, 1.45)}, duration: 0.7, ease: "power3.inOut" }}, 0.5);{TAP_JS("s4-ta", 3.22)}
  tl.to("#s4-a", {{ ...{CAM(195, 270, 1.6)}, duration: 2.0, ease: "sine.inOut" }}, 1.3);
  // Al atleta: barrido lateral entre los dos teléfonos de Seguridad.
  tl.set("#s4-b", {{ ...{CAM(195, 300, 1.45)}, x: "+=1080" }}, 0);
  tl.to("#s4-a", {{ x: "-=1080", duration: 0.45, ease: "power3.inOut" }}, 4.6);
  tl.to("#s4-b", {{ x: "-=1080", duration: 0.45, ease: "power3.inOut" }}, 4.6);{HAND("s4-b", 6.0)}
  // La foto: la cámara se acerca a la cara de la ficha y vuelve.
  tl.to("#s4-b", {{ ...{CAM(140, 300, 2.0)}, duration: 1.0, ease: "power3.inOut" }}, 5.6);
  tl.to("#s4-b", {{ ...{CAM(195, 300, 1.45)}, duration: 0.8, ease: "power3.inOut" }}, 7.4);{TAP_JS("s4-tb", 8.43)}""",
enter="zoom", swaps=[(4.6, 0.45)])

# ── 5 · Entrenador: dos QR, deslizamiento real; el otro QR en la zona equivocada ──
# coach.mp4 desde 1.5: deslizamiento 4.18 (escena 2.68) · zoneCoach.mp4 desde 3.0: rojo 3.83 (escena 5.03)
scene("s5", DEVICE("s5-a", [("s5-coach", "phone/coach", 0, 4.3, 1.5)],
                   extra=GLOW("s5-ga", 82, 169, 226, 33) + GLOW("s5-gb", 87, 169, 213, 33) + TOUCH("s5-sw", 300, 420))
      + DEVICE("s5-b", [("s5-zone", "station/zoneCoach", 3.9, 3.9, 2.7)], light=True),
f"""  tl.set("#s5-a", {CAM(195, 240, 1.45)}, 0);{HAND("s5-a", 4.2)}
  tl.fromTo("#s5-ga", {{ opacity: 0, scale: 1.1 }}, {{ opacity: 1, scale: 1, duration: 0.35, ease: "power3.out" }}, 0.75);
  tl.to("#s5-ga", {{ opacity: 0, duration: 0.15 }}, 2.4);
  // El dedo desliza hacia la izquierda: pasa al segundo QR (en la toma, 4.18).
  tl.fromTo("#s5-sw", {{ opacity: 0, x: 0 }}, {{ opacity: 1, duration: 0.08 }}, 2.42);
  tl.to("#s5-sw", {{ x: -210, duration: 0.28, ease: "power2.inOut" }}, 2.5);
  tl.to("#s5-sw", {{ opacity: 0, duration: 0.12 }}, 2.78);
  tl.fromTo("#s5-gb", {{ opacity: 0, scale: 1.1 }}, {{ opacity: 1, scale: 1, duration: 0.35, ease: "power3.out" }}, 3.15);
  // Si muestra el otro: barrido al teléfono de Seguridad en Entrada en calor.
  tl.set("#s5-b", {{ ...{CAM(195, 300, 1.45)}, x: "+=1080" }}, 0);
  tl.to("#s5-a", {{ x: "-=1080", duration: 0.45, ease: "power3.inOut" }}, 3.9);
  tl.to("#s5-b", {{ x: "-=1080", duration: 0.45, ease: "power3.inOut" }}, 3.9);{HAND("s5-b", 3.9)}
  tl.to("#s5-b", {{ ...{CAM(195, 260, 1.7)}, duration: 1.6, ease: "sine.inOut" }}, 5.0);""",
swaps=[(3.9, 0.45)])

# ── 6 · Beneficios: la lista real; brillo en «Canjeado» ───────────────────────
scene("s6", DEVICE("s6-d", [("s6-l", "phone/wallet", 0, 5.6, 4.4)], extra=GLOW("s6-g", 46, 629, 21, 21, 8)),
f"""  tl.set("#s6-d", {CAM(195, 660, 1.7)}, 0);{HAND("s6-d", 5.6)}
  tl.to("#s6-d", {{ ...{CAM(180, 655, 2.0)}, duration: 4.8, ease: "sine.inOut" }}, 0.3);
  tl.fromTo("#s6-g", {{ opacity: 0, scale: 1.4 }}, {{ opacity: 1, scale: 1, duration: 0.4, ease: "power3.out" }}, 2.7);
  tl.to("#s6-g", {{ opacity: 0, duration: 0.25 }}, 4.6);""")

# ── 7 · Al entrar: el QR se apaga; si lo vuelven a usar, Seguridad ve la hora ──
scene("s7", DEVICE("s7-a", [("s7-live", "phone/wallet", 0, 1.3, 1.0), ("s7-spent", "phone/spent", 0.6, 2.2, 0.4)])
      + DEVICE("s7-b", [("s7-used", "station/used", 2.4, 3.4, 0.8)], light=True),
f"""  tl.set("#s7-a", {CAM(205, 240, 1.45)}, 0);
  tl.set("#s7-spent", {{ opacity: 0 }}, 0);{HAND("s7-a", 2.6)}
  // El QR se apaga: parpadeo corto y queda la entrada usada.
  tl.to("#s7-live", {{ opacity: 0.35, duration: 0.06, ease: "none", yoyo: true, repeat: 3 }}, 0.62);
  tl.to("#s7-spent", {{ opacity: 1, duration: 0.3, ease: "power2.out" }}, 0.86);
  tl.to("#s7-a", {{ ...{CAM(195, 170, 1.6)}, duration: 0.8, ease: "power3.inOut" }}, 0.9);
  tl.set("#s7-b", {{ ...{CAM(195, 300, 1.45)}, x: "+=1080" }}, 0);
  tl.to("#s7-a", {{ x: "-=1080", duration: 0.45, ease: "power3.inOut" }}, 2.3);
  tl.to("#s7-b", {{ x: "-=1080", duration: 0.45, ease: "power3.inOut" }}, 2.3);{HAND("s7-b", 3.4)}
  tl.to("#s7-b", {{ ...{CAM(195, 250, 1.75)}, duration: 2.0, ease: "sine.inOut" }}, 3.0);""",
swaps=[(2.3, 0.45)])

# ── 8 · Sin señal: PDF en la billetera; el puesto deja pasar y guarda ─────────
# wallet.mp4 en la pausa de beneficios: «Descargar PDF» (209,237) · offline.mp4 desde 5.9: verde punteado 2.65
scene("s8", DEVICE("s8-a", [("s8-l", "phone/wallet", 0, 2.4, 4.6)], extra=TOUCH("s8-t", 209, 237))
      + DEVICE("s8-b", [("s8-off", "station/offline", 1.9, 3.9, 5.6)], light=True),
f"""  tl.set("#s8-a", {CAM(209, 250, 1.8)}, 0);{HAND("s8-a", 2.2)}{TAP_JS("s8-t", 0.9)}
  tl.set("#s8-b", {{ ...{CAM(195, 300, 1.45)}, x: "+=1080" }}, 0);
  tl.to("#s8-a", {{ x: "-=1080", duration: 0.45, ease: "power3.inOut" }}, 1.9);
  tl.to("#s8-b", {{ x: "-=1080", duration: 0.45, ease: "power3.inOut" }}, 1.9);{HAND("s8-b", 3.9)}
  tl.to("#s8-b", {{ ...{CAM(195, 280, 1.7)}, duration: 1.8, ease: "sine.inOut" }}, 2.6);""",
exit_="sink", swaps=[(1.9, 0.45)])

# ── 9 · Cierre: cara completa + sello + tres recordatorios ────────────────────
scene("s9", """<div class="scrim"></div>
    <div id="s9-seal" style="position:absolute;left:92px;top:790px;display:flex;align-items:center;gap:22px">
      <img src="assets/brand/logo-pitbullclassic2.png" style="width:120px;height:120px;border-radius:50%;box-shadow:0 0 0 2px rgba(117,191,234,.45)">
      <span style="font:500 34px/1 Poppins,sans-serif;color:#a8b7c8">×</span>
      <img src="assets/brand/plu-argentina-emblem-ui.png" style="width:120px;height:120px;object-fit:contain">
    </div>
    <ul id="s9-list" style="position:absolute;left:92px;right:92px;top:940px;margin:0;padding:0;list-style:none">
      <li id="s9-l1" class="li">Brillo al máximo</li>
      <li id="s9-l2" class="li">DNI a mano</li>
      <li id="s9-l3" class="li">PDF por si no hay señal</li>
    </ul>""",
"""  tl.fromTo("#s9-seal", { opacity: 0, y: 30 }, { opacity: 1, y: 0, duration: 0.5, ease: "power3.out" }, 0.25);
  tl.fromTo("#s9-l1, #s9-l2, #s9-l3", { opacity: 0, x: -24 }, { opacity: 1, x: 0, duration: 0.4, ease: "power3.out", stagger: 0.12 }, 0.45);""",
enter=None, exit_=None,
css="""
.all { height: 1920px; }
.li { padding: 14px 0; border-top: 1px solid rgba(220,231,240,.2); font: 700 44px/1.15 'Barlow Condensed', sans-serif; letter-spacing: .02em; text-transform: uppercase; color: #f5faff; }
.li:last-child { border-bottom: 1px solid rgba(220,231,240,.2); }""")


# ── Lo que dice el usuario (se reemplaza por su transcripción al recibir la toma) ──
CAPS = {
    "60": [
        ("s1", 0.15, 1.9, "¿Ya tenés tu entrada para el Pitbull?"),
        ("s1", 1.9, 3.3, "Te muestro todo, de tu teléfono a la puerta."),
        ("s2", 0.1, 2.5, "Está en Mi cuenta, Mis entradas."),
        ("s2", 2.5, 6.45, "Tu QR aparece antes del evento: hasta ahí, un candado."),
        ("s3", 0.1, 3.2, "En la puerta, tocá «Mostrar en la puerta» y brillo al máximo."),
        ("s3", 3.2, 6.1, "¿No lo lee? Decí tu código de puerta."),
        ("s4", 0.1, 3.1, "Seguridad lee tu QR… pero leer no es entrar."),
        ("s4", 3.1, 4.6, "Entrás cuando te confirman con tu nombre."),
        ("s4", 4.9, 10.55, "Si competís, también miran tu foto."),
        ("s5", 0.1, 2.4, "¿Sos entrenador? Tenés dos QR,"),
        ("s5", 2.4, 3.9, "y cada uno te dice dónde mostrarlo."),
        ("s5", 4.1, 7.65, "Si mostrás el otro, te avisan: no abre esta zona."),
        ("s6", 0.1, 2.6, "Tus extras se canjean en la mesa con el mismo QR."),
        ("s6", 2.6, 5.45, "Y acá ves cuáles ya retiraste."),
        ("s7", 0.1, 2.3, "Cuando entrás, el QR se apaga: ya cumplió."),
        ("s7", 2.4, 5.65, "Si alguien lo vuelve a usar, Seguridad ve a qué hora entraste."),
        ("s8", 0.1, 1.9, "Sin señal: tu QR queda guardado, y tenés el PDF."),
        ("s8", 2.0, 5.65, "Y si se corta internet, el puesto sigue funcionando."),
        ("s9", 0.2, 2.1, "Brillo alto, DNI a mano,"),
        ("s9", 2.1, 4.15, "¡y nos vemos en la plataforma!"),
    ],
    "30": [
        ("s1", 0.15, 2.95, "¿Ya tenés tu entrada? Así la usás."),
        ("s2", 0.1, 2.4, "Está en Mi cuenta, Mis entradas."),
        ("s2", 2.4, 5.3, "Tu QR aparece antes del evento."),
        ("s3", 0.1, 3.2, "En la puerta, tocá «Mostrar en la puerta» y brillo alto."),
        ("s3", 3.2, 5.35, "¿No lo lee? Decí tu código."),
        ("s4", 0.1, 4.4, "Seguridad lo lee, y entrás cuando te confirman."),
        ("s5", 0.1, 3.7, "¿Entrenador? Cada QR te dice dónde mostrarlo."),
        ("s7", 0.1, 2.4, "Al entrar, tu QR se apaga."),
        ("s9", 0.2, 2.3, "Brillo alto, DNI a mano,"),
        ("s9", 2.3, 4.75, "¡y nos vemos en la plataforma!"),
    ],
}

# Sonido: tonos reales del puesto (assets/sfx, checkinFeedback.js) + interfaz (assets/sfx-ui).
SFX = [  # volúmenes y reglas de SOUND.md (plu-front-2e): barrido sólo en el corte grande, 150 ms entre sonidos
    ("s1", 0.02, "sfx-ui/hit", 0.21),
    ("s2", 2.48, "sfx-ui/lock", 0.25), ("s2", 2.66, "sfx-ui/print", 0.23),
    ("s3", 1.1, "sfx-ui/tap", 0.20), ("s3", 1.45, "sfx-ui/sheet", 0.06),
    ("s3", -0.32, "sfx-ui/whoosh-in", 0.18),   # termina justo en el corte a Seguridad (t < 0: desde el final)
    ("s4", 0.52, "sfx/notice", 0.8), ("s4", 3.22, "sfx-ui/tap", 0.20), ("s4", 3.38, "sfx/checkin_ok", 0.9),
    ("s4", 5.31, "sfx/notice", 0.55), ("s4", 8.43, "sfx-ui/tap", 0.16), ("s4", 8.59, "sfx/checkin_ok", 0.65),
    ("s5", 2.5, "sfx-ui/swipe", 0.12), ("s5", 5.06, "sfx/warning", 0.8),
    ("s7", 3.0, "sfx/error", 0.75),
    ("s8", 0.9, "sfx-ui/tap", 0.20), ("s8", 2.68, "sfx/offline", 0.8),
]

# Planos reales del usuario (opcionales): raw/b1.mp4 ... si existen, entran a pantalla completa.
BROLL = [  # (archivo, escena, inicio local, duración) — ver GUION.md
    ("b1", "s2", 0.0, 1.8),    # la mano saca el teléfono y abre la app
    ("b2", "s4", 0.0, 1.1),    # el QR frente al teléfono de Seguridad
    ("b3", "s6", 2.8, 1.6),    # la mesa: te entregan la remera
    ("b4", "s8", 4.4, 1.4),    # entrando al lugar
]


def wav_len(path):
    with wave.open(str(path)) as w:
        return round(w.getnframes() / w.getframerate(), 3)


def chunks(text):
    """Grupos de hasta 3 palabras (máx. ~20 letras), cortando en la puntuación."""
    words, out, cur = text.split(), [], []
    for w in words:
        if cur and (len(cur) == 3 or len(" ".join(cur + [w])) > 20):
            out.append(cur); cur = []
        cur.append(w)
        if re.search(r"[,.:;?!…]$", w):
            out.append(cur); cur = []
    if cur:
        out.append(cur)
    return out


def starts(v):
    d = D60 if v == "60" else D30
    t, out = 0.0, {}
    for cid in ORDER[v]:
        out[cid] = round(t, 2)
        t += d[cid]
    return out, round(t, 2)


def build(v, want):
    d = D60 if v == "60" else D30
    sfx_ = "c" if v == "30" else ""
    for cid in ORDER[v]:
        write_scene(cid, cid + sfx_, d[cid])
    st, total = starts(v)

    # Subtítulos palabra por palabra: tiempos repartidos por largo de palabra hasta tener la transcripción.
    items, js = [], []
    n = 0
    for cid, a, b, txt in CAPS[v]:
        full = cid in ("s1", "s9")
        groups = chunks(txt)
        allw = [w for g in groups for w in g]
        weights = [len(re.sub(r"\W", "", w)) + 2 for w in allw]
        span = (b - a) - 0.08
        tw, acc = [], st[cid] + a
        for wgt in weights:
            tw.append(round(acc, 3)); acc += span * wgt / sum(weights)
        i = 0
        for g in groups:
            n += 1
            g0, g1 = tw[i], (tw[i + len(g)] if i + len(g) < len(tw) else st[cid] + b)
            spans = " ".join(f'<b id="w{n}-{j}">{w}</b>' for j, w in enumerate(g))
            items.append(f'<p id="c{n}" class="clip cap{" cap--full" if full else ""}" data-start="{round(g0, 2)}" '
                         f'data-duration="{round(g1 - g0, 2)}"><span id="c{n}-s">{spans}</span></p>')
            js.append(f'  tl.fromTo("#c{n}-s", {{ opacity: 0, y: 16, scale: 0.96 }}, {{ opacity: 1, y: 0, scale: 1, duration: 0.14, ease: "power3.out" }}, {round(g0, 2)});')
            for j in range(len(g)):
                t0 = tw[i + j]
                js.append(f'  tl.set("#w{n}-{j}", {{ color: "#75bfea" }}, {round(t0, 2)});')
                if j < len(g) - 1:
                    js.append(f'  tl.set("#w{n}-{j}", {{ color: "#f5faff" }}, {round(tw[i + j + 1], 2)});')
            i += len(g)
    cap_id = f"captions{sfx_}"
    (OUT / f"{cap_id}.html").write_text(f"""<template>
  <style>
  #root {{ position: absolute; inset: 0; }}
  .cap {{ position: absolute; left: 60px; right: 60px; top: 1050px; margin: 0; text-align: center; white-space: nowrap;
    font: 800 64px/1.1 Poppins, sans-serif; letter-spacing: -.01em; color: #f5faff;
    text-shadow: 0 3px 0 rgba(0,0,0,.35), 0 6px 26px rgba(0,0,0,.6); }}
  .cap--full {{ top: 1250px; }}
  .cap span {{ display: inline-block; }}
  .cap b {{ font-weight: 800; color: #f5faff; }}
  </style>
  <div id="root" data-composition-id="{cap_id}" data-width="1080" data-height="1920" data-duration="{total}">
    {chr(10).join("    " + x for x in items).strip()}
  </div>
  <script>
  const tl = gsap.timeline({{ paused: true }});
{chr(10).join(js)}
  window.__timelines["{cap_id}"] = tl;
  </script>
</template>
""", encoding="utf-8", newline="\n")

    hosts = [f'      <div id="{cid}{sfx_}" class="scene" data-composition-id="{cid}{sfx_}" data-composition-src="compositions/{cid}{sfx_}.html" '
             f'data-start="{st[cid]}" data-duration="{d[cid]}" data-track-index="{1 + i % 2}" data-track-kind="graphics" data-width="1080" data-height="1920"></div>'
             for i, cid in enumerate(ORDER[v])]
    audio = []
    for k, (cid, t, f, vol) in enumerate(SFX, 1):
        t = round(d[cid] + t, 2) if cid in st and t < 0 else t
        if cid in st and 0 <= t < d[cid] - 0.05:
            ln = wav_len(HERE / f"assets/{f}.wav")
            audio.append(f'      <audio id="fx{k}" class="clip" data-start="{round(st[cid] + t, 2)}" data-duration="{ln}" '
                         f'data-track-index="{6 + k % 3}" data-volume="{vol}" src="assets/{f}.wav"></audio>')
    broll = []
    for name, cid, t, du in BROLL:
        f = next((p for p in sorted((HERE / "raw").glob(name + ".*")) if p.suffix.lower() in (".mp4", ".mov")), None) if (HERE / "raw").exists() else None
        if f and cid in st and t < d[cid]:
            broll.append(f'      <video id="{name}" class="clip broll" data-start="{round(st[cid] + t, 2)}" data-duration="{du}" data-media-start="0" '
                         f'data-track-index="5" muted playsinline src="raw/{f.name}"></video>')
    raw = HERE / "raw"
    take = next((f for f in sorted(raw.glob("toma.*")) if f.suffix.lower() in (".mp4", ".mov")), None) if raw.exists() else None
    cam = (f'<video id="cam" class="clip" src="raw/{take.name}" data-start="0" data-duration="{total}" data-media-start="{TAKE_IN}" '
           f'data-has-audio="true" data-volume="1" playsinline></video>') if take else \
        '<div id="cam-ph"><span class="head"></span><span class="body"></span><p class="lbl">TU CÁMARA</p></div>'
    split, back = round(st["s2"] - 0.25, 2), round(st["s9"] - 0.3, 2)
    root = ROOT.format(total=total, hosts="\n".join(hosts), audio="\n".join(audio), broll="\n".join(broll), cap_id=cap_id,
                       split=split, back=back, cam=cam, face_drop=FACE_DROP, face_clip=SPLIT_TOP - FACE_DROP, split_top=SPLIT_TOP)
    if v == want:
        (HERE / "index.html").write_text(root, encoding="utf-8", newline="\n")
    print(v, "total", total, "-> index.html" if v == want else "")


ROOT = """<!doctype html>
<html lang="es">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1080, height=1920" />
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
    <!-- Generado por build-reel.py: editar ahí, no acá. -->
    <style>
      * {{ margin: 0; padding: 0; box-sizing: border-box; }}
      html, body {{ width: 1080px; height: 1920px; overflow: hidden; background: #05070a; }}
      #root {{ position: relative; width: 100%; height: 100%; font-family: Poppins, sans-serif; }}
      /* Escenario: la luz de la marca arriba a la izquierda y un halo azul detrás del teléfono. */
      #ground {{ position: absolute; inset: 0; background: radial-gradient(110% 60% at 0% 0%, #101e30 0%, #05070a 64%); }}
      #halo {{ position: absolute; left: 90px; top: 120px; width: 900px; height: 900px; border-radius: 50%;
        background: radial-gradient(closest-side, rgba(25, 79, 145, .34), rgba(25, 79, 145, 0)); }}
      #cam-frame {{ position: absolute; left: 0; top: 0; width: 1080px; height: 1920px; overflow: hidden; z-index: 1; }}
      #cam-ph {{ position: absolute; inset: 0; background: linear-gradient(180deg, #1a2433 0%, #0d131c 100%); }}
      #cam-ph .head {{ position: absolute; left: 370px; top: 470px; width: 340px; height: 400px; border-radius: 50%; background: #2a3546; }}
      #cam-ph .body {{ position: absolute; left: 190px; top: 900px; width: 700px; height: 900px; border-radius: 350px 350px 0 0; background: #222c3b; }}
      #cam-ph .lbl {{ position: absolute; left: 0; right: 0; top: 700px; text-align: center; font: 600 40px/1 Poppins, sans-serif; letter-spacing: .16em; color: #8fa2b8; }}
      #cam {{ position: absolute; left: 0; top: 0; width: 1080px; height: 1920px; object-fit: cover; }}
      /* La unión: el escenario se funde sobre la cara; debajo van los subtítulos. */
      #seam {{ position: absolute; left: 0; top: {split_top}px; width: 1080px; height: 180px; z-index: 1; opacity: 0;
        background: linear-gradient(#05070a 0%, rgba(5, 7, 10, .5) 50%, rgba(5, 7, 10, 0) 100%); }}
      .scene {{ z-index: 2; }}
      .broll {{ position: absolute; left: 0; top: 0; width: 1080px; height: 1920px; object-fit: cover; z-index: 3; }}
      #{cap_id} {{ z-index: 4; }}
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="{total}" data-width="1080" data-height="1920">
      <div id="ground"></div>
      <div id="halo"></div>
      <div id="cam-frame">
        {cam}
      </div>
      <span id="seam"></span>

{hosts}

{broll}

{audio}

      <div id="{cap_id}" data-composition-id="{cap_id}" data-composition-src="compositions/{cap_id}.html" data-start="0" data-duration="{total}" data-track-index="4" data-track-kind="captions" data-width="1080" data-height="1920"></div>
    </div>
    <script>
      window.__timelines = window.__timelines || {{}};
      const tl = gsap.timeline({{ paused: true }});
      // Pantalla partida: la toma baja {face_drop} px y se recorta desde y {split_top}; al cierre vuelve entera.
      const FULL = {{ y: 0, clipPath: "inset(0px 0px 0px 0px)" }};
      const SPLIT = {{ y: {face_drop}, clipPath: "inset({face_clip}px 0px 0px 0px)" }};
      tl.fromTo("#cam-frame", {{ ...FULL }}, {{ ...SPLIT, duration: 0.7, ease: "power3.inOut" }}, {split});
      tl.fromTo("#seam", {{ opacity: 0 }}, {{ opacity: 1, duration: 0.3, ease: "power2.out" }}, {split} + 0.3);
      tl.to("#seam", {{ opacity: 0, duration: 0.2, ease: "power2.in" }}, {back});
      tl.fromTo("#cam-frame", {{ ...SPLIT }}, {{ ...FULL, duration: 0.7, ease: "power3.inOut", immediateRender: false }}, {back});
      // El halo respira apenas detrás del teléfono.
      tl.fromTo("#halo", {{ opacity: 0, scale: 0.9 }}, {{ opacity: 1, scale: 1, duration: 1.2, ease: "power2.out" }}, {split});
      tl.to("#halo", {{ opacity: 0, duration: 0.4 }}, {back});
      window.__timelines["main"] = tl;
    </script>
  </body>
</html>
"""

if __name__ == "__main__":
    want = sys.argv[1] if len(sys.argv) > 1 else "60"
    for old in ("rail.html", "railc.html", "s6c.html", "s8c.html"):
        (OUT / old).unlink(missing_ok=True)
    build("60", want)
    build("30", want)
    print("ok")
