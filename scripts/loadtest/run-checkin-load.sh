#!/usr/bin/env bash
# Prueba de carga de la puerta contra el Postgres LOCAL de Supabase.
# Uso: scripts/loadtest/run-checkin-load.sh <contenedor_db> [clientes] [escaneos_por_cliente]
#   contenedor_db: el de `supabase db start`, p. ej. supabase_db_plu-traza-lt
# Nunca apunta a una URL: corre dentro del contenedor con docker exec.
set -euo pipefail
CONTAINER="${1:?Falta el contenedor de la base local (supabase_db_<project_id>)}"
CLIENTS="${2:-60}"
PER_CLIENT="${3:-84}"
# `pwd -W` en Git Bash: docker.exe necesita la ruta de Windows.
HERE="$(cd "$(dirname "$0")" && (pwd -W 2>/dev/null || pwd))"
export MSYS_NO_PATHCONV=1

for file in checkin-setup.sql checkin-verify.sql scan.pgbench seal.pgbench; do
  docker cp "$HERE/$file" "$CONTAINER:/tmp/$file"
done

docker exec "$CONTAINER" psql -U postgres -v ON_ERROR_STOP=1 -v local_only=1 -f /tmp/checkin-setup.sql
# El sellador corre en paralelo a los escaneos, como el cron en un día de evento.
docker exec "$CONTAINER" sh -c "pgbench -U postgres -n -c 4 -j 1 -T 20 -f /tmp/seal.pgbench postgres > /tmp/seal.out 2>&1 &
  pgbench -U postgres -n -c $CLIENTS -j 6 -t $PER_CLIENT -r -f /tmp/scan.pgbench postgres; wait"
docker exec "$CONTAINER" psql -U postgres -v ON_ERROR_STOP=1 -v local_only=1 -f /tmp/checkin-verify.sql
