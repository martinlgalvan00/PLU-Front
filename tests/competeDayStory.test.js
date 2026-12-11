import { describe, expect, it, vi } from 'vitest'

import {
  storyCompeteCountdown,
  storyCompeteSlot,
  storyScheduleSlot,
} from '../src/services/competeDayStory.js'
import es from '../src/i18n/locales/es.js'
import en from '../src/i18n/locales/en.js'
import { translate } from '../src/i18n/translate.js'

vi.mock('../src/services/analyticsService.js', () => ({ trackEvent: vi.fn() }))

const { trackEvent } = await import('../src/services/analyticsService.js')
const { STORY_STEPS, trackStoryStep } = await import('../src/services/storyShareTracking.js')

const schedule = {
  dayId: 'day-2',
  dayLabel: 'Día 2',
  dayDate: '2026-12-13',
  sessionId: 'session-b',
  sessionName: 'Tanda B',
  platform: 'Plataforma 1',
  weighInAt: '2026-12-13T08:30:00-03:00',
  startsAt: '2026-12-13T10:30:00-03:00',
}

/** Un instante en hora de Buenos Aires (UTC−3). */
const at = (local) => new Date(`${local}-03:00`).getTime()

describe('storyCompeteSlot', () => {
  it('el día de la tanda da "hoy" con tanda, plataforma y horarios en 24 h', () => {
    expect(storyCompeteSlot(schedule, { now: at('2026-12-13T07:00:00') })).toEqual({
      when: 'today',
      dayLabel: 'Día 2',
      session: 'Tanda B',
      platform: 'Plataforma 1',
      time: '10:30',
      weighIn: '08:30',
    })
  })

  it('la víspera da "mañana"', () => {
    expect(storyCompeteSlot(schedule, { now: at('2026-12-12T22:00:00') })?.when).toBe('tomorrow')
  })

  it('cuenta la fecha de Buenos Aires aunque en UTC ya sea el día siguiente', () => {
    // 23:30 del 12 en Buenos Aires = 02:30 del 13 en UTC: sigue siendo la víspera.
    expect(storyCompeteSlot(schedule, { now: at('2026-12-12T23:30:00') })?.when).toBe('tomorrow')
  })

  it('fuera de la víspera y del día no corresponde', () => {
    expect(storyCompeteSlot(schedule, { now: at('2026-12-11T12:00:00') })).toBeNull()
    expect(storyCompeteSlot(schedule, { now: at('2026-12-14T09:00:00') })).toBeNull()
  })

  it('con día pero sin tanda asignada sólo dice el día', () => {
    const slot = storyCompeteSlot(
      { ...schedule, sessionId: null, sessionName: null, platform: null, startsAt: null, weighInAt: null },
      { now: at('2026-12-13T07:00:00') },
    )
    expect(slot).toEqual({ when: 'today', dayLabel: 'Día 2', session: '', platform: '', time: '', weighIn: '' })
  })

  it('sin cronograma o con fecha inválida no corresponde', () => {
    expect(storyCompeteSlot(null)).toBeNull()
    expect(storyCompeteSlot({ ...schedule, dayId: null })).toBeNull()
    expect(storyCompeteSlot({ ...schedule, dayDate: 'pronto' })).toBeNull()
  })
})

describe('trackStoryStep', () => {
  it('manda sólo opciones acotadas de la pieza, nunca datos personales', () => {
    trackStoryStep(STORY_STEPS.SHARED, {
      kind: 'event',
      format: 'video',
      style: 'atlantico',
      duration: 15,
      withPhoto: true,
      athleteName: 'Agustín',
      photoDataUrl: 'data:image/png;base64,AAAA',
    })
    expect(trackEvent).toHaveBeenLastCalledWith('story_shared', {
      type: 'custom',
      value: undefined,
      metadata: { kind: 'event', format: 'video', style: 'atlantico', duration: 15, withPhoto: true },
    })
  })

  it('el video listo lleva lo que tardó y la falla va como error', () => {
    trackStoryStep(STORY_STEPS.VIDEO_READY, { kind: 'event', seconds: 23.456 })
    expect(trackEvent).toHaveBeenLastCalledWith('story_video_ready', expect.objectContaining({ value: 23.5 }))
    trackStoryStep(STORY_STEPS.VIDEO_FAILED, { kind: 'event' })
    expect(trackEvent).toHaveBeenLastCalledWith('story_video_failed', expect.objectContaining({ type: 'error' }))
  })

  it('ignora pasos desconocidos y formatos fuera de lista', () => {
    trackEvent.mockClear()
    trackStoryStep('cualquier_cosa', { kind: 'event' })
    expect(trackEvent).not.toHaveBeenCalled()
    trackStoryStep(STORY_STEPS.OPENED, { format: 'gif' })
    expect(trackEvent).toHaveBeenLastCalledWith('story_opened', expect.objectContaining({ metadata: {} }))
  })
})

describe('storyScheduleSlot', () => {
  it('con tanda asignada da su día, hora, tanda y plataforma', () => {
    expect(storyScheduleSlot(schedule)).toEqual({
      day: 'dom 13 dic',
      date: '2026-12-13',
      time: '10:30',
      session: 'Tanda B',
      platform: 'Plataforma 1',
    })
  })

  it('con día pero sin tanda da solo el día', () => {
    expect(storyScheduleSlot({ dayId: 'day-1', dayDate: '2026-12-12' })).toEqual({
      day: 'sáb 12 dic',
      date: '2026-12-12',
      time: '',
      session: '',
      platform: '',
    })
  })

  it('sin día asignado no hay turno', () => {
    expect(storyScheduleSlot(null)).toBeNull()
    expect(storyScheduleSlot({ dayDate: '2026-12-12' })).toBeNull()
  })
})

describe('storyCompeteCountdown', () => {
  const t = (key, vars) => translate(es, key, vars)
  const saturday = { ...schedule, dayId: 'day-1', dayDate: '2026-12-12' }
  const count = (day, now, locale = 'es') =>
    storyCompeteCountdown(day, { t: locale === 'en' ? (k, v) => translate(en, k, v) : t, now, locale })

  it('el viernes, el del domingo compite "el domingo" y no "mañana"', () => {
    expect(count(schedule, at('2026-12-11T15:00:00'))).toEqual({ text: 'Compito el domingo', value: '' })
    expect(count(saturday, at('2026-12-11T15:00:00'))).toEqual({ text: 'Mañana compito', value: '' })
  })

  it('el sábado: el del domingo compite mañana y el del sábado hoy', () => {
    expect(count(schedule, at('2026-12-12T09:00:00'))?.text).toBe('Mañana compito')
    expect(count(saturday, at('2026-12-12T09:00:00'))?.text).toBe('Hoy compito')
  })

  it('cuenta por día de Buenos Aires, no por 24 h', () => {
    // Viernes 23:30 → el sábado es mañana aunque falten minutos.
    expect(count(saturday, at('2026-12-11T23:30:00'))?.text).toBe('Mañana compito')
    expect(count(schedule, at('2026-12-11T00:05:00'))?.text).toBe('Compito el domingo')
  })

  it('a una semana o más, los días que faltan hasta SU día', () => {
    expect(count(schedule, at('2026-12-04T12:00:00'))).toEqual({ text: 'Faltan 9 días', value: '9' })
    expect(count(schedule, at('2026-12-06T12:00:00'))).toEqual({ text: 'Faltan 7 días', value: '7' })
  })

  it('después de su día no hay cuenta (aunque el torneo siga)', () => {
    expect(count(saturday, at('2026-12-13T10:00:00'))).toBeNull()
  })

  it('sin día asignado: undefined, para usar la cuenta del torneo', () => {
    expect(count(null, at('2026-12-11T15:00:00'))).toBeUndefined()
    expect(count({ ...schedule, dayId: null }, at('2026-12-11T15:00:00'))).toBeUndefined()
    expect(count({ ...schedule, dayDate: 'pronto' }, at('2026-12-11T15:00:00'))).toBeUndefined()
  })

  it('en inglés nombra el día', () => {
    expect(count(schedule, at('2026-12-11T15:00:00'), 'en')?.text).toBe('Competing on Sunday')
  })
})
