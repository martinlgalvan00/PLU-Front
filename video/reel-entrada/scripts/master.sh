#!/usr/bin/env bash
# Master para Instagram: audio a −14 LUFS integrado y −1 dBTP, AAC 320k a 48 kHz,
# video sin recodificar (-c:v copy) y +faststart.
# Uso: bash scripts/master.sh renders/entrada.mp4 renders/salida.mp4
#
# Por qué así: los pitidos del puesto son picos cortos. Subir el volumen hasta −14 LUFS
# con loudnorm lineal los pasaría del techo, y loudnorm entonces se queda corto (−17/−18 LUFS).
# Por eso: 1) medir, 2) llevar a −14 con un limitador sobremuestreado que ataja sólo esos picos,
# 3) codificar en AAC. Mide con loudnorm (EBU R128) en cada pasada.
set -euo pipefail

IN="${1:?falta el archivo de entrada}"
OUT="${2:?falta el archivo de salida}"
TARGET_I=-14
TARGET_TP=-1
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

measure() {  # imprime "I TP LRA THRESH OFFSET" de un archivo de audio o video
  ffmpeg -hide_banner -nostats -i "$1" -map 0:a:0 \
    -af "loudnorm=I=${TARGET_I}:TP=${TARGET_TP}:LRA=11:print_format=json" -f null - 2>&1 \
    | sed -n '/^{/,/^}/p' \
    | awk -F'"' '/input_i/{i=$4} /input_tp/{tp=$4} /input_lra/{l=$4} /input_thresh/{th=$4} /target_offset/{o=$4} END{print i, tp, l, th, o}'
}

read -r I0 TP0 _ _ _ <<<"$(measure "$IN")"
[ -n "$I0" ] || { echo "No se pudo medir el audio de $IN" >&2; exit 1; }
echo "Entrada: ${I0} LUFS · ${TP0} dBTP"

# 2) Ganancia + limitador sobremuestreado 4x, y se mide YA codificado en AAC (el códec sube los
#    picos ~1 dB). Se corrige la ganancia hasta ±0,2 LU del objetivo y, si el true peak pasa de
#    −1 dBTP, se baja el techo del limitador. Así lo medido es exactamente lo que se entrega.
CHAIN() { echo "volume=$1dB,aresample=192000,alimiter=limit=$2:attack=1:release=60:level=false,aresample=48000"; }
GAIN="$(awk -v t="$TARGET_I" -v i="$I0" 'BEGIN{printf "%.2f", t - i}')"
CEIL_DB=-2.0
for pass in 1 2 3 4 5 6 7 8; do
  LIM="$(awk -v c="$CEIL_DB" 'BEGIN{printf "%.4f", 10^(c/20)}')"
  ffmpeg -hide_banner -loglevel error -y -i "$IN" -map 0:a:0 -af "$(CHAIN "$GAIN" "$LIM")" \
    -c:a aac -b:a 320k -ar 48000 -ac 2 "$TMP/a.m4a"
  read -r I1 TP1 _ _ _ <<<"$(measure "$TMP/a.m4a")"
  echo "  pasada $pass: ganancia ${GAIN} dB, techo ${CEIL_DB} dB -> ${I1} LUFS · ${TP1} dBTP"
  OK="$(awk -v i="$I1" -v tp="$TP1" -v t="$TARGET_I" -v m="$TARGET_TP" 'BEGIN{print (i-t<0.2 && t-i<0.2 && tp<=m) ? 1 : 0}')"
  [ "$OK" = 1 ] && break
  # El limitador come sonoridad: la corrección de ganancia va sobrerrelajada (x1,5).
  GAIN="$(awk -v g="$GAIN" -v t="$TARGET_I" -v i="$I1" 'BEGIN{printf "%.2f", g + 1.5*(t - i)}')"
  CEIL_DB="$(awk -v c="$CEIL_DB" -v tp="$TP1" -v m="$TARGET_TP" 'BEGIN{d=tp-m; printf "%.2f", (d>0) ? c-d-0.1 : c}')"
done
[ "$OK" = 1 ] || echo "  Aviso: no convergió del todo; queda lo de la última pasada." >&2

# 3) Mux final: el AAC medido tal cual, video copiado.
ffmpeg -hide_banner -loglevel error -y -i "$IN" -i "$TMP/a.m4a" -map 0:v:0 -map 1:a:0 \
  -c:v copy -c:a copy -movflags +faststart "$OUT"

# Verificación del resultado (true peak por ebur128, sobremuestreado)
ffmpeg -hide_banner -nostats -i "$OUT" -map 0:a:0 -af "ebur128=peak=true" -f null - 2>&1 \
  | awk '/Summary:/{s=1} s&&/ I:/{i=$2} s&&/Peak:/{p=$2} END{printf "Salida: %s LUFS integrado · %s dBTP\n", i, p}'
echo "Listo: $OUT"
