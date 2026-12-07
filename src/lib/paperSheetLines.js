const LINE = /^(\S+)\s+(\d{1,2})[:.](\d{2})(?:\s+(\S{1,12}))?(?:\s+(.+))?$/

/** "AAAA-MM-DD" de hoy en Argentina, para fechar la hora anotada en papel. */
function argentinaToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

/**
 * Una fila por línea: `REF HH:MM INICIALES observación`. Las iniciales y la
 * observación son opcionales. La fecha es la de hoy: lo de otra jornada lo
 * rechaza el servidor (queda a revisión).
 */
export function parsePaperLines(text, day = argentinaToday()) {
  const entries = []
  const invalid = []
  String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .forEach((line, index) => {
      const match = LINE.exec(line)
      const hours = Number(match?.[2])
      const minutes = Number(match?.[3])
      if (!match || hours > 23 || minutes > 59) {
        invalid.push(index + 1)
        return
      }
      entries.push({
        ref: match[1].toUpperCase(),
        markedAt: `${day}T${String(hours).padStart(2, '0')}:${match[3]}:00-03:00`,
        ...(match[4] ? { operator: match[4] } : {}),
        ...(match[5] ? { note: match[5].slice(0, 200) } : {}),
      })
    })
  return { entries, invalid }
}
