/**
 * Analítica de un meet a partir de filas ya importadas.
 * El coeficiente reusa DOTS + McCulloch de meetAwards. Los estándares
 * quedan pendientes hasta que exista la tabla oficial.
 */

import { bestMeetStandard } from './classificationStandards.js'
import {
  computeMeetAwards,
  dotsScore,
  mccullochCoefficient,
  normalizeSex,
} from './meetAwards.js'

const MASTER_DIVISION = /m[aá]ster|masters?/i

function asNumber(value) {
  if (value == null || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function positive(value) {
  const number = asNumber(value)
  return number != null && number > 0 ? number : null
}

function roundScore(value) {
  if (value == null || !Number.isFinite(value)) return null
  return Math.round(value * 10) / 10
}

function pickBest(rows, readMark) {
  let winner = null
  for (const row of rows) {
    const mark = readMark(row)
    if (mark == null) continue
    if (
      !winner ||
      mark > winner.mark ||
      (mark === winner.mark && String(row.athleteName ?? '') < String(winner.athleteName ?? ''))
    ) {
      winner = {
        athleteName: String(row.athleteName ?? '').trim(),
        mark,
        markKg: mark,
        totalKg: positive(row.totalKg),
        bodyweightKg: positive(row.bodyweightKg),
        sex: normalizeSex(row.sex),
        division: row.division ?? null,
      }
    }
  }
  return winner
}

function increment(map, key) {
  const label = String(key ?? '').trim() || 'Sin dato'
  map[label] = (map[label] ?? 0) + 1
}

function scoreFor(row) {
  const dots = dotsScore(row.sex, row.bodyweightKg, row.totalKg)
  const age = asNumber(row.age)
  const masterByDivision = MASTER_DIVISION.test(String(row.division ?? ''))
  const missingMasterAge = masterByDivision && (age == null || !Number.isFinite(age))
  if (dots == null || missingMasterAge) return { dots, score: null }
  const coefficient = age != null && age >= 40 ? mccullochCoefficient(age) : 1
  if (coefficient == null) return { dots, score: null }
  return { dots, score: dots * coefficient }
}

export function computeMeetAnalytics(rows = []) {
  const list = Array.isArray(rows) ? rows : []
  const awards = computeMeetAwards(list)
  const bySex = { M: 0, F: 0 }
  const byDivision = {}
  const byEquipment = {}
  let missingSex = 0
  let missingBodyweight = 0

  const scored = list.map((row) => {
    const sex = normalizeSex(row.sex)
    if (!sex) missingSex += 1
    else bySex[sex] += 1
    if (positive(row.bodyweightKg) == null) missingBodyweight += 1
    increment(byDivision, row.division)
    increment(byEquipment, row.equipment)
    const { dots, score } = scoreFor(row)
    return { ...row, dots, score }
  })

  const bestDotsRow = pickBest(scored, (row) => positive(row.dots))
  const bestCoefficient = awards.bestLifter
    ? {
        athleteName: awards.bestLifter.athleteName,
        score: awards.bestLifter.score,
        dots: awards.bestLifter.dots,
        totalKg: awards.bestLifter.totalKg,
        bodyweightKg: awards.bestLifter.bodyweightKg,
        sex: awards.bestLifter.sex,
        division: awards.bestLifter.division,
      }
    : null

  return {
    bestCoefficient,
    bestDots: bestDotsRow
      ? {
          athleteName: bestDotsRow.athleteName,
          dots: roundScore(bestDotsRow.mark),
          totalKg: bestDotsRow.totalKg,
          bodyweightKg: bestDotsRow.bodyweightKg,
          sex: bestDotsRow.sex,
          division: bestDotsRow.division,
        }
      : null,
    bestTotal: pickBest(list, (row) => positive(row.totalKg)),
    bestSquat: pickBest(list, (row) => positive(row.bestSquatKg)),
    bestBench: pickBest(list, (row) => positive(row.bestBenchKg)),
    bestDeadlift: pickBest(list, (row) => positive(row.bestDeadliftKg)),
    counts: {
      lifters: list.length,
      bySex,
      byDivision,
      byEquipment,
    },
    quality: {
      missingSex,
      missingBodyweight,
      mastersMissingAge: awards.mastersMissingAge,
    },
    standards: bestMeetStandard(list),
  }
}
