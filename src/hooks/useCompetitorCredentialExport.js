import { useI18n } from '../i18n/I18nProvider.jsx'
import { buildAthleteCredentialUrl } from '../lib/credentialQr.js'
import { gateCodeUtterance } from '../lib/doorSpokenCode.js'
import { competitorFacts } from '../lib/doorPass.js'
import {
  credentialImageFilename,
  credentialPdfFilename,
  renderCredentialImage,
} from '../services/credentialImageService.js'
import { useTicketPdfExport } from './useTicketPdfExport.js'
import { useDeviceSave } from './useDeviceSave.js'
import { spokenMemberCode } from '../../shared/spokenMemberCode.js'
import { tidyPersonName } from '../lib/format.js'

/**
 * Lo que se dicta en la puerta. El XXX-XXX propio del atleta es lo que el
 * puesto de Seguridad valida; el número de socio cantado («26 865») queda
 * para quien todavía no tiene código (la mesa de acreditación lo entiende).
 */
export function athleteSpokenCode({ doorCode, memberCode, locale }) {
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
export function verifyLabelKey(spoken) {
  return spoken?.kind === 'door' ? 'account.qr.verifyLabel' : 'account.qr.verifyMemberLabel'
}

/**
 * La credencial del competidor en archivo: el PDF (hoja A4 con anatomía de
 * entrada de estadio) y la imagen para la galería. Vive acá y no en Mi QR
 * porque Mis tickets ofrece las mismas descargas: los dos lugares tienen que
 * producir byte a byte la misma credencial, con el mismo QR, día y tanda.
 *
 * El PDF se rasteriza desde una hoja en el DOM: quien usa el hook pinta
 * `pdf.job` dentro de `pdf.stageRef` (ver `CredentialPdfStage`).
 */
export function useCompetitorCredentialExport({
  athlete,
  primaryMeet,
  statusKey,
  credentialCode,
  displayCode,
  memberCode,
  qrSrc,
  doorCode,
  validUntil,
  seasonYear,
}) {
  const { t, locale } = useI18n()
  const imageSave = useDeviceSave()
  const downloadState = imageSave.state
  const pdf = useTicketPdfExport()
  const pdfState = pdf.busy ? 'busy' : pdf.failed ? 'error' : 'idle'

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
      name: tidyPersonName(athlete.fullName),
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
  const imageKey = [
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

  function primeImage() {
    if (qrSrc) imageSave.prime(imageKey, buildCredentialImage)
  }

  function downloadImage() {
    if (!qrSrc || downloadState === 'busy') return
    // El error ya queda en `downloadState` (lo dice la línea de ayuda).
    imageSave.save(imageKey, buildCredentialImage).catch(() => {})
  }

  function downloadPdf() {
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
            season: seasonYear,
            memberCode: displayCode ?? memberCode ?? '',
            spokenCode: spokenCode?.display ?? '',
            spokenKind: spokenCode?.kind ?? null,
            status: statusKey ? t(statusKey) : '',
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

  return {
    spokenCode,
    scheduleLabels,
    downloadState,
    primeImage,
    downloadImage,
    pdf,
    pdfState,
    downloadPdf,
  }
}
