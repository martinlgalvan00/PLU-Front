# Agentes — PLU ARG / Maximal

Este proyecto usa **agent skills** internas en [`/agent-skills`](./agent-skills/).

## Antes de implementar

1. Leer [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) y [`docs/BUSINESS_RULES.md`](./docs/BUSINESS_RULES.md)
2. Para UI/UX/estilos/responsive/motion: invocar primero [`.claude/skills/plu-frontend-design`](./.claude/skills/plu-frontend-design/SKILL.md)
   (autoridad de marca y jerarquía frente a cualquier otra guía), después las skills tácticas
   de `/agent-skills/` (`design-upgrade` proceso/QA, `design-system-plu` inventario de
   componentes, `design-ux-ui` refinar una sección puntual, `motion-premium` para
   TiltCard / showcases / transiciones elegantes). Skills externas en `.claude/skills/`
   (`landing-page-design`, `scroll-world`, `unslop-ui`) son **método opcional**: leer su `PLU.md` y
   nunca pisar tokens/marca.
3. Seguir el procedimiento de la skill paso a paso

## Skills disponibles

| Skill | Uso |
|-------|-----|
| `project-bootstrap` | Inicializar, instalar, validar build |
| `business-analysis` | Reglas de negocio y backlog |
| `plu-frontend-design` | Autoridad visual: elegancia, minimalismo, marca, método y evidencia |
| `design-system-plu` | CSS y componentes visuales |
| `design-upgrade` | Mejora visual, UX, responsive y QA por pantalla |
| `design-ux-ui` | Refinar sección concreta: CSS moderno, navegación y composición editorial |
| `motion-premium` | Motion de presencia: credencial, TiltCard, stagger, settle |
| `landing-page-design` | Método de conversión/estructura de landings (`.claude/skills/…`; ver `PLU.md`) |
| `scroll-world` | Landing cinematic scroll-3D opcional (costo APIs; ver `PLU.md`; no default) |
| `unslop-ui` | Limpieza de UI genérica: 50 checks (`.claude/skills/…`; ver `PLU.md`) |
| `auth-rbac` | Roles y permisos |
| `database-modeling` | Prisma schema y migraciones |
| `mercado-pago` | Pagos Checkout Pro |
| `brevo-emails` | Emails transaccionales |
| `forms-validation` | Formularios y validación |
| `events-registrations` | Eventos e inscripciones |
| `export-plu` | Exportaciones CSV/XLSX |
| `liftingcast-import` | Import resultados LiftingCast |
| `admin-panel` | Panel administrativo |
| `testing-qa` | Tests y QA |
| `docs-handoff` | Documentación |

## Convenciones

- Lógica de negocio en `src/services/`, no en componentes
- CSS en `src/styles/`, tokens en `variables.css`
- Integraciones con adaptadores mockeables
- Nunca confirmar pagos desde frontend
- Responder en español rioplatense
