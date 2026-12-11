# Sonidos de interfaz del reel, sintetizados en local (sin APIs): python scripts/sfx-ui.py
# Salida: assets/sfx-ui/*.wav, 48 kHz, mono, 16 bit, pico de cada archivo en −1 dBFS.
# Todo con semilla fija: correrlo dos veces da los mismos archivos.
import math
import wave
from pathlib import Path

import numpy as np

SR = 48000
OUT = Path(__file__).resolve().parent.parent / "assets" / "sfx-ui"
OUT.mkdir(parents=True, exist_ok=True)
rng = np.random.default_rng(20261208)


def t_axis(sec):
    return np.arange(int(SR * sec)) / SR


def noise(sec, pink=False):
    n = rng.standard_normal(int(SR * sec))
    if pink:  # 1/f aproximado (Voss-McCartney simplificado por filtros de un polo)
        out = np.zeros_like(n)
        for a, g in ((0.99886, 0.0555179), (0.99332, 0.0750759), (0.96900, 0.1538520), (0.86650, 0.3104856), (0.55000, 0.5329522)):
            s = 0.0
            st = np.empty_like(n)
            for i, x in enumerate(n):
                s = a * s + x * g
                st[i] = s
            out += st
        n = out + n * 0.1848
    return n / (np.max(np.abs(n)) + 1e-9)


def biquad(x, kind, f, q=0.707):
    """Filtro RBJ; f puede ser un número o un arreglo (barrido), recalculado cada 32 muestras."""
    f = np.broadcast_to(np.asarray(f, dtype=float), x.shape)
    y = np.zeros_like(x)
    x1 = x2 = y1 = y2 = 0.0
    for start in range(0, len(x), 32):
        w = 2 * math.pi * min(f[start], SR * 0.45) / SR
        c, s = math.cos(w), math.sin(w)
        al = s / (2 * q)
        if kind == "lp":
            b0, b1, b2 = (1 - c) / 2, 1 - c, (1 - c) / 2
        elif kind == "hp":
            b0, b1, b2 = (1 + c) / 2, -(1 + c), (1 + c) / 2
        else:  # bp, ganancia 0 dB en el centro
            b0, b1, b2 = al, 0.0, -al
        a0, a1, a2 = 1 + al, -2 * c, 1 - al
        b0, b1, b2, a1, a2 = b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0
        for i in range(start, min(start + 32, len(x))):
            xi = x[i]
            yi = b0 * xi + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
            x2, x1, y2, y1 = x1, xi, y1, yi
            y[i] = yi
    return y


def env_ad(n, attack, decay_tau):
    t = np.arange(n) / SR
    e = np.exp(-np.maximum(t - attack, 0) / decay_tau)
    if attack > 0:
        e = np.where(t < attack, t / attack, e)
    return e


def fades(x, fi=0.002, fo=0.008):
    a, b = int(SR * fi), int(SR * fo)
    if a:
        x[:a] *= np.linspace(0, 1, a)
    if b:
        x[-b:] *= np.linspace(1, 0, b)
    return x


def place(buf, sig, at):
    i = int(SR * at)
    j = min(len(buf), i + len(sig))
    buf[i:j] += sig[: j - i]
    return buf


def write(name, x):
    x = fades(np.asarray(x, dtype=float))
    x = x - np.mean(x)  # sin componente continua
    peak = np.max(np.abs(x))
    x = x / peak * 10 ** (-1 / 20)  # −1 dBFS
    pcm = np.int16(np.clip(x, -1, 1) * 32767)
    with wave.open(str(OUT / f"{name}.wav"), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    print(f"{name}.wav  {len(x) / SR * 1000:.0f} ms")


# ── tap: toque en vidrio. Transitorio corto + cuerpo de plástico, sin "beep" ──
def tap():
    d = 0.05
    t = t_axis(d)
    click = biquad(noise(d), "bp", 3200, 1.2) * env_ad(len(t), 0.0004, 0.0016)
    body = biquad(noise(d), "bp", 330, 6.0) * env_ad(len(t), 0.0008, 0.008) * 1.6
    knock = biquad(noise(d), "bp", 900, 2.0) * env_ad(len(t), 0.0006, 0.004) * 0.7
    return biquad(click + body + knock, "lp", 9000)


# ── swipe: el dedo que arrastra; ruido filtrado que sube y se apaga ──
def swipe():
    d = 0.25
    t = t_axis(d)
    sweep = 1400 * (3200 / 1400) ** (t / d)
    x = biquad(noise(d), "bp", sweep, 1.6)
    e = np.sin(np.pi * np.clip(t / d, 0, 1)) ** 2 * np.exp(-t / 0.18)
    return biquad(x * e, "hp", 350)


# ── whoosh: barrido de pasabanda; "in" crece hacia el corte, "out" se aleja ──
def whoosh(direction):
    d = 0.32
    t = t_axis(d)
    p = t / d
    if direction == "in":
        sweep = 500 * (3600 / 500) ** (p ** 1.4)
        e = (p ** 2.2) * (1 - np.clip((p - 0.93) / 0.07, 0, 1))
    else:
        sweep = 3600 * (500 / 3600) ** (p ** 0.7)
        e = np.clip(p / 0.04, 0, 1) * (1 - p) ** 2.4
    x = biquad(noise(d, pink=True), "bp", sweep, 1.1)
    x = biquad(x * e, "hp", 180)  # sin graves retumbantes
    return biquad(x, "lp", 7000)


# ── sheet: la hoja del pase que sube; aire suave, casi nada ──
def sheet():
    d = 0.3
    t = t_axis(d)
    sweep = 700 * (1700 / 700) ** (t / d)
    x = biquad(noise(d, pink=True), "bp", sweep, 0.9)
    e = np.sin(np.pi * np.clip(t / d, 0, 1)) ** 1.5
    return biquad(x * e, "lp", 4000)


# ── print: el QR que aparece de arriba a abajo; granos finos que se aceleran y se van ──
def print_qr():
    d = 0.6
    buf = np.zeros(int(SR * d))
    at = 0.01
    while at < d - 0.04:
        g = 0.0025
        grain = biquad(noise(g + 0.004), "bp", rng.uniform(3500, 5200), 2.5) * env_ad(int(SR * (g + 0.004)), 0.0003, 0.0011)
        p = at / d
        amp = math.sin(math.pi * min(p / 0.92, 1)) * rng.uniform(0.55, 1.0)
        place(buf, grain * amp, at)
        at += rng.uniform(0.006, 0.016) * (1.15 - 0.6 * p)
    t = t_axis(d)
    bed = biquad(noise(d), "bp", 2600 * (4200 / 2600) ** (t / d), 1.4) * np.sin(np.pi * t / d) ** 2 * 0.08
    return biquad(buf + bed, "lp", 8000)


# ── lock: el candado que cede; dos chasquidos metálicos cortos ──
def lock():
    d = 0.2
    buf = np.zeros(int(SR * d))
    for at, f1, f2, amp in ((0.0, 2350, 3900, 1.0), (0.072, 3100, 5200, 0.62)):
        n = int(SR * 0.05)
        t = np.arange(n) / SR
        nz = noise(0.05)
        ring = (biquad(nz, "bp", f1, 9.0) + 0.5 * biquad(nz, "bp", f2, 9.0) + 0.35 * biquad(nz, "bp", f1 * 1.47, 7.0)) * env_ad(n, 0.0003, 0.007) * 7.0
        trans = biquad(biquad(noise(0.05), "hp", 1800), "lp", 7500) * env_ad(n, 0.0002, 0.0012)
        thud = np.sin(2 * math.pi * 420 * t) * env_ad(n, 0.0005, 0.004) * 0.12
        place(buf, (ring * 0.5 + trans + thud) * amp, at)
    return buf


# ── hit: golpe grave suave para el título; caída de tono, sin cola larga ──
def hit():
    d = 0.42
    t = t_axis(d)
    f = 52 + 58 * np.exp(-t / 0.045)
    phase = 2 * math.pi * np.cumsum(f) / SR
    sub = np.sin(phase) * env_ad(len(t), 0.003, 0.08) * 0.32
    top = biquad(noise(d), "lp", 1800) * env_ad(len(t), 0.0008, 0.012) * 0.35
    air = biquad(noise(d, pink=True), "bp", 900, 0.7) * env_ad(len(t), 0.004, 0.09) * 0.12
    knock = biquad(noise(d), "bp", 190, 3.0) * env_ad(len(t), 0.002, 0.06) * 9.0
    harm = np.sin(2 * phase) * env_ad(len(t), 0.003, 0.07) * 0.6 + np.sin(3 * phase) * env_ad(len(t), 0.003, 0.05) * 0.45
    return np.tanh(1.6 * (sub + harm + knock + top + air)) / math.tanh(1.6)


for name, fn in (("tap", tap), ("swipe", swipe), ("whoosh-in", lambda: whoosh("in")), ("whoosh-out", lambda: whoosh("out")),
                 ("sheet", sheet), ("print", print_qr), ("lock", lock), ("hit", hit)):
    write(name, fn())
