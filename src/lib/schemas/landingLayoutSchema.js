import {
  CORE_BLOCK_ORDER,
  CUSTOM_BLOCK_TYPES,
  isSafeLandingFilePath,
  isSafeLandingHref,
  isSafeLandingImagePath,
  isSafeLandingSocialHref,
  isSafeLandingVideoUrl,
  LANDING_BLOCK_LIMITS,
  LANDING_SOCIAL_KEYS,
} from '../eventLandingLayout.js'
import { LANDING_MOTION_PRESETS } from '../eventLandingMotion.js'

/**
 * Esquema Zod del `layout` de una landing Constructor. Lo comparten el panel
 * (`adminEvent.js`) y la ruta del servidor (`server/routes/events.js`) para que
 * los topes no se desalineen; espeja además la RPC
 * `staff_merge_event_landing_layout`.
 *
 * @param {typeof import('zod').z} z
 */
export function buildLandingLayoutSchema(z) {
  const text = (max) => z.string().trim().max(max)
  const blockTypes = [...CORE_BLOCK_ORDER, ...Object.keys(CUSTOM_BLOCK_TYPES)]

  // Una regla por clave, derivada de los tipos de bloque: una clave nueva en
  // `CUSTOM_BLOCK_TYPES` entra acá con su tope sin tocar este archivo.
  const socialKeys = new Set(LANDING_SOCIAL_KEYS)
  const rule = (key, limitKey) => {
    const base = text(LANDING_BLOCK_LIMITS[limitKey])
    if (limitKey === 'href') {
      return socialKeys.has(key)
        ? base.refine(isSafeLandingSocialHref, 'landingLayoutSocialInvalid')
        : base.refine(isSafeLandingHref, 'landingLayoutHrefInvalid')
    }
    if (limitKey === 'path') return base.refine(isSafeLandingImagePath, 'landingHeroImagePathInvalid')
    if (limitKey === 'file') return base.refine(isSafeLandingFilePath, 'landingLayoutFileInvalid')
    if (limitKey === 'video') return base.refine(isSafeLandingVideoUrl, 'landingLayoutVideoInvalid')
    return base
  }
  const shape = {}
  for (const blockProps of Object.values(CUSTOM_BLOCK_TYPES)) {
    for (const [key, limitKey] of Object.entries(blockProps)) {
      shape[key] ??= rule(key, limitKey).optional()
    }
  }
  const props = z.object(shape).strict()

  const hex = z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'landingLayoutColorInvalid')

  return z.object({
    blocks: z
      .array(
        z
          .object({
            id: z.string(),
            type: z.enum(blockTypes),
            visible: z.boolean().optional(),
            props: props.optional(),
          })
          // Integrado: su id es el tipo (`weighIns` lleva mayúscula). Propio:
          // minúsculas, números y guiones.
          .refine(
            (block) =>
              CORE_BLOCK_ORDER.includes(block.type)
                ? block.id === block.type
                : /^[a-z0-9][a-z0-9-]{0,39}$/.test(block.id),
            { message: 'landingLayoutBlockIdInvalid', path: ['id'] },
          ),
      )
      .max(LANDING_BLOCK_LIMITS.maxBlocks, 'landingLayoutBlocksMax')
      .optional(),
    palette: z
      .object({
        accent: hex.optional(),
        action: hex.optional(),
        background: hex.optional(),
      })
      .strict()
      .optional(),
    motion: z.enum(LANDING_MOTION_PRESETS, 'landingLayoutMotionInvalid').optional(),
  })
}
