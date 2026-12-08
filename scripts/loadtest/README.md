# Prueba de carga de la puerta

Mide el ingreso bajo concurrencia y comprueba, con la base real, las garantías del libro encadenado
(`supabase/migrations/20280110100000_audit_ledger.sql`). **Solo contra la base local.**

```bash
# Copia de supabase/ con otro project_id y puertos libres (ver memoria del repo sobre puertos)
npx supabase db start --workdir <copia>
scripts/loadtest/run-checkin-load.sh supabase_db_<project_id> 60 84
```

Qué hace:

1. `checkin-setup.sql` crea una orden con 1000 entradas pagas y vigentes (`Q?Z-xxx`, un prefijo por corrida) y
   `loadtest_scan(n)`, que hace lo mismo que el servidor: RPC `staff_check_in_ticket` y una fila en
   `checkin_scan_events` con el veredicto.
2. `pgbench` lanza 60 conexiones que escanean entradas al azar: muchas se repiten a propósito,
   como una persona que vuelve a pasar o un QR copiado. En paralelo, 4 conexiones llaman al sellador.
3. `checkin-verify.sql` comprueba que ninguna entrada entró dos veces, que cada escaneo quedó en el
   libro y recalcula la cadena entera en SQL.

Resultado del 07/12/2026 (Supabase local, Postgres 17, notebook de desarrollo): 5040 escaneos en
1,9 s (≈2690/s, latencia media 21 ms, 0 fallas), 992 ingresos, 0 dobles, 4048 rechazos "ya usada",
7024 registros en el libro, 0 eslabones rotos.

El cuello real de producción no es la base: el pooler de la instancia Nano tiene 15 conexiones para
todo el proyecto. 60 conexiones acá equivalen a muchos más teléfonos, porque cada escaneo dura
milisegundos y el servidor reutiliza conexiones.
