import { HttpError } from './errors.js'

export function validateBody(schema) {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body)
    if (!result.success) {
      const errors = result.error.flatten().fieldErrors
      next(new HttpError(400, Object.values(errors).flat()[0] || 'Datos inválidos', errors))
      return
    }

    req.validatedBody = result.data
    next()
  }
}

/**
 * Ruta de objeto de Storage que manda el cliente al registrar un archivo que
 * subió (comprobante, documento). Las RPC solo miran la primera carpeta, así
 * que `<orden>/../<otra-orden>/x.pdf` pasaba y el proxy de descarga terminaba
 * sirviendo el archivo de otro. Acá solo entra la forma que generan nuestras
 * URLs de subida: segmentos con los caracteres de `safeName`, sin `.` ni `..`.
 */
export function isSafeStorageObjectPath(path) {
  const segments = String(path ?? '').split('/')
  return (
    segments.length >= 2 &&
    segments.length <= 4 &&
    segments.every((segment) => /^[\w.\-()+ ]+$/.test(segment) && !/^\.+$/.test(segment))
  )
}
