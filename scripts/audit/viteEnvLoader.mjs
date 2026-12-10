// Las piezas del puesto (src/) se escriben para Vite y algunas, de rebote,
// leen `import.meta.env`, que en Node no existe. Registra el gancho que lo
// reemplaza por un entorno vacío. Sólo afecta a módulos de src/ cargados
// DESPUÉS de este registro (por eso la auditoría se importa dinámicamente).
import { register } from 'node:module'

register('./viteEnvHooks.mjs', import.meta.url)
