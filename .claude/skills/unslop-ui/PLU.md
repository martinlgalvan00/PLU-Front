# Adaptador PLU — unslop-ui

Origen: [una/unslop-ui](https://github.com/una/unslop-ui) (MIT).

## Jerarquía (obligatoria)

1. Reglas de negocio, rutas, permisos y contratos API del repo.
2. [`.claude/skills/plu-frontend-design/SKILL.md`](../plu-frontend-design/SKILL.md) — autoridad visual.
3. Tokens y temas ejecutados: `src/styles/tokens/palette.css`, `src/styles/variables.css`, `themes/*`.
4. Pedido concreto del usuario.
5. Esta skill — **solo como método** de limpieza (borrar, alinear, unificar estados). Nunca como identidad.

La propia skill dice: lo que eligió el usuario gana. En PLU, esas elecciones ya están en `plu-frontend-design`.

## Qué usar de esta skill

- Los 50 checks como inventario de hábitos genéricos.
- El orden: mirar el render, medir, borrar, alinear, unificar comportamiento, reportar.
- Formato de entrega: Fixed / Left alone / Not checked.

## Qué NO aplicar en PLU

Estos checks chocan con decisiones de marca ya tomadas. Conservarlas y mencionar el conflicto:

- **12–13.** Poppins + Barlow Condensed + `lucide-react`. No cambiar tipografía ni set de iconos.
- **17.** Kickers tracked/uppercase que no duplican el H2. Recortar solo cuando el eyebrow repite el título.
- **2 / 6.** Oro PLU, celeste argentino y amarillo Pitbull como acento de marca. Quitar glow de cards genéricas; no apagar el acento de meet.
- **19 / 40.** `·` en líneas de marca (`PLU ARG · 26/27`). Sacarlo de filas de tabla cuando cada dato pueda ir en su columna.
- **49.** `whileInView` one-shot por sección, permitido por `plu-frontend-design`. No borrar en masa. Quitar loops y motion que ignore `prefers-reduced-motion`.
- CelebrationBurst en los tres cierres de trámite (afiliación acreditada, credencial emitida, inscripción confirmada).
- Dots live que reflejan estado real y se apagan si el dato está stale.
- Badges de estado en colas operativas que el staff escanea todo el día.
- Copy institucional confirmado, salvo duplicado, hype vacío o error vago.
- `IntersectionObserver` de lazy load, video, capacidad y chalk: no es fade-in decorativo.
- `--gradient-brand` como firma breve, no como fondo genérico.

## Cómo trabajar

1. Invocar primero `plu-frontend-design`.
2. Leer este `PLU.md`.
3. Auditar el render real antes de editar.
4. Implementar con CSS modular y componentes existentes.
5. No poner DNI, mails ni tokens en la URL al persistir filtros.
6. QA: desktop angosto/amplio, tablet, mobile, light/dark, lint/test/build según alcance.
