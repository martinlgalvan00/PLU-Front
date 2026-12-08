import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { getMyMeetResults, resultStoryDesign } from '../../services/resultStoryService.js'
import { Box, Clock, FileText, ImageDown, Lock, ScanLine, Share2 } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import ShareStoryModal from '../../components/ui/ShareStoryModal.jsx'
import ConfirmationSeal from '../../components/ui/ConfirmationSeal.jsx'
import CompetitorFacts from '../../components/ui/CompetitorFacts.jsx'
import CredentialCard from '../../components/ui/CredentialCard.jsx'
import CredentialDoorPass from '../../components/ui/CredentialDoorPass.jsx'
import CredentialMergeRitual from '../../components/ui/CredentialMergeRitual.jsx'
import EventPassList from './EventPassList.jsx'
import CredentialRotateControl from './CredentialRotateControl.jsx'
import '../../styles/components/luxe-palette.css'
import '../../styles/components/credential-door-pass.css'
import { supportsCredential3D } from '../../components/ui/credential3d/supportsCredential3D.js'
import { buildAthleteCredentialUrl, credentialDisplayCode } from '../../lib/credentialQr.js'
import { useAthleteCredentialQr } from '../../hooks/useAthleteCredentialQr.js'
import { useAthleteDoorCode } from '../../hooks/useAthleteDoorCode.js'
import { gateCodeUtterance } from '../../lib/doorSpokenCode.js'
import { hasCelebrated, markCelebrated } from '../../lib/celebration.js'
import { offlineCopyOwner, saveOfflinePassCopy } from '../../lib/offlinePassCopy.js'
import { hasPlayedCredentialMerge } from '../../lib/credentialMerge.js'
import { describeAthleteCredential } from '../../lib/athleteCredential.js'
import { listEventPasses } from '../../lib/eventPass.js'
import { computeFinancingRemaining, formatFinancingCountdown } from '../../lib/financingCountdown.js'
import { competitorFacts } from '../../lib/doorPass.js'
import {
  credentialImageFilename,
  credentialPdfFilename,
  renderCredentialImage,
} from '../../services/credentialImageService.js'
import CredentialPdfSheet from '../../components/ui/CredentialPdfSheet.jsx'
import { useTicketPdfExport } from '../../hooks/useTicketPdfExport.js'
import { useDeviceSave } from '../../hooks/useDeviceSave.js'
import { formatStoryDateRange, storyCardFilename } from '../../services/storyCardService.js'
import { UPCOMING_EVENTS } from '../../lib/events.js'
import { formatShortDate, formatShortStamp } from '../../lib/format.js'
import { spokenMemberCode } from '../../../shared/spokenMemberCode.js'

// Three.js viaja en su propio chunk: solo se descarga al abrir la vista 3D.
const Credential3DViewer = lazy(
  () => import('../../components/ui/credential3d/Credential3DViewer.jsx'),
)
// La guía de ingreso (videos + textos) baja recién con la credencial emitida.
const AthleteGateGuide = lazy(() => import('../../components/ui/AthleteGateGuide.jsx'))

function QrSectionHeading({ title, eyebrow }) {
  return (
    <div className="account-section__heading account-section__heading--simple">
      <div>
        {eyebrow ? <span>{eyebrow}</span> : null}
        <h2>{title}</h2>
      </div>
    </div>
  )
}

/**
 * La ficha sin QR. Tampoco muestra el código para dictar: es el respaldo del
 * QR en la puerta, y sin torneo la puerta no deja pasar.
 */
function CredentialStanding({ createdAt, hasCredential, locale, scans, t, waitingPayment }) {
  const createdLabel = createdAt ? formatShortStamp(createdAt, locale) : ''
  const lastScan = scans[0] ?? null
  const lastScanLabel = lastScan?.checkedInAt
    ? formatShortStamp(lastScan.checkedInAt, locale)
    : ''
  const habilitacion = hasCredential
    ? t('account.qr.standingEnabled')
    : waitingPayment
      ? t('account.qr.standingWaitingPayment')
      : t('account.qr.standingDisabled')

  return (
    <div className="account-qr__standing">
      <p className="account-qr__verify-pending">{t('account.qr.verifyPending')}</p>
      <dl>
        <div>
          <dt>{t('account.qr.standingAlta')}</dt>
          <dd>
            {createdLabel
              ? t('account.qr.standingAltaValue', { date: createdLabel })
              : t('account.qr.standingAltaReady')}
          </dd>
        </div>
        <div>
          <dt>{t('account.qr.standingAccess')}</dt>
          <dd>{habilitacion}</dd>
        </div>
        <div>
          <dt>{t('account.qr.standingScans')}</dt>
          <dd>
            {scans.length === 0
              ? t('account.qr.standingNoScans')
              : t(
                  `account.qr.standingScansValue_${scans.length === 1 ? 'one' : 'other'}`,
                  {
                    count: scans.length,
                    event: lastScan?.event ?? '',
                    date: lastScanLabel,
                  },
                )}
          </dd>
        </div>
      </dl>
    </div>
  )
}

/**
 * Lo que se hace con la credencial, pegado a la tarjeta: mostrarla en la
 * puerta (principal), guardarla en el teléfono (secundaria) y, como enlace,
 * compartirla en redes o verla en 3D.
 */
function CredentialActions({
  downloadState,
  onDoor,
  onDownload,
  onDownloadIntent,
  onDownloadPdf,
  onShare,
  pdfState,
  qrReady,
  t,
  view3d,
}) {
  const imageBusy = downloadState === 'busy'
  // iPhone: la imagen tardó más que el toque y Safari pide uno nuevo para
  // abrir la hoja de guardar.
  const imageReady = downloadState === 'ready'
  const pdfBusy = pdfState === 'busy'
  const anyBusy = imageBusy || pdfBusy
  const hint =
    pdfState === 'error'
      ? t('account.qr.downloadPdfError')
      : downloadState === 'error'
        ? t('account.qr.downloadError')
        : downloadState === 'ready'
          ? t('account.qr.downloadReadyHint')
          : t('account.qr.downloadFormatsHint')
  const hintIsError = pdfState === 'error' || downloadState === 'error'
  return (
    <div className="account-qr__actions">
      <button type="button" className="account-qr__door" onClick={onDoor}>
        <ScanLine size={18} aria-hidden />
        {t('account.qr.door.action')}
      </button>
      {/* Dos formatos, mismo QR: PDF (hoja A4, como una entrada de estadio)
          para imprimir o reenviar, e imagen para la galería del teléfono. */}
      <div className="account-qr__downloads" role="group" aria-label={t('account.qr.downloadGroup')}>
        <button
          type="button"
          className="account-qr__download"
          onClick={onDownloadPdf}
          disabled={!qrReady || anyBusy}
          aria-busy={pdfBusy || undefined}
          aria-label={pdfBusy ? undefined : t('account.qr.downloadPdfAria')}
        >
          <FileText size={17} aria-hidden />
          {pdfBusy ? t('account.qr.downloadPdfBusy') : t('account.qr.downloadPdf')}
        </button>
        <button
          type="button"
          className="account-qr__download"
          onClick={onDownload}
          onPointerDown={onDownloadIntent}
          onPointerEnter={onDownloadIntent}
          onFocus={onDownloadIntent}
          disabled={!qrReady || anyBusy}
          aria-busy={imageBusy || undefined}
          aria-label={imageBusy || imageReady ? undefined : t('account.qr.downloadImageAria')}
        >
          <ImageDown size={17} aria-hidden />
          {imageBusy
            ? t('account.qr.downloadBusy')
            : imageReady
              ? t('account.qr.downloadReady')
              : t('account.qr.downloadImage')}
        </button>
      </div>
      <p
        className={`account-qr__actions-hint${hintIsError ? ' account-qr__actions-hint--error' : ''}`}
        role="status"
      >
        {hint}
      </p>
      {onShare || view3d ? (
        <div className="account-qr__links">
          {onShare ? (
            <button type="button" className="account-qr__link" onClick={onShare}>
              <Share2 size={15} aria-hidden />
              {t('account.qr.shareAction')}
            </button>
          ) : null}
          {view3d}
        </div>
      ) : null}
    </div>
  )
}

/** El respaldo de la puerta: el código para dictar si el QR no se lee. */
/**
 * Lo que se dicta en la puerta. El XXX-XXX propio del atleta es lo que el
 * puesto de Seguridad valida; el número de socio cantado («26 865») queda
 * para quien todavía no tiene código (la mesa de acreditación lo entiende).
 */
function athleteSpokenCode({ doorCode, memberCode, locale }) {
  if (doorCode) {
    const plain = doorCode.replace('-', '')
    return {
      kind: 'door',
      display: doorCode,
      utterance:
        locale === 'en'
          ? `${[...plain.slice(0, 3)].join(' ')}, ${[...plain.slice(3)].join(' ')}`
          : gateCodeUtterance(doorCode),
    }
  }
  const member = memberCode ? spokenMemberCode(memberCode, locale) : null
  return member ? { ...member, kind: 'member' } : null
}

/**
 * El puesto de Seguridad sólo valida el XXX-XXX: el número de socio lo deriva
 * a la mesa ("member_code"). Sin código propio (sin la migración, o todavía no
 * emitido) el texto manda directo a la mesa, como el PDF (memberSpokenHint).
 */
function verifyLabelKey(spoken) {
  return spoken?.kind === 'door' ? 'account.qr.verifyLabel' : 'account.qr.verifyMemberLabel'
}

function VerifyCode({ spoken, memberCode, t }) {
  if (!spoken && !memberCode) return null
  return (
    <p className="account-qr__verify account-qr__verify--inline">
      <span>{t(verifyLabelKey(spoken))}</span>
      <strong>{spoken ? spoken.display : memberCode}</strong>
      <small>
        {spoken
          ? t('account.qr.verifyHint', { words: spoken.utterance })
          : t('account.qr.verifyFallback')}
      </small>
    </p>
  )
}

/**
 * Estado de la credencial ya emitida, en un solo renglón de datos: afiliación
 * (con su vigencia) e ingresos. La habilitación por evento no va acá: la dice
 * "Tus accesos", renglón por renglón.
 */
function CredentialLedger({ locale, membershipCurrent, scans, t, validUntil }) {
  const lastScan = scans[0] ?? null
  const lastScanLabel = lastScan?.checkedInAt ? formatShortStamp(lastScan.checkedInAt, locale) : ''
  return (
    <dl className="account-qr__ledger">
      <div>
        <dt>{t('account.qr.scanPreviewMembership')}</dt>
        <dd>
          {membershipCurrent
            ? t('account.membershipActive')
            : t('account.qr.scanPreviewNoMembership')}
          {membershipCurrent && validUntil ? (
            <small>{t('account.qr.validUntil', { date: validUntil })}</small>
          ) : null}
        </dd>
      </div>
      <div>
        <dt>{t('account.qr.standingScans')}</dt>
        <dd>
          {scans.length === 0
            ? t('account.qr.standingNoScans')
            : t(`account.qr.standingScansValue_${scans.length === 1 ? 'one' : 'other'}`, {
                count: scans.length,
                event: lastScan?.event ?? '',
                date: lastScanLabel,
              })}
        </dd>
      </div>
    </dl>
  )
}

export default function QrCredentialSection({
  athlete,
  membership,
  latestMembership = null,
  registrations = [],
  events = [],
  focusEventSlug = null,
  pendingFinancedPayment = null,
  onNavigateSection,
  onNavigate,
  loadMyResults = false,
}) {
  const { t, locale } = useI18n()
  const [modalOpen, setModalOpen] = useState(false)
  // Resultados oficiales propios para la historia "Mi resultado". Sin sesión
  // real (demo, stories) no se piden.
  const [myResults, setMyResults] = useState([])
  useEffect(() => {
    if (!loadMyResults) return undefined
    let cancelled = false
    getMyMeetResults()
      .then((results) => {
        if (!cancelled) setMyResults(results)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [loadMyResults])
  const [doorOpen, setDoorOpen] = useState(false)
  const [mergeDone, setMergeDone] = useState(false)
  const [can3d] = useState(supportsCredential3D)
  const [view3dOpen, setView3dOpen] = useState(false)
  // Imagen de la credencial: se arma al primer gesto sobre el botón y se
  // guarda donde corresponde (Fotos en iPhone, Galería en Android).
  const imageSave = useDeviceSave()
  const downloadState = imageSave.state
  // La decisión de mostrar el acuse de emisión se toma una sola vez, cuando el
  // código existe: la ráfaga marca la clave al dispararse, así que releer
  // `hasCelebrated` en cada render haría desaparecer el sello a mitad del
  // gesto que acaba de encender.
  const issueSealRef = useRef(null)

  const memberCode = membership?.memberCode ?? latestMembership?.memberCode
  const credential = describeAthleteCredential({
    athlete,
    membership,
    latestMembership,
    registrations,
    events,
    focusEventSlug,
  })
  const credentialCode = credential.credentialCode
  const displayCode = credentialDisplayCode(memberCode ?? credentialCode)
  const membershipCurrent = credential.membershipCurrent
  const membershipForPass = membershipCurrent ? membership : latestMembership
  const primaryMeet = credential.primaryMeet
  const meetRequiresMembership = credential.meetRequiresMembership
  const gateReady = credential.gateReady
  const hasCredential = credential.hasCredential
  // Un renglón por evento con lo que va a decir la puerta (incluye pagos
  // pendientes, que antes caían en "Activá tu credencial" con un botón a la
  // afiliación aunque el evento no la pidiera).
  const passes = useMemo(
    () => listEventPasses(registrations, { membershipCurrent, events }),
    [events, membershipCurrent, registrations],
  )
  const scans = useMemo(
    () =>
      registrations
        .filter((item) => item.checkedInAt)
        .slice()
        .sort((a, b) => String(b.checkedInAt).localeCompare(String(a.checkedInAt))),
    [registrations],
  )
  const waitingPayment = passes.some(
    (pass) => pass.state === 'payment_pending' || pass.state === 'observed',
  )
  // Afiliado sin torneo: el QR no existe todavía, y el paso que falta es
  // inscribirse, no afiliarse.
  const memberWithoutMeet = membershipCurrent && !waitingPayment
  const showDual = hasCredential && Boolean(primaryMeet) && !membershipCurrent
  const dualNote =
    membershipForPass?.status === 'pendiente_pago'
      ? t('account.qr.dualPendingNote')
      : gateReady
        ? t('account.qr.dualReadyNote')
        : meetRequiresMembership
          ? t('account.qr.gateBlockedNote')
          : t('account.qr.dualReservedNote')
  const shouldPlayMerge =
    hasCredential &&
    membershipCurrent &&
    Boolean(membership?.id) &&
    Boolean(primaryMeet) &&
    !hasPlayedCredentialMerge(athlete?.id, membership.id) &&
    !mergeDone
  const doorCode = useAthleteDoorCode(hasCredential ? athlete?.credentialToken : null)
  const { qrSrc, qrFailed, qrBusy } = useAthleteCredentialQr(
    hasCredential ? credentialCode : null,
  )

  // La credencial ya sale habilitada por financiamiento (afiliación 'activa',
  // inscripción 'confirmada'), pero ese derecho sigue provisorio mientras
  // Finanzas no acredite el pago: sin este cartel la pantalla prometía un
  // beneficio incondicional que el cron puede dar de baja solo si vence el
  // plazo (`expire_financed_payment_orders`, 20260922100000).
  const financingRemaining = pendingFinancedPayment
    ? computeFinancingRemaining(pendingFinancedPayment.financedPaymentDueAt)
    : null
  const financingCountdownLabel = financingRemaining
    ? formatFinancingCountdown(financingRemaining, t)
    : ''

  /* ── El momento en que la credencial existe ──
     Antes la persona pagaba la afiliación, volvía a su cuenta y encontraba el
     QR ya puesto, como si siempre hubiera estado ahí: el trámite más
     importante de la temporada no tenía acuse en la pantalla donde queda el
     objeto. Acá la emisión se sella una vez —clave por atleta y por código,
     así que una renovación con código nuevo vuelve a sellarse— y el papel sale
     recién cuando el QR está dibujado de verdad, no mientras se genera. */
  const credentialIssueKey =
    athlete?.id && credentialCode ? `credential.${athlete.id}.${credentialCode}` : null

  if (issueSealRef.current === null && credentialIssueKey) {
    issueSealRef.current = !hasCelebrated(credentialIssueKey)
  }

  const showIssueSeal = hasCredential && Boolean(qrSrc) && issueSealRef.current === true

  const validUntil = membership?.expirationDate
    ? formatShortDate(membership.expirationDate, locale)
    : null
  const credentialSeasonYear =
    membership?.year ??
    membership?.startDate?.slice(0, 4) ??
    membership?.expirationDate?.slice(0, 4) ??
    String(new Date().getFullYear())

  /* El ritual de unificación ya es el festejo de esta credencial: sin esto, al
     terminar la fusión el componente volvía a la vista normal y el sello de
     emisión disparaba una segunda ráfaga a los dos segundos de la primera. */
  useEffect(() => {
    if (!shouldPlayMerge || !credentialIssueKey) return
    issueSealRef.current = false
    markCelebrated(credentialIssueKey)
  }, [credentialIssueKey, shouldPlayMerge])

  // Copia para mostrar este QR sin señal (src/lib/offlinePassCopy.js): el
  // mismo texto que el QR de la pantalla y el código para dictar.
  const offlineQrText = hasCredential && credentialCode ? buildAthleteCredentialUrl(credentialCode) : null
  const offlineEventTitle = typeof primaryMeet?.event === 'string' ? primaryMeet.event : null
  useEffect(() => {
    if (!athlete?.id) return
    saveOfflinePassCopy({
      owner: offlineCopyOwner({ athleteId: athlete.id }),
      athlete: offlineQrText
        ? {
            name: athlete.fullName,
            qrText: offlineQrText,
            gateCode: doorCode,
            memberCode: displayCode,
            eventTitle: offlineEventTitle,
          }
        : null,
    })
  }, [athlete?.id, athlete?.fullName, displayCode, doorCode, offlineEventTitle, offlineQrText])

  // Piezas para historias: públicas, sin QR ni número de socio. La del evento
  // usa los datos reales de la inscripción y del calendario; la de PLU, solo
  // con la afiliación vigente.
  const storyDesigns = useMemo(() => {
    if (!hasCredential) return []
    const athleteName = athlete?.fullName ?? ''
    const season = t('shareStory.season', { year: credentialSeasonYear })
    const brand = {
      brandTop: t('shareStory.brandTop'),
      brandBottom: t('shareStory.brandBottom'),
      season,
      footerLeft: t('shareStory.footerLeft'),
      footerRight: t('shareStory.footerRight'),
    }
    const designs = []
    if (primaryMeet?.event) {
      // Mismo respaldo que la página: sin catálogo de la API, el calendario local.
      const catalog = events.length ? events : UPCOMING_EVENTS
      const event = catalog.find(
        (item) =>
          (primaryMeet.eventId && item.id === primaryMeet.eventId) ||
          (primaryMeet.eventSlug && item.slug === primaryMeet.eventSlug),
      )
      const facts = competitorFacts(primaryMeet, { locale })
      const place = [event?.venue, event?.location].filter(Boolean).join(' · ')
      designs.push({
        id: 'event',
        label: t('shareStory.eventLabel', { event: primaryMeet.event }),
        caption: t('shareStory.eventCaption'),
        filename: storyCardFilename('event', athleteName, primaryMeet.eventSlug),
        shareText: t('cardModal.shareTextDefault', { event: primaryMeet.event }),
        data: {
          kind: 'event',
          athleteName,
          eventSlug: primaryMeet.eventSlug,
          event: {
            title: primaryMeet.event,
            dateLine: formatStoryDateRange(
              event?.startsAt ?? primaryMeet.eventStartsAt ?? event?.dateISO,
              event?.endsAt,
              locale,
            ),
            place,
            detail: [facts?.division, ...(facts?.categories ?? [])].filter(Boolean).join(' · '),
          },
          labels: { ...brand, eyebrow: t('shareStory.eventEyebrow') },
        },
      })
    }
    // El último resultado oficial va primero: es lo que se comparte al
    // terminar un torneo.
    const latestResult = resultStoryDesign(myResults[0], {
      athleteName,
      brand,
      locale,
      t,
    })
    if (latestResult) designs.unshift(latestResult)
    if (membershipCurrent) {
      designs.push({
        id: 'plu',
        label: t('shareStory.pluLabel'),
        caption: t('shareStory.pluCaption'),
        filename: storyCardFilename('plu', athleteName),
        shareText: t('cardModal.shareTextMembership'),
        data: {
          kind: 'plu',
          athleteName,
          labels: {
            ...brand,
            eyebrow: t('shareStory.pluEyebrow'),
            headlineTop: t('shareStory.pluHeadlineTop'),
            headlineBottom: t('shareStory.pluHeadlineBottom'),
            detail: validUntil ? t('account.qr.validUntil', { date: validUntil }) : '',
          },
        },
      })
    }
    return designs
  }, [
    athlete?.fullName,
    credentialSeasonYear,
    events,
    hasCredential,
    locale,
    membershipCurrent,
    myResults,
    primaryMeet,
    t,
    validUntil,
  ])

  // Lo que se dicta: el XXX-XXX del atleta y, si todavía no llegó, el socio.
  const spokenCode = athleteSpokenCode({ doorCode, memberCode, locale })
  // "Pesaje 08:30 · Inicio 09:00 · Plataforma 1" en el PDF y la imagen.
  const scheduleLabels = {
    weighIn: t('account.qr.door.weighIn'),
    starts: t('account.qr.door.starts'),
    day: t('account.qr.door.day'),
    session: t('account.qr.door.session'),
    platform: t('account.qr.door.platform'),
  }
  // La imagen para el teléfono: lo mismo que el modo puerta, sin red.
  async function buildCredentialImage() {
    const meetFacts = competitorFacts(primaryMeet, { locale, labels: scheduleLabels })
    const facts = [
      primaryMeet?.event ? { label: t('account.qr.imageEvent'), value: primaryMeet.event } : null,
      // Cuándo compite, pegado al evento: es lo que el atleta busca en la imagen.
      primaryMeet?.event
        ? {
            label: t('account.qr.door.facts.schedule'),
            value: meetFacts?.schedule || t('account.qr.door.scheduleTbd'),
            note: meetFacts?.sessionDetail || '',
          }
        : null,
      meetFacts?.division
        ? { label: t('account.qr.door.facts.division'), value: meetFacts.division }
        : null,
      meetFacts?.categories?.length
        ? { label: t('account.qr.door.facts.category'), value: meetFacts.categories.join(' · ') }
        : null,
      validUntil ? { label: t('account.credential.expiration'), value: validUntil } : null,
    ].filter(Boolean)
    const blob = await renderCredentialImage({
      name: athlete.fullName,
      code: displayCode ?? memberCode ?? '',
      qrSrc,
      spoken: spokenCode,
      facts,
      labels: {
        org: t('account.qr.imageOrg'),
        title: t('account.qr.imageTitle'),
        codeLabel: t('account.qr.cardCodeLabel'),
        spokenLabel: t(verifyLabelKey(spokenCode)),
        footer: t('account.qr.imageFooter'),
      },
    })
    return { blob, filename: credentialImageFilename(memberCode ?? displayCode) }
  }

  // Qué datos lleva la imagen: si cambian (otra tanda, otro QR), se arma de nuevo.
  const credentialImageKey = [
    qrSrc,
    athlete?.fullName,
    displayCode,
    memberCode,
    primaryMeet?.event,
    primaryMeet?.eventSlug,
    // Otra tanda u otro horario también cambian la imagen.
    JSON.stringify(primaryMeet?.schedule ?? null),
    validUntil,
    locale,
    doorCode,
  ].join('|')
  function primeCredentialImage() {
    if (qrSrc) imageSave.prime(credentialImageKey, buildCredentialImage)
  }
  function downloadCredential() {
    if (!qrSrc || downloadState === 'busy') return
    // El error ya queda en `downloadState` (lo dice la línea de ayuda).
    imageSave.save(credentialImageKey, buildCredentialImage).catch(() => {})
  }

  // El PDF: la misma credencial en una hoja A4 con anatomía de entrada de
  // estadio. Comparte el armado con las entradas (QR vectorial, capa de texto).
  const pdf = useTicketPdfExport()
  const pdfState = pdf.busy ? 'busy' : pdf.failed ? 'error' : 'idle'
  function downloadCredentialPdf() {
    if (!qrSrc || !credentialCode || pdf.busy || downloadState === 'busy') return
    const meetFacts = competitorFacts(primaryMeet, { locale, labels: scheduleLabels })
    const name = athlete?.fullName ?? ''
    return pdf.run({
      items: [
        {
          ticket: { id: credentialCode },
          // Byte a byte lo mismo que el QR de la pantalla (useAthleteCredentialQr).
          qrText: buildAthleteCredentialUrl(credentialCode),
          props: {
            name,
            season: credentialSeasonYear,
            memberCode: displayCode ?? memberCode ?? '',
            spokenCode: spokenCode?.display ?? '',
            spokenKind: spokenCode?.kind ?? null,
            status: t(credential.statusKey),
            validUntil: validUntil ?? '',
            eventTitle: primaryMeet?.event ?? '',
            division: meetFacts?.division ?? '',
            categories: meetFacts?.categories?.join(' · ') ?? '',
            schedule: meetFacts?.schedule ?? '',
            sessionDetail: meetFacts?.sessionDetail ?? '',
            slots: meetFacts?.slots ?? [],
          },
        },
      ],
      heroUrl: null,
      filename: credentialPdfFilename(memberCode ?? displayCode),
      title: t('account.qr.pdf.shareTitle', { name }),
    })
  }

  // Con la credencial de meet sin afiliación el token no se imprime: sólo el número de socio.
  const verifyCode = showDual ? (memberCode ?? '') : (memberCode ?? displayCode ?? '')
  // El XXX-XXX se muestra siempre que exista (es justo lo que le faltaba al
  // inscripto sin afiliación); el socio cantado, sólo si hay número.
  const verifySpoken = spokenCode?.kind === 'door' || verifyCode ? spokenCode : null

  function openShare() {
    setModalOpen(true)
  }
  // Lo que ve seguridad de la inscripción en foco: la misma lista del modo puerta,
  // más lo que suma el escaneo (la ficha de identidad que no viaja en la cuenta).
  const competition = primaryMeet ? (
    <section className="account-qr__competition" aria-label={t('account.qr.door.competitionTitle')}>
      <p className="account-qr__competition-title">{t('account.qr.door.previewTitle')}</p>
      <p className="account-qr__competition-event">{primaryMeet.event}</p>
      <CompetitorFacts registration={primaryMeet} />
      <p className="account-qr__competition-note">{t('account.qr.door.previewIdentity')}</p>
    </section>
  ) : null

  const cardStatus = t(credential.statusKey)
  // Lo mismo que la credencial plana, para la vista 3D (memo: la escena se
  // vuelve a armar si cambia el objeto).
  const card3d = useMemo(
    () => ({
      eyebrow: t('account.credential.athlete'),
      name: athlete?.fullName ?? '',
      code: displayCode ?? '',
      codeLabel: t('account.qr.cardCodeLabel'),
      season: t('account.qr.cardSeason', { year: credentialSeasonYear }),
      status: cardStatus,
      qrSrc,
      qrCaption: t('account.qr.cardScanHint'),
    }),
    [athlete?.fullName, cardStatus, credentialSeasonYear, displayCode, qrSrc, t],
  )
  const view3dButton =
    can3d && qrSrc ? (
      <button className="account-qr__link" type="button" onClick={() => setView3dOpen(true)}>
        <Box aria-hidden size={15} strokeWidth={1.8} />
        {t('account.qr.view3d')}
      </button>
    ) : null

  const credentialCard = (
    <CredentialCard
      eyebrow={t('account.credential.athlete')}
      name={athlete.fullName}
      code={displayCode}
      codeLabel={t('account.qr.cardCodeLabel')}
      season={t('account.qr.cardSeason', { year: credentialSeasonYear })}
      status={cardStatus}
      qrSrc={qrSrc}
      qrAlt={t('account.qr.imageAlt')}
      qrFailed={qrFailed}
      qrCaption={t('account.qr.cardScanHint')}
      validUntil={validUntil ? t('account.qr.validUntil', { date: validUntil }) : null}
      flipToBackLabel={t('account.qr.cardFlipToBack')}
      flipToFrontLabel={t('account.qr.cardFlipToFront')}
      flipAriaLabel={t('account.qr.cardFlipAria')}
    />
  )

  if (shouldPlayMerge) {
    return (
      <section id="account-qr" className="account-section account-section--celeste">
        <QrSectionHeading eyebrow={t('account.qr.eyebrow')} title={t('account.qr.title')} />
        <CredentialMergeRitual
          athleteId={athlete.id}
          membershipId={membership.id}
          meetLabel={t('account.qr.meetPassTitle')}
          membershipLabel={t('account.qr.membershipPassTitle')}
          qrSrc={qrSrc}
          onComplete={() => setMergeDone(true)}
        />
      </section>
    )
  }

  return (
    <section id="account-qr" className="account-section account-section--celeste account-luxe">
      <QrSectionHeading eyebrow={t('account.qr.eyebrow')} title={t('account.qr.title')} />

      {hasCredential ? (
        <>
            <p className="account-section__lead">
              {showDual
                ? t('account.qr.leadDual')
                : membershipCurrent
                  ? t('account.qr.leadUnified')
                  : t('account.qr.lead')}
            </p>
            {showDual ? (
              <div className="account-qr account-qr--split account-qr--with-credential">
                <div className="account-qr__credential-col" aria-busy={qrBusy || undefined}>
                  {credentialCard}
                  <CredentialActions
                    downloadState={downloadState}
                    onDoor={() => setDoorOpen(true)}
                    onDownload={downloadCredential}
                    onDownloadIntent={primeCredentialImage}
                    onDownloadPdf={downloadCredentialPdf}
                    pdfState={pdfState}
                    onShare={storyDesigns.length > 0 ? openShare : null}
                    qrReady={Boolean(qrSrc)}
                    t={t}
                    view3d={view3dButton}
                  />
                  <VerifyCode spoken={verifySpoken} memberCode={verifyCode} t={t} />
                </div>
                <aside
                  className="account-qr__aside"
                  aria-label={t('account.qr.membershipPassTitle')}
                >
                  <h3 className="account-qr__aside-title">
                    {primaryMeet?.event ?? t('account.qr.meetPassMeta')}
                  </h3>
                  <p className="account-qr__aside-note">{dualNote}</p>
                  <CredentialLedger
                    locale={locale}
                    membershipCurrent={membershipCurrent}
                    scans={scans}
                    t={t}
                    validUntil={validUntil}
                  />
                  {qrFailed ? (
                    <p className="account-qr__error">{t('account.qr.generateError')}</p>
                  ) : null}
                  <button
                    type="button"
                    className="account-primary-action"
                    onClick={() => onNavigateSection('account-membership')}
                  >
                    {t('pages.register.membershipRequiredAction')}
                  </button>
                  <CredentialRotateControl />
                </aside>
              </div>
            ) : (
              <div className="account-qr account-qr--split account-qr--with-credential">
                <div className="account-qr__credential-col" aria-busy={qrBusy || undefined}>
                  {credentialCard}
                  <CredentialActions
                    downloadState={downloadState}
                    onDoor={() => setDoorOpen(true)}
                    onDownload={downloadCredential}
                    onDownloadIntent={primeCredentialImage}
                    onDownloadPdf={downloadCredentialPdf}
                    pdfState={pdfState}
                    onShare={storyDesigns.length > 0 ? openShare : null}
                    qrReady={Boolean(qrSrc)}
                    t={t}
                    view3d={view3dButton}
                  />
                  <VerifyCode spoken={verifySpoken} memberCode={verifyCode} t={t} />
                </div>

                <div className="account-qr__preview-col">
                  {competition}
                  <CredentialLedger
                    locale={locale}
                    membershipCurrent={membershipCurrent}
                    scans={scans}
                    t={t}
                    validUntil={validUntil}
                  />
                  {qrFailed ? (
                    <p className="account-qr__error">{t('account.qr.generateError')}</p>
                  ) : null}
                  <CredentialRotateControl />
                </div>
              </div>
            )}

            {showIssueSeal ? (
              <ConfirmationSeal
                className="account-qr__issued-seal"
                variant="membership"
                celebrate
                celebrateKey={credentialIssueKey ?? undefined}
                haptic={false}
                eyebrow={t('account.qr.sealIssuedEyebrow')}
                seal={memberCode ?? undefined}
                title={t('account.qr.sealIssuedTitle')}
                detail={
                  validUntil
                    ? t('account.qr.validUntil', { date: validUntil })
                    : t('account.qr.sealIssuedDetail')
                }
              />
            ) : null}

            {storyDesigns.length > 0 ? (
              <ShareStoryModal
                open={modalOpen}
                onClose={() => setModalOpen(false)}
                designs={storyDesigns}
                photoUrl={athlete?.photoUrl ?? null}
              />
            ) : null}

            <CredentialDoorPass
              open={doorOpen}
              onClose={() => setDoorOpen(false)}
              athlete={athlete}
              memberCode={memberCode ?? displayCode ?? ''}
              membershipCurrent={membershipCurrent}
              passes={passes}
              qrFailed={qrFailed}
              qrSrc={qrSrc}
              spokenCode={spokenCode}
              validUntil={validUntil}
            />

            {/* La hoja del PDF existe solo mientras se arma: fuera de pantalla,
                con layout real para que html2canvas la capture. */}
            {pdf.job ? (
              <div className="ticket-pdf-stage" ref={pdf.stageRef} aria-hidden>
                {pdf.job.items.map((item) => (
                  <CredentialPdfSheet key={item.ticket.id} {...item.props} heroSrc={pdf.job.heroSrc} />
                ))}
              </div>
            ) : null}

            {view3dOpen ? (
              <Suspense fallback={null}>
                <Credential3DViewer card={card3d} onClose={() => setView3dOpen(false)} />
              </Suspense>
            ) : null}

            <EventPassList
              events={events}
              memberCode={memberCode ?? ''}
              onNavigateSection={onNavigateSection}
              passes={
                showDual
                  ? passes.filter((pass) => pass.registration !== primaryMeet)
                  : passes
              }
            />

            {financingCountdownLabel ? (
              <p className="account-qr__financing-note" role="status">
                <Clock size={15} aria-hidden />
                <span>{financingCountdownLabel}</span>
              </p>
            ) : null}

            {/* Cómo es el ingreso: lo que te pide seguridad y qué hacer si algo falla. */}
            <Suspense fallback={null}>
              <AthleteGateGuide />
            </Suspense>
        </>
      ) : (
        <>
        <div className="account-qr account-qr--locked">
          <div
            className={`account-qr__plate${waitingPayment || memberWithoutMeet ? '' : ' account-qr__plate--draft'}`}
            aria-hidden="true"
          >
            <span className="account-qr__plate-stripe" />
            <span className="account-qr__plate-grain" />
            <span className="account-qr__plate-watermark">PLU</span>
            <span className="account-qr__plate-frame" />
            <div className="account-qr__plate-body">
              <header className="account-qr__plate-head">
                <span className="account-qr__plate-mark">PLU</span>
                {waitingPayment || memberWithoutMeet ? (
                  <span className="account-qr__plate-sub">Argentina</span>
                ) : (
                  <span className="account-qr__plate-badge">{t('account.qr.emptyPlateBadge')}</span>
                )}
              </header>
              {waitingPayment ? (
                <p className="account-qr__plate-status">
                  <Lock size={14} strokeWidth={1.75} />
                  {t('account.qr.pendingPlateStatus')}
                </p>
              ) : (
                <div className="account-qr__plate-identity">
                  <p className="account-qr__plate-name">{athlete?.fullName}</p>
                  <p className="account-qr__plate-status">
                    {memberWithoutMeet ? t('account.membershipActive') : t('account.qr.emptyStatus')}
                  </p>
                </div>
              )}
            </div>
          </div>
          <div className="account-qr__issue">
            <h3 className="account-qr__issue-title">
              {waitingPayment
                ? t('account.qr.pendingTitle')
                : memberWithoutMeet
                  ? t('account.qr.noMeetTitle')
                  : t('account.qr.emptyTitle')}
            </h3>
            <p className="account-qr__issue-lead">
              {waitingPayment
                ? t('account.qr.pendingLead')
                : memberWithoutMeet
                  ? t('account.qr.noMeetLead')
                  : t('account.qr.empty')}
            </p>
            {memberWithoutMeet ? (
              onNavigate ? (
                <button
                  type="button"
                  className="account-primary-action"
                  onClick={() => onNavigate('events')}
                >
                  {t('account.qr.emptyCalendarAction')}
                </button>
              ) : null
            ) : (
              <button
                type="button"
                className="account-primary-action"
                onClick={() =>
                  onNavigateSection(waitingPayment ? 'account-payments' : 'account-membership')
                }
              >
                {waitingPayment ? t('account.qr.pendingAction') : t('account.qr.emptyAction')}
              </button>
            )}
            {onNavigate && !memberWithoutMeet ? (
              <button
                type="button"
                className="account-empty__action"
                onClick={() => onNavigate('events')}
              >
                {t('account.qr.emptyCalendarAction')}
              </button>
            ) : null}
          </div>
          <CredentialStanding
            createdAt={athlete?.createdAt}
            hasCredential={false}
            locale={locale}
            scans={scans}
            t={t}
            waitingPayment={waitingPayment}
          />
        </div>
        <EventPassList
          events={events}
          memberCode={memberCode ?? ''}
          onNavigateSection={onNavigateSection}
          passes={passes}
        />
        </>
      )}
    </section>
  )
}
