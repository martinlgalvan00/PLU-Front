/**
 * Tutoriales en video para quien va a entrar con un QR: "Cómo usar tu
 * entrada" (Mis entradas: espectadores y entrenadores) y "Cómo entrar a
 * competir" (la credencial del atleta). Lo mismo que explica el tutorial del
 * puesto de Seguridad, contado desde la fila: qué te piden, qué ve
 * seguridad, el código para dictar y adónde ir si algo falla.
 *
 * `gateGuide` es el texto del reproductor, común a las dos guías.
 */
export default {
  gateGuide: {
    chapterOf: 'Video {{current}} de {{total}}',
    watchedCount: '{{count}} de {{total}} vistos',
    watched: 'visto',
    play: 'Ver el video',
    replay: 'Ver de nuevo',
    next: 'Siguiente',
    stepsToggle: 'Leer los pasos',
    unavailable: 'El video no carga ahora. Los pasos están acá abajo.',
  },
  ticketGuide: {
    eyebrow: 'Antes de ir',
    title: 'Cómo usar tu entrada',
    lead: 'Videos cortos y sin sonido: cómo entrar, qué te pide seguridad en la puerta, cuándo compite cada tanda y qué hacer sin señal.',
    chaptersAria: 'Videos sobre tu entrada',
    allDone: 'Listo: ya los viste todos.',
    viewEvent: 'Ver el cronograma de {{event}}',
    chapters: {
      comoFunciona: {
        title: 'Cómo funciona',
        summary: 'Tu entrada en medio minuto: el QR, la puerta y los respaldos.',
        steps: [
          'Tu entrada es un QR. Está en Mi cuenta → Mis entradas y en el mail de la compra.',
          'Hay uno por persona: si compraste para varias, cada nombre tiene el suyo. Si otra persona va a entrar, mandale su QR.',
          'Solo el puesto de seguridad registra tu ingreso. Si escaneás el QR con la cámara de tu teléfono, no se gasta.',
          'En la puerta lo escanean. En su pantalla, azul es que están cotejando tu nombre y verde que entraste.',
          'Si el QR no se lee, tu código de puerta hace lo mismo. Con el PDF entrás aunque no tengas señal.',
          'Ante cualquier duda, andá a la mesa de acreditación con tu DNI.',
        ],
      },
      entrar: {
        title: 'Entrar con tu QR',
        summary: 'Dónde está, cómo mostrarlo y qué hacer si no se lee.',
        steps: [
          'Abrí Mi cuenta → Mis entradas. Si compraste para varias personas, tocá cada nombre: cada una tiene su QR.',
          'En la fila, tocá «Mostrar en la puerta»: el QR queda grande y solo. Subí el brillo.',
          'Si el lector no lo toma, decile a seguridad tu código de puerta. «Cantar código» lo dice en voz alta.',
          'Tené el DNI a mano: seguridad puede pedírtelo.',
        ],
      },
      puerta: {
        title: 'Qué pasa en la puerta',
        summary: 'Qué mira seguridad, qué te puede pedir y adónde ir si no pasás.',
        steps: [
          'Seguridad escanea tu QR. Si no lo lee, te pide el código de puerta (6 letras y números) y lo escribe a mano.',
          'En su pantalla aparecen tu nombre y tu tipo de entrada. Las entradas no llevan foto: te puede pedir el DNI para cotejar el nombre.',
          'Leer el QR no te hace entrar: si todo coincide, seguridad confirma y su pantalla se pone verde. Ahí pasás.',
          'Si te dice que no pasás, puede ser que esa entrada ya haya ingresado, que sea para otra puerta o que no sea de este evento.',
          'En ese caso andá a la mesa de acreditación con tu DNI: ahí lo resuelven.',
        ],
      },
      entrenador: {
        title: 'Si sos entrenador',
        summary: 'Tu entrada trae dos QR: uno para la puerta general y otro para la entrada en calor.',
        steps: [
          'Tu entrada de entrenador trae dos QR de la misma compra: Entrenador y Espectador. Arriba elegís cuál mostrar; debajo dice qué abre cada uno.',
          'En la puerta general mostrá el QR Espectador.',
          'En la entrada en calor mostrá el QR ENTRENADOR: la ficha de seguridad dice Entrada en calor: Sí.',
          'Si en la entrada en calor mostrás el de Espectador, no pasás: te piden el ENTRENADOR.',
          'Si tu entrada es de un día, el primer ingreso con cualquiera de los dos fija ese día para ambos.',
        ],
      },
      cronograma: {
        title: 'Tandas y horarios',
        summary: 'Cuándo compite cada tanda y en qué tablado.',
        steps: [
          'Cuando la organización publica el cronograma, aparece en la página del torneo.',
          'Elegí el día y, si hay más de un tablado, filtrá por tablado.',
          'Cada tanda muestra su hora, el pesaje, cuántos atletas compiten y en qué categorías y pesos.',
          'El cronograma no lista nombres: para ver a alguien, buscá su categoría y su peso.',
          'Los horarios se pueden correr durante el día: llegá antes de la tanda que querés ver.',
        ],
      },
      sinSenal: {
        title: 'Sin señal o en papel',
        summary: 'El PDF de tu entrada y el pase de un día.',
        steps: [
          '«Descargar PDF» guarda tu entrada con el mismo QR: sirve en el teléfono sin señal o impresa.',
          'Si compraste para otras personas, cada una tiene su PDF: «Compartir» se lo manda.',
          'Si tu entrada es de un día a elegir, podés cambiar el día hasta la fecha que indica. Si no elegís, lo fija tu primer ingreso.',
        ],
      },
    },
  },
  athleteGuide: {
    eyebrow: 'Antes del torneo',
    title: 'Cómo entrar a competir',
    lead: 'Videos cortos y sin sonido: cómo mostrar tu QR, qué ve seguridad, qué hacer si no se lee, la entrada en calor y qué pasa sin señal.',
    chaptersAria: 'Videos sobre tu ingreso al torneo',
    allDone: 'Listo: ya los viste todos.',
    chapters: {
      comoFunciona: {
        title: 'Cómo funciona',
        summary: 'Tu credencial en medio minuto: un QR, dos puertas y los respaldos.',
        steps: [
          'Tu credencial está en Mi cuenta → Credencial: un solo QR para todos tus torneos.',
          'Es personal: seguridad coteja tu cara con la foto de tu perfil. Tenela al día.',
          'Sirve en la puerta general y, el día que competís, en la entrada en calor.',
          'Solo el puesto de seguridad registra tu ingreso. Si escaneás el QR con la cámara de tu teléfono, no se gasta.',
          'En su pantalla, azul es que están cotejando tu ficha y verde que pasaste.',
          'Si el QR no se lee, dictá tu código de puerta. Ante cualquier duda, andá a la mesa de acreditación con tu DNI.',
        ],
      },
      mostrar: {
        title: 'Tu QR en la puerta',
        summary: 'Un solo QR para tus torneos, en vivo desde tu cuenta.',
        steps: [
          'En Mi cuenta → Credencial, tocá «Mostrar en la puerta»: tu QR queda grande y solo.',
          'Debajo dice «En vivo» con la hora corriendo: así seguridad sabe que no es una captura.',
          'Junto al QR está tu competencia: torneo, división, categoría, peso y tanda.',
          'Subí el brillo al máximo y acercá el teléfono al lector.',
        ],
      },
      seguridad: {
        title: 'Qué ve seguridad',
        summary: 'Tu ficha con foto: cotejan tu cara antes de dejarte pasar.',
        steps: [
          'Seguridad escanea tu QR y le aparece tu ficha de competidor.',
          'Ve tu foto, tu nombre, tu categoría y división, y si ese día podés pasar a la entrada en calor.',
          'Mira tu cara: tiene que ser la de la foto de tu perfil.',
          'Si coincide, confirma: su pantalla se pone verde y pasás.',
        ],
      },
      codigo: {
        title: 'Si el QR no se lee',
        summary: 'Dictá tu código de puerta: 6 letras y números.',
        steps: [
          'Debajo del QR está tu código de puerta: 6 letras y números, por ejemplo N7H-4RC.',
          'Si el lector no toma el QR, dictáselo a seguridad: lo escribe a mano.',
          'Le aparece la misma ficha que con el QR, con tu foto.',
          'El número de socio y el DNI no abren el puesto: sin QR ni código, andá a la mesa de acreditación.',
        ],
      },
      calor: {
        title: 'Entrada en calor',
        summary: 'Tiene su propio control y abre el día que competís.',
        steps: [
          'La entrada en calor tiene su propio puesto de seguridad.',
          'Tu ficha muestra la línea Entrada en calor: dice Sí el día que competís.',
          'Si dice No, ese día no pasás a la entrada en calor. La puerta general sigue abierta para vos.',
          'Tu entrenador entra con el QR ENTRENADOR de su entrada, no con el tuyo.',
        ],
      },
      sinSenal: {
        title: 'Sin señal',
        summary: 'Una copia en el teléfono, un PDF o una imagen.',
        steps: [
          'Antes de salir, abrí tu credencial con señal: el teléfono guarda una copia del QR y del código para mostrarlos sin conexión.',
          'La copia dura 14 días y se borra si cerrás sesión.',
          'También podés descargarla en PDF o como imagen, para imprimirla o tenerla en la galería.',
          'Si hay señal, mostrá el QR en vivo: con una captura o un papel, seguridad puede pedirte que abras tu cuenta.',
        ],
      },
      noPasa: {
        title: 'Si no te dejan pasar',
        summary: 'Qué revisar antes de ir y adónde ir si algo falla.',
        steps: [
          'En «Tus accesos», cada torneo dice si estás habilitado para entrar.',
          'Si dice «Falta la afiliación» o «Pago pendiente», completalo antes del torneo: sin eso la puerta no te deja pasar.',
          'Tu QR abre la puerta solo en las fechas del torneo.',
          'Ante cualquier problema en la puerta, andá a la mesa de acreditación con tu DNI.',
        ],
      },
    },
  },
}
