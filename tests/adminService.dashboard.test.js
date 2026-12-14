import { describe, expect, it } from 'vitest'
import {
  buildDashboardOverview,
  buildPendingActions,
  getAdminNavBadges,
  previewQueueByType,
} from '../src/services/adminService.js'

describe('buildPendingActions — afiliación pendiente', () => {
  it('incluye memberships pendiente_pago si no hay cobro de afiliación en cola', () => {
    const actions = buildPendingActions({
      payments: [],
      athletes: [{ id: 'a1', fullName: 'Ana Test' }],
      memberships: [
        { id: 'm1', athleteId: 'a1', status: 'pendiente_pago', memberCode: 'PLU-1' },
      ],
      registrations: [],
    })

    expect(actions.find((item) => item.id === 'action-mem-pending-m1')).toMatchObject({
      type: 'membership',
      priority: 'high',
      summary: 'Afiliación pendiente de acreditación',
      section: 'memberships',
    })
  })

  it('no duplica la afiliación si ya hay un pago de membership en cola', () => {
    const actions = buildPendingActions({
      payments: [
        {
          id: 'p1',
          athleteId: 'a1',
          status: 'validacion_manual',
          conceptType: 'membership',
          concept: 'Afiliación PLU anual',
          amount: 75000,
          method: 'manual_link',
        },
      ],
      athletes: [{ id: 'a1', fullName: 'Ana Test' }],
      memberships: [{ id: 'm1', athleteId: 'a1', status: 'pendiente_pago' }],
      registrations: [],
    })

    expect(actions.some((item) => item.id === 'action-mem-pending-m1')).toBe(false)
    expect(actions.some((item) => item.id === 'action-pay-p1')).toBe(true)
  })
})

describe('previewQueueByType', () => {
  it('mezcla tipos para que las inscripciones no tapen los pagos', () => {
    const items = [
      { id: 'p1', type: 'payment' },
      { id: 'p2', type: 'payment' },
      { id: 'p3', type: 'payment' },
      { id: 'r1', type: 'registration' },
      { id: 'r2', type: 'registration' },
      { id: 'r3', type: 'registration' },
      { id: 'r4', type: 'registration' },
    ]

    const preview = previewQueueByType(items, 4)
    expect(preview.map((item) => item.id)).toEqual(['p1', 'r1', 'p2', 'r2'])
  })
})

describe('buildDashboardOverview — estados de inscripción', () => {
  it('cuenta acreditada como confirmada y no la muestra aparte', () => {
    const overview = buildDashboardOverview({
      athletes: [],
      memberships: [],
      payments: [],
      events: [],
      registrations: [
        { id: 'r1', status: 'confirmada' },
        { id: 'r2', status: 'acreditada' },
        { id: 'r3', status: 'pendiente_pago' },
        { id: 'r4', status: 'observada' },
      ],
    })

    const statuses = overview.breakdowns.registrations.items.map((item) => item.status)
    expect(statuses).toEqual(['confirmada', 'pendiente_pago', 'observada'])
    expect(
      overview.breakdowns.registrations.items.find((item) => item.status === 'confirmada')?.value,
    ).toBe(2)
  })

  it('expone los inscriptos recientes con atleta, evento y fecha', () => {
    const overview = buildDashboardOverview({
      athletes: [
        { id: 'a1', fullName: 'Ana Test' },
        { id: 'a2', fullName: 'Bruno Test' },
      ],
      memberships: [],
      payments: [],
      events: [],
      registrations: [
        {
          id: 'r1',
          athleteId: 'a1',
          event: 'Pitbull Classic',
          category: 'Raw',
          division: 'Open',
          status: 'confirmada',
          createdAt: '2026-08-10T10:00:00Z',
        },
        {
          id: 'r2',
          athleteId: 'a2',
          event: 'Test',
          category: 'Raw With Wraps',
          division: 'Junior',
          status: 'pendiente_pago',
          createdAt: '2026-08-11T10:00:00Z',
        },
      ],
    })

    expect(overview.recentRegistrations.items[0]).toMatchObject({
      id: 'r2',
      fullName: 'Bruno Test',
      event: 'Test',
      createdAt: '2026-08-11T10:00:00Z',
    })
  })
})

describe('buildPendingActions — gate sin afiliación', () => {
  it('incluye confirmadas de meets que exigen afiliación sin membership vigente', () => {
    const actions = buildPendingActions({
      payments: [],
      athletes: [{ id: 'a1', fullName: 'Ana Test' }],
      memberships: [{ id: 'm1', athleteId: 'a1', status: 'pendiente_pago' }],
      registrations: [
        {
          id: 'r1',
          athleteId: 'a1',
          status: 'confirmada',
          event: 'Pitbull Classic',
          eventSlug: 'pitbull-classic-2026',
          category: 'Raw',
        },
      ],
      events: [
        { slug: 'pitbull-classic-2026', title: 'Pitbull Classic', requiresMembership: true },
      ],
    })

    expect(actions.some((item) => item.id === 'action-gate-r1')).toBe(true)
    expect(actions.find((item) => item.id === 'action-gate-r1')?.summary).toBe(
      'Confirmada sin afiliación vigente',
    )
  })
})

describe('buildPendingActions — cancelaciones sin avisar', () => {
  const now = new Date('2026-09-15T12:00:00Z')

  it('incluye canceladas recientes con motivo guardado', () => {
    const actions = buildPendingActions({
      payments: [],
      athletes: [{ id: 'a1', fullName: 'Ana Test' }],
      memberships: [],
      registrations: [
        {
          id: 'r1',
          athleteId: 'a1',
          status: 'cancelada',
          event: 'Pitbull Classic',
          category: 'Raw',
          manualOverride: { at: '2026-09-10T12:00:00Z', reason: 'Falta de pago' },
        },
      ],
      now,
    })

    expect(actions.find((item) => item.id === 'action-cancel-notify-r1')).toMatchObject({
      type: 'cancelled_registration',
      section: 'registrations',
      registrationId: 'r1',
    })
  })

  it('deja afuera canceladas fuera de la ventana o sin fecha de cancelación', () => {
    const actions = buildPendingActions({
      payments: [],
      athletes: [{ id: 'a1', fullName: 'Ana Test' }],
      memberships: [],
      registrations: [
        {
          id: 'old',
          athleteId: 'a1',
          status: 'cancelada',
          event: 'Pitbull Classic',
          manualOverride: { at: '2026-01-01T12:00:00Z', reason: 'Vieja' },
        },
        {
          id: 'sin-fecha',
          athleteId: 'a1',
          status: 'cancelada',
          event: 'Pitbull Classic',
          manualOverride: null,
        },
        {
          id: 'no-cancelada',
          athleteId: 'a1',
          status: 'confirmada',
          event: 'Pitbull Classic',
          manualOverride: { at: '2026-09-10T12:00:00Z', reason: 'Otra cosa' },
        },
      ],
      now,
    })

    expect(actions.some((item) => item.type === 'cancelled_registration')).toBe(false)
  })
})

describe('buildPendingActions — hasProof', () => {
  it('marca hasProof en pagos de atleta y órdenes de entrada', () => {
    const actions = buildPendingActions({
      payments: [
        {
          id: 'p1',
          athleteId: 'a1',
          method: 'manual_link',
          status: 'validacion_manual',
          concept: 'Afiliación anual',
          amount: 75000,
          paymentProofPath: 'proofs/p1.jpg',
        },
        {
          id: 'p2',
          athleteId: 'a1',
          method: 'manual_link',
          manualPaymentChannel: 'cash_pitbull',
          status: 'pendiente_pago',
          concept: 'Inscripción',
          amount: 10000,
        },
      ],
      athletes: [{ id: 'a1', fullName: 'Ana Test' }],
      memberships: [],
      registrations: [],
      pendingTicketOrders: [
        {
          orderId: 't1',
          amount: 5000,
          paymentProofPath: 'tickets/t1.pdf',
          eventTitle: 'Spring Classic',
          attendees: [{ name: 'Juan' }],
        },
        {
          orderId: 't2',
          amount: 5000,
          eventTitle: 'Spring Classic',
          attendees: [{ name: 'Luis' }],
        },
      ],
    })

    expect(actions.find((item) => item.id === 'action-pay-p1')?.hasProof).toBe(true)
    expect(actions.find((item) => item.id === 'action-pay-p1')?.paymentProofPath).toBe(
      'proofs/p1.jpg',
    )
    expect(actions.find((item) => item.id === 'action-pay-p1')?.method).toBe('manual_link')
    expect(actions.find((item) => item.id === 'action-pay-p2')?.hasProof).toBe(false)
    expect(actions.find((item) => item.id === 'action-pay-p2')?.cashAtPitbull).toBe(true)
    expect(actions.find((item) => item.id === 'action-pay-p2')?.paymentProofPath).toBeNull()
    expect(actions.find((item) => item.id === 'action-tord-t1')?.hasProof).toBe(true)
    expect(actions.find((item) => item.id === 'action-tord-t1')?.paymentProofPath).toBe(
      'tickets/t1.pdf',
    )
    expect(actions.find((item) => item.id === 'action-tord-t2')?.hasProof).toBe(false)
    expect(actions.find((item) => item.id === 'action-tord-t2')?.paymentProofPath).toBeNull()
  })
})

describe('getAdminNavBadges — incluye gate pending', () => {
  it('suma confirmadas sin afiliación al badge de inscripciones', () => {
    const badges = getAdminNavBadges({
      payments: [],
      memberships: [],
      registrations: [
        {
          id: 'r1',
          athleteId: 'a1',
          status: 'confirmada',
          eventSlug: 'pitbull-classic-2026',
          event: 'Pitbull Classic',
        },
        { id: 'r2', athleteId: 'a2', status: 'pendiente_pago' },
      ],
      events: [
        { slug: 'pitbull-classic-2026', title: 'Pitbull Classic', requiresMembership: true },
      ],
    })

    expect(badges.registrations).toBe(2)
  })
})

describe('getAdminNavBadges — cobros de entradas', () => {
  it('suma al badge de cobros sólo las órdenes que ya mandaron comprobante', () => {
    const badges = getAdminNavBadges({
      payments: [{ id: 'p1', status: 'pendiente_pago' }],
      registrations: [],
      pendingTicketOrders: [
        { orderId: 't1', paymentProofPath: 'tickets/t1.png' },
        { orderId: 't2' },
        { orderId: 't3', paymentProofPath: 'tickets/t3.png' },
      ],
    })

    // 1 pago de atleta + 2 órdenes con comprobante; la que espera el pago no cuenta.
    expect(badges.payments).toBe(3)
    // Cobros → Entradas lleva su propio número: sólo las fotos de transferencia.
    expect(badges['payments:tickets']).toBe(2)
  })

  it('sin comprobantes por validar, el badge sólo lleva los pagos de atletas', () => {
    const badges = getAdminNavBadges({
      payments: [],
      registrations: [],
      pendingTicketOrders: [{ orderId: 't1' }],
    })

    expect(badges.payments).toBe(0)
    expect(badges['payments:tickets']).toBe(0)
  })
})

describe('buildDashboardOverview — desglose de eventos', () => {
  it('cuenta eventos por estado con el mismo tono que status.js', () => {
    const overview = buildDashboardOverview({
      athletes: [],
      memberships: [],
      payments: [],
      registrations: [],
      events: [
        { id: 'e1', status: 'inscripcion_abierta' },
        { id: 'e2', status: 'inscripcion_abierta' },
        { id: 'e3', status: 'cupos_limitados' },
        { id: 'e4', status: 'finalizado' },
      ],
    })

    expect(overview.breakdowns.events.total).toBe(4)
    expect(overview.breakdowns.events.items).toEqual(
      expect.arrayContaining([
        { status: 'inscripcion_abierta', value: 2, tone: 'success' },
        { status: 'cupos_limitados', value: 1, tone: 'warning' },
        { status: 'finalizado', value: 1, tone: 'default' },
        { status: 'proximamente', value: 0, tone: 'default' },
        { status: 'cerrado', value: 0, tone: 'alert' },
      ]),
    )
  })
})

describe('buildDashboardOverview — agregados del servidor', () => {
  // El snapshot operativo viene acotado por ventana: los totales del
  // dashboard salen del conteo de la base cuando existe y del array cuando
  // no (demo, backend viejo). Estos tests fijan las dos cosas: que el
  // servidor gana, y que sin servidor el número no cambia.
  const truncatedArrays = {
    athletes: [
      { id: 'a1', fullName: 'Ana Test', createdAt: '2026-08-20T10:00:00Z' },
      { id: 'a2', fullName: 'Bruno Test', createdAt: '2026-08-21T10:00:00Z' },
    ],
    memberships: [
      { id: 'm1', athleteId: 'a1', status: 'activa', startDate: '2026-01-01' },
    ],
    registrations: [
      { id: 'r1', athleteId: 'a1', status: 'confirmada', createdAt: '2026-08-10T10:00:00Z' },
    ],
    payments: [
      { id: 'p1', athleteId: 'a1', status: 'validacion_manual', amount: 75000 },
    ],
    events: [],
  }

  it('prefiere los conteos de la base sobre el array acotado', () => {
    const overview = buildDashboardOverview({
      ...truncatedArrays,
      serverSummary: {
        athletes: 532,
        memberships: {
          total: 510,
          active: 480,
          expiringSoon: 12,
          expired: 20,
          cancelled: 10,
        },
        registrations: {
          total: 210,
          confirmed: 150,
          pendingPayment: 40,
          observed: 5,
        },
        payments: {
          pending: 45,
          validacion_manual: 8,
          financed: 3,
          rechazado: 6,
          aprobado: 190,
          all: 241,
          openAmount: 412000,
          openAmountTruncated: false,
          approvedAmount: 9_850_000,
          approvedAmountTruncated: false,
        },
      },
    })

    expect(overview.primary.find((item) => item.labelKey === 'athletes').value).toBe(532)
    expect(overview.primary.find((item) => item.labelKey === 'registrations').value).toBe(210)
    expect(overview.primary.find((item) => item.labelKey === 'pendingPayments').value).toBe(45)
    expect(overview.finance.pendingAmount).toBe(412000)
    // Cobrado también prefiere la base: el array truncado no trae aprobados.
    expect(overview.finance.collectedAmount).toBe(9_850_000)
    expect(overview.finance.totalAmount).toBe(10_262_000)
    // "Pendiente" del desglose = abiertas sin declaración: 45 - 8.
    expect(
      overview.breakdowns.payments.items.find((item) => item.status === 'pendiente').value,
    ).toBe(37)
    expect(
      overview.breakdowns.payments.items.find((item) => item.status === 'validacion_manual')
        .value,
    ).toBe(8)
    // Afiliadas activas = activa estable + por vencer, del conteo de la base.
    expect(overview.breakdowns.memberships.items.find((item) => item.status === 'activa').value).toBe(468)
    expect(overview.breakdowns.memberships.items.find((item) => item.status === 'expiringSoon').value).toBe(12)
    expect(overview.operationalFlows.payments.manualValidation).toBe(8)
    expect(overview.operationalFlows.registrations.observed).toBe(5)
  })

  it('sin summary deriva del array como siempre — mismo número en ventana chica', () => {
    const overview = buildDashboardOverview({ ...truncatedArrays })

    expect(overview.primary.find((item) => item.labelKey === 'athletes').value).toBe(2)
    expect(overview.primary.find((item) => item.labelKey === 'pendingPayments').value).toBe(1)
    expect(overview.finance.pendingAmount).toBe(75000)
    expect(overview.finance.collectedAmount).toBe(0)
    expect(
      overview.breakdowns.registrations.items.find((item) => item.status === 'confirmada').value,
    ).toBe(1)
  })

  it('sin approvedAmount en el summary sigue sumando aprobados del array', () => {
    const overview = buildDashboardOverview({
      ...truncatedArrays,
      payments: [
        { id: 'p1', athleteId: 'a1', status: 'aprobado', amount: 120000 },
        { id: 'p2', athleteId: 'a2', status: 'aprobado', amount: 80000 },
        { id: 'p3', athleteId: 'a1', status: 'validacion_manual', amount: 50000 },
      ],
      serverSummary: {
        payments: {
          pending: 1,
          validacion_manual: 1,
          aprobado: 40,
          all: 41,
          openAmount: 50000,
          openAmountTruncated: false,
        },
      },
    })

    expect(overview.finance.pendingAmount).toBe(50000)
    expect(overview.finance.collectedAmount).toBe(200000)
  })
})
