import { expect, fn, userEvent, within } from 'storybook/test'
import photoA from '../assets/DSC00346-display-640.webp'
import photoB from '../assets/DSC00286-display-480.webp'
import photoC from '../assets/DSC00392-display-480.webp'
import EventBuilderLandingPage from './EventBuilderLandingPage.jsx'
import { LANDING_BLOCK_COMPONENTS } from '../components/events/landing-blocks/index.js'
import { useI18n } from '../i18n/I18nProvider.jsx'
import { landingPaletteStyle } from '../lib/eventLandingPalette.js'
import EventUnderConstructionPage from './EventUnderConstructionPage.jsx'
import { normalizeEventLanding } from '../lib/eventLanding.js'

/**
 * Landing Constructor: la misma página con el tema por defecto y con paleta
 * propia (oscura y clara), y la pantalla "Plataforma en construcción" que ve el
 * público cuando el interruptor está apagado.
 */

const EVENT = {
  slug: 'barbell-submission-2027',
  title: 'Barbell Submission',
  description: 'El encuentro de fuerza donde el estándar técnico es la regla.',
  startsAt: '2027-03-06T10:00:00-03:00',
  endsAt: '2027-03-06T20:00:00-03:00',
  venue: 'Virtus Fitness',
  location: 'Berazategui, Buenos Aires',
  status: 'proximamente',
  published: true,
}

const BLOCKS = [
  { id: 'hero', type: 'hero' },
  { id: 'facts', type: 'facts' },
  {
    id: 'text-1',
    type: 'text',
    props: {
      eyebrow: 'Formato',
      title: 'Cómo se compite',
      body: 'Tres intentos por movimiento, jueces internacionales y un estándar único para todas las divisiones.',
    },
  },
  { id: 'experience', type: 'experience' },
  { id: 'faq', type: 'faq' },
  {
    id: 'cta-1',
    type: 'cta',
    props: {
      title: 'Reglamento oficial',
      body: 'Leelo antes de inscribirte.',
      label: 'Leer reglamento',
      href: 'https://plu.com.ar/reglamento',
    },
  },
]

const SLOTS = {
  heroLead: 'Una jornada de powerlifting con el estándar PLU ARG.',
  experienceTitle: 'Jueces y equipo técnico',
  experienceBody: 'Jueces internacionales, speaker y transmisión en vivo durante toda la jornada.',
  faq1Question: '¿Hace falta estar afiliado?',
  faq1Answer: 'Sí, la afiliación vigente es requisito para competir.',
}

function eventWith(layoutPalette, extra = {}) {
  return {
    ...EVENT,
    landing: normalizeEventLanding({
      templateId: 'builder',
      publicVisible: true,
      themeId: 'plu-default',
      slots: SLOTS,
      layout: { blocks: BLOCKS, palette: layoutPalette },
      ...extra,
    }),
  }
}

export default {
  title: 'Pages/Eventos/Landing Constructor',
  parameters: { layout: 'fullscreen' },
}

function Page({ event }) {
  return (
    <EventBuilderLandingPage
      eventSlug={event.slug}
      events={[event]}
      onNavigate={fn()}
      onSelectEvent={fn()}
    />
  )
}

export const TemaPorDefecto = { render: () => <Page event={eventWith({})} /> }

export const PaletaOscuraPropia = {
  render: () => (
    <Page event={eventWith({ accent: '#ff8a1f', action: '#ff8a1f', background: '#14110d' })} />
  ),
}

export const PaletaClaraPropia = {
  render: () => (
    <Page event={eventWith({ accent: '#0b5cad', action: '#0b2a6f', background: '#f4f1ea' })} />
  ),
}

export const EnConstruccion = {
  render: () => (
    <EventUnderConstructionPage
      event={eventWith(
        { accent: '#ff8a1f', action: '#ff8a1f', background: '#14110d' },
        {
          publicVisible: false,
        },
      )}
      onNavigate={fn()}
    />
  ),
}

export const EnConstruccionTemaPorDefecto = {
  render: () => (
    <EventUnderConstructionPage event={eventWith({}, { publicVisible: false })} onNavigate={fn()} />
  ),
}

const withMotion = (motion, extra = {}) =>
  eventWith({}, { layout: { blocks: BLOCKS, palette: {}, motion }, ...extra })

export const AnimacionMarcada = { render: () => <Page event={withMotion('bold')} /> }

export const SinAnimaciones = { render: () => <Page event={withMotion('none')} /> }

export const EnConstruccionAnimacionMarcada = {
  render: () => (
    <EventUnderConstructionPage
      event={withMotion('bold', { publicVisible: false })}
      onNavigate={fn()}
    />
  ),
}

export const EnConstruccionSinAnimaciones = {
  render: () => (
    <EventUnderConstructionPage
      event={withMotion('none', { publicVisible: false })}
      onNavigate={fn()}
    />
  ),
}

export const EnConstruccionPaletaClara = {
  render: () => (
    <EventUnderConstructionPage
      event={eventWith(
        { accent: '#0b5cad', action: '#0b2a6f', background: '#f4f1ea' },
        { publicVisible: false },
      )}
      onNavigate={fn()}
    />
  ),
}

/**
 * Bloques de contenido del Constructor con datos de muestra (dominios
 * example.com): sponsors con nombre y link, galería ampliable, redes,
 * documento PDF y más preguntas.
 */
const CONTENT_BLOCKS = [
  { id: 'hero', type: 'hero' },
  {
    id: 'gallery-1',
    type: 'gallery',
    props: {
      title: 'La edición anterior',
      caption: 'Fotos de muestra.',
      path1: 'demo/1.webp',
      url1: photoA,
      alt1: 'Atleta en la plataforma durante una sentadilla',
      path2: 'demo/2.webp',
      url2: photoB,
      alt2: 'Jueces siguiendo un intento',
      path3: 'demo/3.webp',
      url3: photoC,
      alt3: 'Público alrededor de la plataforma',
    },
  },
  {
    id: 'document-1',
    type: 'document',
    props: {
      title: 'Reglamento del torneo',
      body: 'Divisiones, categorías y criterios de juzgamiento.',
      label: 'Descargar reglamento',
      file: 'demo/doc-1.pdf',
      fileUrl: 'https://example.com/reglamento.pdf',
    },
  },
  {
    id: 'faqs-1',
    type: 'faqs',
    props: {
      q1: '¿Puedo llevar mi propio equipamiento?',
      a1: 'Sí, siempre que cumpla con la lista de equipamiento aprobado.',
      q2: '¿Hay vestuarios en la sede?',
      a2: 'Sí, con duchas para atletas.',
      q3: '¿Se puede entrar y salir durante la jornada?',
      a3: 'Sí, con la entrada del día.',
    },
  },
  {
    id: 'social-1',
    type: 'social',
    props: {
      instagram: 'https://www.instagram.com/ejemplo.torneo/',
      youtube: 'https://www.youtube.com/@ejemplo-torneo',
      website: 'https://www.example.com/torneo',
    },
  },
  {
    id: 'sponsors-1',
    type: 'sponsors',
    props: {
      title: 'Nos acompañan',
      path1: 'demo/logo.png',
      url1: '/brand/plu-official-logo.png',
      name1: 'Marca de muestra',
      link1: 'https://example.com',
      path2: 'demo/logo2.png',
      url2: '/brand/plu-argentina-emblem.png',
      name2: 'Otra marca de muestra',
    },
  },
]

/**
 * La página vuelve a normalizar el layout y sólo conserva URLs https (en
 * producción las arma el servidor desde la ruta de Storage): con las fotos
 * locales de muestra, los bloques se dibujan acá con el mismo marco y paleta
 * que la página.
 */
function ContentBlocksPage({ palette = {} }) {
  const { locale, t } = useI18n()
  const event = eventWith(palette)
  const ctx = { event, landing: event.landing, surface: {}, locale, t, onNavigate: fn() }
  return (
    <main
      className="page event-builder event-landing-theme"
      data-event-theme={event.landing.themeId}
      data-motion="none"
      style={landingPaletteStyle({ palette })}
    >
      {CONTENT_BLOCKS.map((block) => {
        const Block = LANDING_BLOCK_COMPONENTS[block.type]
        return <Block key={block.id} block={{ ...block, visible: true }} ctx={ctx} />
      })}
    </main>
  )
}

export const BloquesDeContenido = {
  render: () => <ContentBlocksPage />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(await canvas.findByRole('button', { name: /foto 2 de 3/i }))
    const dialog = await body.findByRole('dialog', { name: /fotos del evento/i })
    await expect(dialog).toHaveTextContent('2 de 3')
    await userEvent.keyboard('{ArrowRight}')
    await expect(dialog).toHaveTextContent('3 de 3')
    await userEvent.keyboard('{Escape}')
    await expect(body.queryByRole('dialog')).not.toBeInTheDocument()
    await expect(canvas.getByRole('link', { name: /Descargar reglamento/ })).toHaveAttribute(
      'target',
      '_blank',
    )
    await expect(canvas.getByRole('link', { name: /Instagram/ })).toHaveTextContent(
      '@ejemplo.torneo',
    )
  },
}

export const BloquesDeContenidoPaletaOscura = {
  render: () => (
    <ContentBlocksPage palette={{ accent: '#ff8a1f', action: '#ff8a1f', background: '#14110d' }} />
  ),
}

/**
 * Propuesta para Barbell Submission (sede Virtus) en el Constructor, con los
 * datos que el evento ya tiene cargados: título, sede, fecha y la descripción
 * como bajada. Paleta oscura con el naranja del logo. Los bloques de contenido
 * (reglamento, preguntas, redes, sponsors) quedan en el orden pero no se ven
 * hasta que el organizador los complete. Vista previa: no está aplicada al
 * evento real (guardar el layout lo publica en el momento).
 */
const VIRTUS_EVENT = {
  ...EVENT,
  description: 'Clasificatorio al nacional 2027',
  venue: 'Virtus fitness',
  location: 'Berazategui / Buenos Aires',
  status: 'inscripcion_abierta',
}

const VIRTUS_LAYOUT = {
  blocks: [
    { id: 'hero', type: 'hero' },
    { id: 'countdown', type: 'countdown' },
    { id: 'facts', type: 'facts' },
    { id: 'payments-1', type: 'payments' },
    { id: 'schedule', type: 'schedule' },
    { id: 'weighIns', type: 'weighIns' },
    { id: 'document-1', type: 'document', props: { title: 'Reglamento' } },
    { id: 'faqs-1', type: 'faqs' },
    { id: 'location', type: 'location' },
    { id: 'social-1', type: 'social' },
    { id: 'sponsors-1', type: 'sponsors' },
    { id: 'calendar', type: 'calendar' },
  ],
  palette: { accent: '#ff7a1a', action: '#ff7a1a', background: '#120d0a' },
  motion: 'bold',
}

export const VirtusConstructor = {
  render: () => (
    <Page
      event={{
        ...VIRTUS_EVENT,
        landing: normalizeEventLanding({
          templateId: 'builder',
          publicVisible: true,
          themeId: 'plu-default',
          slots: {},
          layout: VIRTUS_LAYOUT,
        }),
      }}
    />
  ),
}
