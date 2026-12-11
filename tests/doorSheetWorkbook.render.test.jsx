import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import DoorSheetWorkbook from '../src/components/admin/DoorSheetWorkbook.jsx'
import { DOOR_SHEET_MARKER } from '../src/lib/doorSheetMarks.js'

afterEach(cleanup)

const HEADER = ['Nombre', 'Código de entrada (Ref.)', 'Ya ingresó (sistema)', 'Ingresó (X)', 'Hora', 'Iniciales', 'Nota']

function workbook(event = 'pitbull') {
  return [
    {
      sheet: 'Planilla de puerta',
      data: [
        HEADER,
        // 00:01 de hoy: nunca queda "en el futuro", corra el test a la hora que corra.
        ['Ana Ruiz', 'TCK-00012', null, 'X', '00:01', 'JP', null],
        ['Bruno Sosa', 'TCK-00013', null, 'X', null, null, null],
        ['Carla Díaz', 'INS-1A2B3C4D', null, null, null, null, null],
        ['Dante Paz', 'T!', null, 'X', '00:02', null, null],
      ],
    },
    {
      sheet: 'Datos',
      data: [
        [DOOR_SHEET_MARKER, 'v1'],
        ['event', event],
        ['reference', 'PADRON-PITBULL-202612121400'],
      ],
    },
  ]
}

function renderWorkbook(props) {
  return render(
    <I18nProvider>
      <DoorSheetWorkbook eventSlug="pitbull" onDownload={vi.fn()} {...props} />
    </I18nProvider>,
  )
}

async function pickFile() {
  const input = screen.getByLabelText('Elegir el Excel marcado')
  fireEvent.change(input, { target: { files: [new File(['x'], 'planilla.xlsx')] } })
  await screen.findByText('marcadas para cargar')
}

describe('DoorSheetWorkbook', () => {
  it('muestra la vista previa, carga solo lo que se entiende y el resultado por fila', async () => {
    const onSubmit = vi.fn(async ({ entries }) => ({
      listStatus: 'unregistered',
      results: entries.map((entry) => ({ ref: entry.ref, outcome: 'checked_in' })),
    }))
    renderWorkbook({ onReadFile: async () => ({ ok: true, sheets: workbook() }), onSubmit })
    await pickFile()

    expect(screen.getByText('PADRON-PITBULL-202612121400')).toBeTruthy()
    expect(screen.getByText('Fila 5')).toBeTruthy()
    expect(screen.getByText(/^Dante Paz · /)).toBeTruthy()
    // La X sin hora entra con el día de las marcas y se avisa.
    expect(screen.getByText(/1 filas tienen la X sin hora/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /^Cargar 2 ingresos del/ }))
    expect(await screen.findByText('2 de 2 filas registradas como ingreso.')).toBeTruthy()
    expect(screen.getByText('Ana Ruiz')).toBeTruthy()
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      eventSlug: 'pitbull',
      listReference: 'PADRON-PITBULL-202612121400',
      entries: [
        { ref: 'TCK-00012', operator: 'JP' },
        { ref: 'TCK-00013', markedDay: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) },
      ],
    })
    expect(onSubmit.mock.calls[0][0].entries[1]).not.toHaveProperty('markedAt')
  })

  it('no carga una planilla de otro evento', async () => {
    const onSubmit = vi.fn()
    renderWorkbook({ onReadFile: async () => ({ ok: true, sheets: workbook('otro-evento') }), onSubmit })
    await pickFile()
    expect(screen.getByText(/Esta planilla es de otro evento \(otro-evento\)/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Cargar 2 ingresos/ }).disabled).toBe(true)
  })

  it('si el día de las marcas no es hoy, lo avisa antes de cargar', async () => {
    renderWorkbook({ onReadFile: async () => ({ ok: true, sheets: workbook() }), onSubmit: vi.fn() })
    await pickFile()
    fireEvent.change(screen.getByLabelText('Día de las marcas'), { target: { value: '2020-01-04' } })
    await waitFor(() => expect(screen.getByText(/no de hoy: no se registran como ingreso/)).toBeTruthy())
  })

  it('un archivo que no se puede leer no rompe nada', async () => {
    renderWorkbook({ onReadFile: async () => ({ ok: false, error: 'UNREADABLE' }), onSubmit: vi.fn() })
    fireEvent.change(screen.getByLabelText('Elegir el Excel marcado'), {
      target: { files: [new File(['x'], 'roto.xlsx')] },
    })
    expect(await screen.findByText(/No se pudo leer el archivo/)).toBeTruthy()
  })
})
