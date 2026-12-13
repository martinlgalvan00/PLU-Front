import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import LoginPage from './LoginPage.jsx'

/**
 * «Entrar con un código por mail» (13/12, sólo atletas). El pedido del código
 * se responde acá con un fetch falso: no sale ningún mail. Datos inventados.
 */
function mockLoginCodeApi() {
  const original = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = String(typeof input === 'string' ? input : (input?.url ?? ''))
    if (url.endsWith('/api/athletes/login-code')) {
      return new Response(
        JSON.stringify({
          ok: true,
          message: 'Si existe una cuenta con ese correo, te enviamos un código para entrar.',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }
    return original(input, init)
  }
  return () => {
    globalThis.fetch = original
  }
}

const rejectedCode = Object.assign(
  new Error('El código no es válido o ya venció. Revisalo o pedí uno nuevo.'),
  { status: 400, body: { code: 'LOGIN_CODE_REJECTED' } },
)

export default {
  title: 'Pages/LoginPage',
  component: LoginPage,
  parameters: { layout: 'fullscreen' },
  args: { onLogin: fn(async () => ({ role: 'athlete_plu' })), onNavigate: fn() },
  beforeEach: () => mockLoginCodeApi(),
}

async function openCodeStep(canvas) {
  await userEvent.type(canvas.getByPlaceholderText('tu@email.com'), 'lucia.prueba@plu.test')
  await userEvent.click(canvas.getByRole('button', { name: 'Entrar con un código por mail' }))
  await canvas.findByRole('heading', { name: 'Entrar con un código' })
  await userEvent.click(await canvas.findByRole('button', { name: /Enviarme el código/i }))
  return canvas.findByLabelText('Código de 6 dígitos')
}

/** La salida sin contraseña está a la vista antes de equivocarse. */
export const Ingreso = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // El panel entra con un fundido: visible una vez que termina.
    await waitFor(() =>
      expect(canvas.getByRole('button', { name: 'Entrar con un código por mail' })).toBeVisible(),
    )
  },
}

/** Pide el código y entra con él (pegado con espacio, como llega a veces). */
export const EntrarConCodigo = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const input = await openCodeStep(canvas)
    await expect(input).toHaveAttribute('autocomplete', 'one-time-code')
    await expect(input).toHaveAttribute('inputmode', 'numeric')
    await expect(input).toHaveFocus()
    await userEvent.type(input, '204 718')
    await expect(input).toHaveValue('204718')
    await userEvent.click(canvas.getByRole('button', { name: /^Entrar$/ }))
    await waitFor(() =>
      expect(args.onLogin).toHaveBeenCalledWith({
        email: 'lucia.prueba@plu.test',
        code: '204718',
        remember: expect.any(Boolean),
      }),
    )
  },
}

/** Vencido, usado o mal tipeado: un solo mensaje y la salida para pedir otro. */
export const CodigoRechazado = {
  args: {
    onLogin: fn(async () => {
      throw rejectedCode
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const input = await openCodeStep(canvas)
    await userEvent.type(input, '111111')
    await userEvent.click(canvas.getByRole('button', { name: /^Entrar$/ }))
    const alert = await canvas.findByRole('alert')
    await expect(alert).toHaveTextContent(/no es válido o ya venció/)
    await expect(input).toHaveValue('')
    await expect(canvas.getByRole('button', { name: 'Pedir otro código' })).toBeEnabled()
  },
}
