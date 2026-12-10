/**
 * Video tutorials for whoever enters with a QR: "How to use your ticket" (My
 * tickets: spectators and coaches) and "How to get in to compete" (the
 * athlete credential). See gateGuide.es.js.
 */
export default {
  gateGuide: {
    chapterOf: 'Video {{current}} of {{total}}',
    watchedCount: '{{count}} of {{total}} watched',
    watched: 'watched',
    play: 'Watch the video',
    replay: 'Watch again',
    next: 'Next',
    stepsToggle: 'Read the steps',
    unavailable: 'The video won’t load right now. The steps are below.',
  },
  ticketGuide: {
    eyebrow: 'Before you go',
    title: 'How to use your ticket',
    lead: 'Short silent videos: getting in, what security asks at the door, when each flight lifts and what to do without signal.',
    chaptersAria: 'Videos about your ticket',
    allDone: 'Done: you watched them all.',
    viewEvent: 'See the {{event}} schedule',
    chapters: {
      comoFunciona: {
        title: 'How it works',
        summary: 'Your ticket in half a minute: the QR, the door and the backups.',
        steps: [
          'Your ticket is a QR. It is in My account → My tickets and in the purchase email.',
          'There is one per person: if you bought for several, each name has its own. If someone else is going in, send them their QR.',
          'Only the security station records your entry. Scanning the QR with your phone camera does not use it up.',
          'At the door they scan it. On their screen, blue means they are checking your name and green means you are in.',
          'If the QR will not scan, your door code does the same. With the PDF you get in even without signal.',
          'If anything goes wrong, go to the accreditation desk with your ID.',
        ],
      },
      entrar: {
        title: 'Get in with your QR',
        summary: 'Where it is, how to show it and what to do if it won’t scan.',
        steps: [
          'Open My account → My tickets. If you bought for several people, tap each name: each one has their own QR.',
          'Tap “Show at the door”: the QR fills the screen. Turn the brightness up.',
          'If the reader can’t take it, tell security your door code. “Speak code” says it aloud for you.',
          'Keep your ID at hand: security may ask for it.',
        ],
      },
      puerta: {
        title: 'What happens at the door',
        summary: 'What security checks, what they may ask for and where to go if you can’t get in.',
        steps: [
          'Security scans your QR. If it won’t read, they ask for your door code (6 letters and numbers) and type it in.',
          'Their screen shows your name and your ticket type. Tickets carry no photo: they may ask for your ID to match the name.',
          'Scanning doesn’t let you in by itself: if everything matches, security confirms and their screen turns green. Then you go in.',
          'If they say you can’t go in, the ticket may have already been used, be for another door or not belong to this event.',
          'In that case go to the accreditation desk with your ID: they sort it out there.',
        ],
      },
      entrenador: {
        title: 'If you are a coach',
        summary: 'Your ticket has two QRs: one for the main gate and one for the warm-up area.',
        steps: [
          'Your coach ticket has two QRs from the same purchase: Entrenador and Espectador. Pick one at the top; below it says what each one opens.',
          'At the main gate, show the Espectador QR.',
          'At the warm-up area, show the ENTRENADOR QR: security’s screen says Warm-up area: Yes.',
          'If you show the Espectador QR at the warm-up area, you can’t go in: they’ll ask for the ENTRENADOR one.',
          'If your ticket is for one day, the first entry with either QR sets that day for both.',
        ],
      },
      cronograma: {
        title: 'Flights and times',
        summary: 'When each flight lifts and on which platform.',
        steps: [
          'When the organizers publish the schedule, it shows up on the event page.',
          'Pick the day and, if there is more than one platform, filter by platform.',
          'Each flight shows its start time, weigh-in, how many lifters and which categories and weights.',
          'The schedule lists no names: to watch someone, look for their category and weight.',
          'Times can shift during the day: arrive before the flight you want to see.',
        ],
      },
      sinSenal: {
        title: 'No signal or on paper',
        summary: 'Your ticket PDF and the one-day pass.',
        steps: [
          '“Download PDF” saves your ticket with the same QR: use it offline or printed.',
          'If you bought for others, each person has their own PDF: “Share” sends it.',
          'If your ticket is for one day of your choice, you can change the day until the date shown. If you don’t choose, your first entry sets it.',
        ],
      },
    },
  },
  athleteGuide: {
    eyebrow: 'Before the meet',
    title: 'How to get in to compete',
    lead: 'Short silent videos: how to show your QR, what security sees, what to do if it won’t scan, the warm-up area and what happens without signal.',
    chaptersAria: 'Videos about getting in to the meet',
    allDone: 'Done: you watched them all.',
    chapters: {
      comoFunciona: {
        title: 'How it works',
        summary: 'Your credential in half a minute: one QR, two doors and the backups.',
        steps: [
          'Your credential is in My account → Credential: one QR for all your meets.',
          'It is personal: security checks your face against your profile photo. Keep it up to date.',
          'It works at the main door and, on the day you compete, at the warm-up area.',
          'Only the security station records your entry. Scanning the QR with your phone camera does not use it up.',
          'On their screen, blue means they are checking your card and green means you are in.',
          'If the QR will not scan, read out your door code. If anything goes wrong, go to the accreditation desk with your ID.',
        ],
      },
      mostrar: {
        title: 'Your QR at the door',
        summary: 'One QR for your meets, live from your account.',
        steps: [
          'In My account → Credential, tap “Show at the door”: your QR fills the screen.',
          'Below it says “Live” with the clock running: that’s how security knows it isn’t a screenshot.',
          'Next to the QR is your competition: meet, division, category, weight and flight.',
          'Turn the brightness all the way up and bring the phone close to the reader.',
        ],
      },
      seguridad: {
        title: 'What security sees',
        summary: 'Your card with photo: they check your face before letting you in.',
        steps: [
          'Security scans your QR and your competitor card shows up.',
          'They see your photo, name, category and division, and whether you can enter the warm-up area that day.',
          'They look at your face: it has to match your profile photo.',
          'If it matches, they confirm: their screen turns green and you go in.',
        ],
      },
      codigo: {
        title: 'If the QR won’t scan',
        summary: 'Read out your door code: 6 letters and numbers.',
        steps: [
          'Below the QR is your door code: 6 letters and numbers, for example N7H-4RC.',
          'If the reader can’t take the QR, read it out to security: they type it in.',
          'They get the same card as with the QR, with your photo.',
          'Your member number and ID don’t work at the post: without QR or code, go to the accreditation desk.',
        ],
      },
      calor: {
        title: 'Warm-up area',
        summary: 'It has its own check and opens on the day you compete.',
        steps: [
          'The warm-up area has its own security post.',
          'Your card shows a Warm-up area line: it says Yes on the day you compete.',
          'If it says No, you can’t go into the warm-up area that day. The main gate stays open for you.',
          'Your coach goes in with the ENTRENADOR QR on their ticket, not with yours.',
        ],
      },
      sinSenal: {
        title: 'No signal',
        summary: 'A copy on your phone, a PDF or an image.',
        steps: [
          'Before you leave, open your credential with signal: the phone keeps a copy of the QR and the code to show offline.',
          'The copy lasts 14 days and is deleted if you sign out.',
          'You can also download it as a PDF or an image, to print or keep in your gallery.',
          'If there is signal, show the live QR: with a screenshot or paper, security may ask you to open your account.',
        ],
      },
      noPasa: {
        title: 'If they don’t let you in',
        summary: 'What to check before you go and where to go if something fails.',
        steps: [
          'Under “Your passes”, each meet says whether you are cleared to enter.',
          'If it says “Membership missing” or “Payment pending”, sort it out before the meet: without it the door won’t let you in.',
          'Your QR opens the door only on the meet dates.',
          'For any problem at the door, go to the accreditation desk with your ID.',
        ],
      },
    },
  },
}
