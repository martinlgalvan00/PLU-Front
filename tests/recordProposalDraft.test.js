import { describe, expect, it } from 'vitest'
import {
  applyAthlete,
  applyDraftChange,
  applyMeet,
  clearProposalFields,
  countRecordsByStatus,
  duplicateLifts,
  markVersusPublished,
  proposalPayload,
  proposalPayloads,
  publishedRecordForClass,
  queueVerdict,
  weightClassForSex,
} from '../src/lib/recordProposalDraft.js'

const TODAY = '2026-12-18'

describe('weightClassForSex', () => {
  it('corrige una clase que no existe para el sexo nuevo', () => {
    expect(weightClassForSex('Male', '44')).toBe('52')
    expect(weightClassForSex('Female', '44')).toBe('44')
  })

  it('conserva la clase si vale para los dos sexos', () => {
    expect(weightClassForSex('Male', '82,5')).toBe('82,5')
    expect(weightClassForSex('Female', '82.5')).toBe('82,5')
  })
})

describe('applyDraftChange', () => {
  it('al cambiar de sexo ajusta la clase y deja el resto', () => {
    const next = applyDraftChange(
      { sex: 'Female', weightClass: '44', division: 'Open', eventSlug: 'open-2026' },
      'sex',
      'Male',
    )
    expect(next.sex).toBe('Male')
    expect(next.weightClass).toBe('52')
    expect(next.division).toBe('Open')
    expect(next.eventSlug).toBe('open-2026')
  })
})

describe('applyMeet', () => {
  it('completa slug, título, id y fecha del torneo', () => {
    const next = applyMeet(
      { sex: 'Male', notes: 'video' },
      {
        id: 'evt-1',
        slug: 'open-2026',
        title: 'Open 2026',
        startsAt: '2026-03-06T21:00:00.000Z',
      },
      TODAY,
    )
    expect(next).toMatchObject({
      sex: 'Male',
      notes: 'video',
      eventId: 'evt-1',
      eventSlug: 'open-2026',
      eventTitle: 'Open 2026',
      achievedOn: '2026-03-06',
      source: 'manual',
    })
  })

  it('no completa una fecha futura y limpia el torneo si no hay selección', () => {
    const future = applyMeet({}, { slug: 'submission-2027', startsAt: '2027-03-06' }, TODAY)
    expect(future.achievedOn).toBe('')
    expect(future.eventSlug).toBe('submission-2027')

    const cleared = applyMeet(
      { eventId: 'evt-1', eventSlug: 'open-2026', eventTitle: 'Open', achievedOn: '2026-03-06' },
      null,
      TODAY,
    )
    expect(cleared).toMatchObject({
      eventId: null,
      eventSlug: '',
      eventTitle: '',
      achievedOn: '',
    })
  })
})

describe('clearProposalFields', () => {
  it('vacía marcas, atleta y nota, y conserva torneo y categoría', () => {
    const next = clearProposalFields({
      sex: 'Female',
      division: 'Junior',
      weightClass: '67,5',
      equipment: 'Raw',
      marks: { squat: '140', bench: '80', deadlift: '', total: '' },
      athleteName: 'Ana Pérez',
      athleteId: 'ath-1',
      eventSlug: 'open-2026',
      eventTitle: 'Open 2026',
      achievedOn: '2026-03-06',
      notes: 'video',
    })
    expect(next.marks).toEqual({ squat: '', bench: '', deadlift: '', total: '' })
    expect(next.athleteName).toBe('')
    expect(next.athleteId).toBeNull()
    expect(next.notes).toBe('')
    expect(next.sex).toBe('Female')
    expect(next.eventSlug).toBe('open-2026')
  })
})

describe('applyAthlete', () => {
  it('completa sexo y división con la fecha del torneo', () => {
    const next = applyAthlete(
      { sex: 'Male', division: 'Open', weightClass: '44', achievedOn: '2026-12-18' },
      { id: 'ath-1', fullName: ' Ana Pérez ', sex: 'Femenino', birthDate: '2008-01-01' },
    )
    expect(next).toMatchObject({
      athleteId: 'ath-1',
      athleteName: 'Ana Pérez',
      sex: 'Female',
      division: 'Junior',
      weightClass: '44',
    })
  })

  it('deja la categoría si el atleta no trae fecha de nacimiento', () => {
    const next = applyAthlete(
      { sex: 'Male', division: 'Masters', weightClass: '90', achievedOn: '' },
      { id: null, fullName: 'Histórico', sex: '', birthDate: '' },
    )
    expect(next.sex).toBe('Male')
    expect(next.division).toBe('Masters')
    expect(next.weightClass).toBe('90')
  })
})

describe('publishedRecordForClass', () => {
  const records = [
    {
      status: 'published',
      sex: 'Female',
      division: 'Open',
      weightClass: '67.5',
      equipment: 'Raw',
      lift: 'squat',
      markKg: 140,
      athleteName: 'Ana',
    },
    {
      status: 'pending',
      sex: 'Female',
      division: 'Open',
      weightClass: '67,5',
      equipment: 'Raw',
      lift: 'squat',
      markKg: 150,
      athleteName: 'Otra',
    },
  ]

  it('toma solo el publicado de la misma clase', () => {
    expect(
      publishedRecordForClass(records, {
        sex: 'Female',
        division: 'Open',
        weightClass: '67,5',
        equipment: 'Raw',
        lift: 'squat',
      })?.athleteName,
    ).toBe('Ana')
    expect(
      publishedRecordForClass(records, {
        sex: 'Female',
        division: 'Open',
        weightClass: '67,5',
        equipment: 'Raw',
        lift: 'bench',
      }),
    ).toBeNull()
  })
})

describe('markVersusPublished', () => {
  it('avisa si no llega al margen y deja proponer igual', () => {
    expect(markVersusPublished('', 200)).toBe('empty')
    expect(markVersusPublished(180, null)).toBe('open')
    expect(markVersusPublished(200.4, 200)).toBe('short')
    expect(markVersusPublished(200.5, 200)).toBe('beats')
  })
})

describe('countRecordsByStatus', () => {
  it('cuenta la cola sin mezclar reemplazados en un estado de revisión', () => {
    expect(
      countRecordsByStatus([
        { status: 'pending' },
        { status: 'pending' },
        { status: 'published' },
        { status: 'superseded' },
      ]),
    ).toEqual({ pending: 2, observed: 0, homologated: 0, published: 1, all: 4 })
  })
})

describe('proposalPayloads', () => {
  it('arma una propuesta por marca cargada y saltea las vacías', () => {
    const payloads = proposalPayloads({
      sex: 'Female',
      division: 'Open',
      weightClass: '67,5',
      equipment: 'Raw',
      marks: { squat: '145', bench: '', deadlift: '180.5', total: '0' },
      athleteName: 'Ana',
      athleteId: null,
      eventId: null,
      eventSlug: '',
      eventTitle: '',
      achievedOn: '',
      notes: '',
    })
    expect(payloads.map((item) => item.lift)).toEqual(['squat', 'deadlift'])
    expect(payloads[0].markKg).toBe(145)
    expect(payloads[1].markKg).toBe(180.5)
  })
})

describe('duplicateLifts', () => {
  it('avisa solo la propuesta abierta de la misma clase y atleta', () => {
    const records = [
      {
        status: 'pending',
        sex: 'Female',
        division: 'Open',
        weightClass: '67,5',
        equipment: 'Raw',
        lift: 'squat',
        athleteName: 'Ana Pérez',
        athleteId: 'ath-1',
      },
      {
        status: 'published',
        sex: 'Female',
        division: 'Open',
        weightClass: '67,5',
        equipment: 'Raw',
        lift: 'bench',
        athleteName: 'Ana Pérez',
        athleteId: 'ath-1',
      },
    ]
    const draft = {
      sex: 'Female',
      division: 'Open',
      weightClass: '67,5',
      equipment: 'Raw',
      athleteName: 'ana pérez',
      athleteId: 'ath-1',
      marks: { squat: '150', bench: '90', deadlift: '', total: '' },
    }
    expect(duplicateLifts(records, draft)).toEqual(['squat'])
  })
})

describe('queueVerdict', () => {
  it('compara la fila pendiente con el vigente de esa clase', () => {
    const records = [
      {
        status: 'published',
        sex: 'Female',
        division: 'Open',
        weightClass: '67,5',
        equipment: 'Raw',
        lift: 'squat',
        markKg: 140,
        athleteName: 'Ana',
      },
    ]
    const pending = {
      status: 'pending',
      sex: 'Female',
      division: 'Open',
      weightClass: '67,5',
      equipment: 'Raw',
      lift: 'squat',
      markKg: 141,
    }
    expect(queueVerdict(records, pending).verdict).toBe('beats')
    expect(queueVerdict(records, { ...pending, markKg: 140.2 }).verdict).toBe('short')
  })
})

describe('proposalPayload', () => {
  it('manda el slug como título si no hay nombre de torneo y omite ids vacíos', () => {
    expect(
      proposalPayload({
        sex: 'Male',
        division: 'Open',
        weightClass: '90',
        equipment: 'Raw',
        lift: 'total',
        markKg: '700',
        athleteName: '  Bruno Díaz ',
        athleteId: '',
        eventId: '',
        eventSlug: ' open-2026 ',
        eventTitle: '',
        achievedOn: '2026-03-06',
        notes: '  ',
      }),
    ).toMatchObject({
      athleteName: 'Bruno Díaz',
      athleteId: null,
      eventId: null,
      eventSlug: 'open-2026',
      eventTitle: 'open-2026',
      source: 'manual',
      notes: null,
      markKg: 700,
    })
  })
})
