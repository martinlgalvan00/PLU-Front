# Reglas de negocio — PLU ARG

## Fuente de verdad

- **Eventos, atletas, afiliaciones, inscripciones y entradas:** Supabase detrás de la API Express.
- **Usuarios y roles del staff:** Prisma; atletas usan una sesión opaca HTTP-only independiente.
  Un staff puede además abrir modo atleta (mismo email) vía `POST /api/auth/athlete-session`
  sin perder la cookie del panel.
- **Pagos:** Mercado Pago confirma el evento; el sistema decide qué activar.
- **Resultados:** LiftingCast durante el evento; el sistema normaliza y exporta.

## Landings públicas de evento

Las landings no son un CMS ni un page builder. El layout vive en código con dos
plantillas (`meet` = ficha del calendario, `editorial` = landing larga tipo
Pitbull) y el staff elige plantilla + completa slots acotados en
`events.rules.landing`. También elige un `themeId` de acento
(`plu-default` | `night-steel` | `ember` | `clean-light`) que remapea tokens de
marca en el root de la landing — sin CSS libre ni colores fuera de la paleta.
El hero se sincroniza con `publicCopy` para no romper fichas e inscripción
existentes. FAQ (hasta 3 pares pregunta/respuesta) y SEO (`metaTitle` /
`metaDescription`) son opcionales: vacíos no pisan el i18n del sitio.
`rules.publicSurface` controla qué bloques se muestran (calendario, pesajes,
transmisión, FAQ, experiencia, categorías, lugar, entradas, countdown). El
guardado usa `staff_merge_event_landing` (merge JSON, no upsert del evento
completo). Sin fila `landing`, el default es `meet` + `plu-default`; el slug
histórico `pitbull-classic-2026` cae a `editorial` por compatibilidad.

`landing.publicVisible` (switch "mostrar la página") y `landing.phase`
(`coming_soon` = "en preparación", `published`) gobiernan la landing
`submission`: con el switch apagado el público ve el cartel de construcción
(la inscripción abierta sigue disponible). Con el switch encendido, `coming_soon`
muestra la landing propia en preparación y `published` la landing completa.
`phase` arranca en `coming_soon`. El servidor y el cliente filtran catálogo y
destacados sobre el evento mapeado, que trae `landing` y no `rules`.

**Formulario de Google.** `rules.externalForm = { url, label }` (RPC
`staff_merge_event_external_form`, que corre después del upsert igual que
`publicSurface`). Solo `https` y dominios de Google Forms (`forms.gle`,
`docs.google.com/forms`, `forms.google.com`): la URL termina en un link público y
en un QR impreso. La misma regla vive en `src/lib/eventExternalForm.js` (API y
panel) y en la RPC. El editor muestra el QR descargable; el sitio público (ficha
`meet` y landing Submission) muestra botón + QR. Vacío quita el formulario.

## Operación admin por evento

Los filtros de inscripciones y ventas de entradas del panel usan el **slug**
del evento como identidad estable (no el título). El workspace del meet incluye
padrón de inscripciones, triage de pagos y KPIs operativos. Las cuentas
`organizador_evento` operan solo sus meets con grant en `UserEventAccess`.

## Estados

### Atleta

`pre_registrado` → `registrado` → `afiliado_activo` → `afiliado_vencido` | `bloqueado`

### Afiliación

`pendiente_pago` → `activa` → `vencida` | `cancelada` | `reembolsada`

### Documentos de afiliación

Para **pagar afiliación** (alta o renovación) y para el **combo** afiliación+inscripción
el atleta tiene que tener cargados en Storage el frente y el dorso del DNI por
separado. Cualquier cuenta de atleta, con o sin afiliación, puede cargar su
propio legajo desde Datos personales. Puede elegir cámara, galería o PDF.
El navegador comprueba la cabecera si el teléfono omite el tipo o la extensión.
Si falla la subida en el perfil, se puede reintentar desde la misma vista previa.
Quien tenga menos de 18 años también debe cargar la autorización del tutor. El certificado
médico se puede subir y no bloquea el pago. No hay cola de aprobación: alcanza
con subirlos. Los archivos no van a Postgres; solo se guarda el path. El frontend
nunca confirma pagos: el cobro sigue en Mercado Pago o validación manual.

En el flujo de afiliación, antes de los documentos y del pago, la ficha tiene que tener nombre, documento,
fecha de nacimiento, sexo, teléfono, país, provincia y ciudad. La afiliación es
a partir de los 14 años. Categoría, peso, gimnasio y contacto de emergencia no
bloquean este cobro. Si falta algo, la API responde 422
`ATHLETE_MEMBERSHIP_DATA_INCOMPLETE` y Afiliación muestra el formulario. Se
guarda con `PATCH /api/athletes/me/membership-file`, sin tocar la ficha
competitiva. Al guardarla, si todavía falta un archivo obligatorio, Afiliación nombra
ese archivo (el DNI, la autorización del tutor, o los dos) y baja hasta esa
carga. Si el legajo ya está y el checkout está abierto, avisa que ya se puede
pagar y baja hasta el cobro.

El aviso de la cuenta muestra un solo próximo paso: el correo si falta
confirmarlo, si no la ficha, y si la ficha ya está el archivo que falte. La marca del menú
abre Afiliación, igual que el aviso del DNI y el del torneo, aunque la persona
ya esté afiliada. Datos personales permite gestionar esos mismos archivos. El aviso de un torneo
que pide afiliación espera a que ese paso no esté tapando el cobro.

En una inscripción el cargador sigue en el checkout, porque la persona ya está
pagando. Si ese cobro fue rechazado con 422 `ATHLETE_DOCUMENTS_INCOMPLETE` y
después la cuenta tiene el legajo completo, el botón de pagar se habilita solo.
El rechazo solo mantiene el cargador mientras la sesión todavía no trajo la
lista de archivos.

Cuentas existentes al momento del feature quedan `documents_grandfathered`: pueden
seguir inscribiéndose a eventos sin el pack, pero el próximo pago de afiliación
sí lo exige. Las cuentas nuevas no pueden inscribirse ni pagar afiliación sin el
legajo.

Quien ya tiene afiliación vigente, programada o vencida puede completar o
reemplazar ese legajo desde Afiliación sin volver a pagar. Si el legajo ya
está completo, queda cerrado: la foto no se descarga hasta que elige verla o
reemplazarla. En el checkout, la vista previa cambia de dirección al reemplazar
y no vuelve a bajar el archivo mientras no cambie. Un archivo faltante
no corta la afiliación que ya cubre hoy. El aviso distingue a quien todavía
no está afiliado (“Falta el DNI para afiliarte”) de quien ya tiene cobertura
(“Falta el DNI en tu legajo”: la afiliación sigue vigente). Si el frente y el
dorso ya están y la persona es menor, el aviso dice que falta la autorización
del tutor, no el DNI. El legajo admite imágenes de hasta 200 MB y
PDF de hasta 100 MB de origen. El navegador comprime las imágenes y procesa los
PDF mayores a 400 KB de hasta 12 páginas. Una página puede quedar como imagen
y varias se guardan en un PDF aplanado. El límite final de cada archivo del
legajo es de 400 KB. La foto de perfil admite imágenes y tiene un límite final de 1 MB.

Al subir el último archivo obligatorio con el checkout abierto, Afiliación
avisa “Ya podés pagar la afiliación.” y baja hasta el cobro. Si el checkout
está cerrado, el DNI se pide igual y el pago queda anunciado como próximo.

La constancia de afiliación se emite solo si la afiliación está vigente hoy,
en el día de Argentina. Quien está vigente la pide debajo de la card: la card
es para compartir y la constancia se imprime desde el navegador.
`GET /api/athletes/me/membership-certificate` devuelve nombre, documento, número
de socio, vigencia y la URL del QR que el atleta ya tiene. No crea otro token.
Cada emisión queda en `domain_audit_logs` con la acción
`membership_certificate.issued`. La consulta pública de ese QR no muestra el
documento.

### Remera sin cargo

Toda afiliación `activa` sin vencer (vigente o programada, sin importar cómo se
activó) da derecho a **una remera sin cargo por atleta y temporada**.
Las cuentas bloqueadas quedan afuera. Talles: XS, S, M, L,
XL, XXL, 3XL y 4XL (`shared/membershipShirt.js`).

- La temporada es el año en que empieza cada período cubierto. La renovación
  automática y la reactivación manual extienden la misma fila de `memberships`,
  así que cada ciclo pago nuevo en otro año habilita otra remera.
- El afiliado elige y cambia el talle en Mi cuenta > Afiliación hasta que se
  entrega. Es opcional y no frena el pago ni la inscripción.
- Quien tiene derecho y no eligió talle ve un aviso en la campana, el menú del
  celular y el inicio de la cuenta. Se calcula solo y se va al elegir. El mail es
  aparte y opt-in (`MEMBERSHIP_SHIRT_NOTICE_JOB_ENABLED=true`), en tandas por hora
  (`MEMBERSHIP_SHIRT_NOTICE_BATCH_SIZE`, 10).
- Son **hasta tres mails por atleta y temporada**: el aviso, un recordatorio a
  los 7 días y el último a los 21. Se cortan al elegir el talle o si el mail
  rebota. Con dos temporadas sin talle se avisa una por vez, con 30 días entre
  medio. La cuenta vive en `membership_shirt_reminders`, porque el registro de
  mails se purga.
- Desde el panel, `admin.memberships.write` puede avisar a todos o a una persona
  sin esperar la fecha. Adelanta el próximo mail de la serie: suma al tope de
  tres y pide 48 horas desde el anterior.
- En Personas > Afiliaciones > Remeras, `admin.memberships.read` ve el padrón y
  los totales por talle (DNI y gimnasio solo con `admin.athletes.read`);
  `admin.memberships.write` corrige talles y marca o
  deshace entregas; exportar exige además `admin.exports.admin`.
- Una remera pedida a tiempo se puede entregar aunque la afiliación venza
  después. Si la afiliación se cancela o se reembolsa, sale del padrón salvo que
  ya se haya entregado. Un período ya cumplido se conserva cuando lo que se
  reembolsa o cancela es una renovación posterior de la misma fila, y también
  cuando se reactiva a mano una fila sin ciclos pagos.
- El panel abre en la temporada del año en curso si tiene afiliados vigentes.
  La opción "Todas" junta las temporadas para buscar, sumar totales y exportar,
  con una fila por atleta y temporada.
- Los datos viven en `membership_shirts` y solo se acceden por RPC desde la API.
  Cada cambio, entrega y exportación queda en `domain_audit_logs`. El talle no
  aparece en la consulta pública del QR.

### Inscripción

`borrador` → `pendiente_pago` → `pagada` → `confirmada` | `observada` | `cancelada`

Cancelar o confirmar a mano una inscripción cierra, en el mismo paso, su cobro de transferencia si sigue abierto, no tiene comprobante y no hay un intento de pago en curso. Ese cambio pasa por una sola función, la de cinco argumentos. La orden queda `cancelado`: al cancelar, como baja del staff; al confirmar, como resuelta por otra vía, sin acreditar ese canal. Una orden de Mercado Pago, un combo, una transferencia con comprobante o una inscripción observada no se cierran así: el comprobante lo sigue revisando Finanzas, y un pago aprobado no confirma una inscripción observada.

### Pago

`creado` → `pendiente` → `aprobado` | `rechazado` | `cancelado` | `reembolsado`

## Divisiones y modalidades de una inscripción

Una inscripción sigue siendo **una fila por atleta y evento** (check-in, grilla y
cupo dependen de `unique (event_id, athlete_id)`); competir en dos divisiones no
abre una segunda fila.

- **División de edad + Open.** Todos pueden anotarse en Open; el resto depende de
  la edad al día del evento (PLU §1.3). Se puede competir en las dos:
  `division` es la que paga el **100%** (la de la franja de edad, u Open si es la
  única) y `secondary_division` (siempre `Open`) paga el **50%**. Quien ya está en
  Open por edad no tiene segunda división.
- **Precio.** `priceRegistrationSelection` (`shared/registrationSelection.js`),
  por categoría: base + 50% si suma Open + 50% por cada modalidad extra, todos
  sobre la base (se suman, no se componen); en Submission se repite por cada
  categoría. Aplica sobre cada precio —lista y manual— y la ruta lo manda como
  `defaultPrice` / `manualPrice`; la base lo fija en la misma transacción que crea
  la orden. Wise suma los recargos sobre su importe en USD. El combo suma los
  recargos cotizados sobre la inscripción suelta. Un cupón porcentual se calcula
  sobre el total con recargos; un cupón de **precio fijo** cobra su precio fijo
  (no suma recargos).
  Ejemplo con base $100.000: Junior + Full Power = $100.000; + Open = $150.000;
  - Open + Banco = $200.000; Full Power + Banco + Sentadilla = $200.000.
- **Modalidad** (`modalities`): `full_power` (marcada por defecto en el
  checkout), `push_pull`, `squat`, `bench`, `deadlift` (especialistas), en
  cualquier combinación. **La primera va incluida y cada una más suma el 50%**
  (decisión de oct 2026; antes no tenía recargo). Solo se rechaza lo
  redundante: Push-Pull ya incluye banco y peso muerto. Sin el campo, la API
  responde 422 `MODALITY_REQUIRED`. «Categoría de competencia» es el
  equipamiento (Raw, Single-Ply…); «Modalidad», lo que levanta.
- **Qué ofrece cada evento.** `rules.offering = { categories?, divisions?, modalities? }`
  (RPC `staff_merge_event_offering`, después del upsert; el panel lo edita en
  Datos → «Qué se compite»). Ausente = ofrece todo, así los eventos existentes no
  cambian y lo nuevo del catálogo se ofrece por defecto; solo se guardan las
  listas que restringen algo. Open no se puede apagar. El formulario de
  inscripción solo lista lo que el evento ofrece y la API rechaza lo demás
  (`OFFERING_*_UNAVAILABLE`, 422). Si la división por edad del atleta no se
  ofrece, queda solo Open.
- **Máximo total.** Cada inscripción nueva declara un solo número, entre 10 y
  2.000 kg: el máximo en competencia, o el máximo entrenando si es el primer
  torneo (`is_first_meet`). Queda en la inscripción (para tandas y planilla) y
  se copia al perfil sin borrar el otro total. Las inscripciones anteriores
  quedan en null. La planilla puede corregir «Primer torneo» y «Máximo total».
- **Dónde se valida.** La API es la autoridad (`DIVISION_AGE_MISMATCH`,
  `MODALITY_*`, 422); el formulario solo previsualiza.
- **Exportaciones.** El export admin agrega `segunda_division` y `modalidades`.
  El export de lifters (LiftingCast) no cambió: no se sabe cómo espera
  LiftingCast un atleta en dos divisiones.

## Precios

### Política vigente sobre códigos

Los códigos sólo pueden aplicar descuentos porcentuales o precios fijos. Queda
prohibido crear, activar, canjear, comprar o mostrar una oferta exclusiva
generada mediante un código. Las filas históricas `kind='offer'` y
`kind='access'` se conservan únicamente para auditoría: se desactivan y no se
incluyen en catálogos, cuentas, checkouts ni paneles.

Los planes de afiliación se leen de `membership_plans`. Cada cambio económico
publica una fila versionada (`family_code`, `version`, `effective_from` y
`retired_at`); nunca modifica el monto de una versión usada por una orden o
vinculada a Mercado Pago.

La inscripción se cotiza desde `events.price`, y las entradas desde el catálogo
del evento y `rules.ticketPricing`. El editor del torneo sólo administra el
precio propio de inscripción. Las afiliaciones y las ofertas conjuntas se
administran desde **Tarifas**, para evitar dos valores distintos para el mismo
concepto. El frontend nunca puede enviar el monto autoritativo de una orden.

Una oferta conjunta —afiliación + inscripción— **se configura dentro de su código**
(`discount_codes`: `membership_plan_id` + `fixed_price` + `event_id`). No hay una
segunda pantalla ni un objeto aparte que haya que cargar antes: el código es la
oferta. `event_combo_offers` sobrevive como historia de las órdenes que se
cobraron con esos precios y su escritura está revocada desde 20260914100000; el
checkout la sigue leyendo cuando una orden vieja la referencia.
La compra se crea con `create_membership_registration_combo_order`: bajo una
misma transacción bloquea atleta, evento, oferta —si existe— y plan; reserva el cupo; crea
una sola `athlete_payment_order` con `concept=combo`; y vincula a esa orden la
afiliación y la inscripción. El precio, la moneda y el plan siempre se releen
del catálogo en PostgreSQL y nunca llegan como datos autoritativos del browser.
Su activación y ventana son independientes por evento. La compra del combo (y
cualquier otro checkout de pago) exige que "Cobros generales" esté habilitado
en el panel (Administración > Acceso y habilitación), que abre por defecto y
cubre afiliación, inscripción, entradas y suscripciones con un solo
interruptor — reemplaza a la variable de entorno `PAID_CHECKOUT_ENABLED`, que
queda en el código sólo como freno de emergencia si Supabase no respondiera.
El combo además exige "Afiliaciones" **y** "Inscripciones" habilitadas, cada
una con su propio interruptor. La fecha **Abre la inscripción** del panel
(`registration_opens_at`) alimenta el countdown, no el cobro. La
administración del catálogo económico conserva su política de escritura
separada.

Una oferta conjunta es siempre **secreta**: se reparte como código
(`audience='code'`), no aparece en ninguna landing ni dashboard hasta que el
atleta lo canjea, y el canje abre su ficha privada en Mi cuenta. El checkout
vuelve a validar precio, alcance, cupo y ventana en el servidor. Ya no existe un
paquete "público" ni uno "privado": esos eran estados de visibilidad del combo
como objeto, y el objeto dejó de configurarse. Un combo histórico marcado privado
sigue pausando los códigos secretos que lo referencian.

El panel ofrece **tres tipos de código**, y son los tres únicos: descuento por
porcentaje (`kind='percent'`), precio fijo promocional (`fixed_price`) y combo u
oferta (`offer`) —el paquete de afiliación + inscripción con su propio importe—.
El tercero exige evento, afiliación empaquetada e importe: es todo su contrato.
`kind='access'` —la oferta sin precio propio, que cobraba el del combo— ya no se
puede crear ni viaja en el contrato de la API; las filas históricas siguen siendo
válidas y, editadas desde el panel, se guardan como `offer`.

Un `fixed_price` es el **importe final exacto**, no un descuento aproximado ni un
tope. Si una afiliación o inscripción cuesta $92.500 y el código fija $85.000,
preview, orden, redención y medio manual deben conservar $85.000; nunca se resta
un peso para forzar que el código parezca un descuento. El precio por canal
manual (`fixed_price_manual`) tiene el mismo contrato de exactitud.

Una **oferta exclusiva** es un `discount_codes` con `kind='offer'`: un código
secreto que no descuenta sino que vende el paquete de afiliación + inscripción a
su propio precio. Exige `applies_to='combo'`, `audience='code'`, `event_id` (a
qué inscripción aplica), `membership_plan_id` (qué afiliación empaqueta) y un
`fixed_price` menor a lo que ese atleta pagaría sin el código: el precio del
combo si el evento tiene uno encendido, o la suma del plan más la inscripción si
no lo tiene.

**No hay nada que cargar antes de crear una oferta.** El código se sostiene solo:
trae su paquete, su precio y su ventana. El checkout resuelve el paquete con la
llave que el atleta ya canjeó (`discount_code_unlocks`), crea la orden al precio
de lista y el código la baja al importe pactado —la orden nunca nace por debajo
del catálogo sin un código que la baje—. Borrar la afiliación que una oferta
empaqueta queda bloqueado mientras esa oferta exista.

El alcance por inscripción (`discount_codes.event_id`, opcional para el resto de
las modalidades) se verifica en el canje contra el evento **real** de la orden
—vía `event_registrations.payment_order_id`—, no contra el slug que envía el
browser. Una promoción pública no puede tener alcance de evento: el resolver de
promo pública no recibe el evento y podría impedir que se aplique cualquier otra.

Canjear el código y comprar con él son dos hechos distintos.
`discount_code_unlocks` registra que un atleta tiene la llave: no consume cupo,
no lleva importe y no entra en los reportes de Finanzas. `discount_code_redemptions`
sigue siendo el registro contable y es lo que consume `max_redemptions`, escrito
recién dentro de la transacción que crea la orden. El unlock es lo que sostiene la
ficha **Oferta exclusiva** de Mi cuenta entre sesiones y dispositivos. El canje
se ofrece dentro del checkout de **Afiliación** o **Inscripción**, donde además
puede recalcular el precio. Calendario, ficha del evento, Pitbull Classic y
Entradas no muestran un formulario de canje.
**No hay página pública de canje.** Un código no se abre desde ninguna URL propia:
se tipea —o se escanea con el botón de cámara del mismo campo— dentro del checkout
que lo va a cobrar, y el campo nace plegado detrás de "Tengo un código". Desde ahí
el resolvedor manda a donde corresponda: aplica el descuento si el código es del
concepto que se está pagando, desbloquea la oferta secreta y salta a su pestaña, o
abre el checkout del torneo cuando pertenece a una inscripción. El QR que reparte
Precios codifica el código pelado, porque su destino es ese botón de escaneo. Luego de confirmarlo, la interfaz muestra qué habilitó y abre el
checkout o la pestaña privada correspondiente. Conocer el código no vuelve
pública la oferta en ningún catálogo.

La ficha **Oferta exclusiva** es transitoria: se muestra sólo mientras el
atleta pueda iniciar la compra o retomar una orden que todavía requiere una
acción. Desaparece cuando Finanzas aprueba la orden. Si una orden manual tiene
`financing_allowed = true`, desaparece apenas la declaración de transferencia
otorga provisionalmente afiliación e inscripción; la deuda y su validación
continúan visibles en Pagos, mientras los derechos se consultan en Afiliación y
Torneos. Una transferencia sin FIAR puede conservar la ficha durante la espera
de validación, pero deja de mostrarla cuando la orden se acredita.

La experiencia promocional se modela como campaña: `promotion_campaigns`
define nombre, visibilidad y destino; `promotion_campaign_benefits` describe el
beneficio; y `discount_codes` conserva la llave y el contrato económico que se
valida al crear la orden. `athlete_redeem_promotion_code` es el resolvedor
universal para Afiliación, Inscripción, Evento, Entradas y enlaces `/canjear`.
Puede desbloquear una ficha o preparar un código para el checkout, pero nunca
confirma pagos ni consume cupo. El cupo se consume sólo al crear la orden.

Un código con exactamente un email invitado se considera **personal**. El
enlace y el QR no contienen privilegios adicionales: sólo transportan el código
y el backend vuelve a validar atleta, vigencia, cupo, evento y audiencia.

Cada atleta tiene un único `credential_token` estable. Pagar un combo no crea
otro QR ni modifica el anterior: la consulta de credencial resuelve en tiempo
real la afiliación activa y todas las inscripciones visibles. Con contexto de
evento debe devolver la inscripción de ese torneo y ambos derechos tienen que
habilitar el check-in cuando el evento exige afiliación. Un ticket de público
general no comparte este token y mantiene su QR opaco ligado al evento.

El QR identifica; no habilita ni muestra datos. La consulta pública que abre
el QR (sin sesión) devuelve nombre, afiliación e inscripciones, y nunca DNI,
fecha de nacimiento, foto ni el puesto de un ingreso. Sólo acepta el token: con
un número de socio responde "no encontrada", porque es correlativo y permitía
recorrer el padrón. Quien coteja identidad es la puerta, por la vía de staff, y
sólo de quien tiene inscripción en el evento del puesto. La tarjeta para redes
de un atleta no lleva QR. Si el QR se filtró, el atleta lo regenera desde Mi QR
("Regenerar QR", `POST /api/athletes/me/credential/rotate`): el token anterior
y el QR legado de sus afiliaciones dejan de abrir la credencial y la puerta, y
la rotación queda en la auditoría como acción del atleta. La vigencia de la
afiliación se cuenta en días de Argentina (`plu_private.argentina_today()`).

Cada tipo de entrada puede definir un título comercial y una descripción breve,
pero un tipo activo y pago sólo se vende si tiene al menos una jornada asignada.
El QR es una credencial unívoca que identifica la entrada: no contiene ni es
dueño de sus fechas. La política de acceso pertenece al tipo de entrada y se
resuelve al escanearla:

- **Jornadas asignadas** (predeterminado): empieza a las 00:00 de la primera
  jornada, hora de Argentina, y vence al comenzar el día posterior a la última.
- **Ventana fija**: habilita y deshabilita exactamente en las fechas y horas
  configuradas.
- **Duración desde acreditación**: el tipo define la duración en minutos,
  horas o días (por ejemplo, 12 horas o 2 días) y cada entrada sólo conserva
  el instante en que su derecho fue acreditado.

La regla de consumo también pertenece al tipo: puede ser **un ingreso total**
en cualquiera de sus jornadas o **un ingreso por jornada asignada**. En ambos
casos se conserva la misma credencial QR; no se emite un QR distinto por fecha.

Un tipo puede emitir **varias credenciales por compra** (Espectador + ENTRENADOR):
son una sola entrada, agrupada por `bundle_id`. En un pase de 1 día a elección,
el primer ingreso de **cualquiera** de los QRs fija el día de **todos**; ese día
cada QR entra una vez en su puesto y al día siguiente no entra ninguno. Elegir o
cambiar el día mueve el juego entero. Ver [`TICKET_MULTI_QR.md`](./TICKET_MULTI_QR.md).

Ver el pase y entrar por la puerta son dos relojes. Cada evento define
`ticket_reveal_lead_minutes` (24 horas por defecto, 0 para mostrar el QR al
acreditar). El comprador ve el QR y el código de puerta recién en
`valid_from` menos esa anticipación. Hasta entonces la API pública, Mis
entradas y el mail de confirmación no entregan ni el token ni el código. El
mail con el PNG sale cuando la ventana abre. La puerta no se adelanta: el
scan sigue exigiendo `valid_from` / `valid_until`. El panel y Seguridad ven
el QR siempre. La credencial de atleta no usa esta reserva.

El límite superior siempre es exclusivo. Los cambios de política se aplican al
tipo de entrada y se reflejan al próximo escaneo; la auditoría conserva la
ventana efectiva y la jornada de cada ingreso. La duración relativa se cuenta
desde la acreditación —no desde el escaneo que la consume—.
Tanto el check-in online como la allowlist offline deben rechazar una entrada
todavía no vigente o vencida.

En puerta, Seguridad ve un reloj operativo calculado sobre ese mismo snapshot:
avisa cuando faltan 15 minutos o menos, actualiza cada segundo y muestra tanto
“vence en …” como “venció hace …”. Es informativo, nunca una gracia: al llegar
al `valid_until` exclusivo, incluso si pasó sólo un minuto, el ingreso queda
bloqueado en cliente y servidor. Cada intento guarda en la telemetría de puerta
el estado temporal calculado por el servidor (ventana, restante o tiempo desde
el vencimiento), sin QR crudo ni DNI.

Los planes con `collection_mode=recurring` representan afiliación automática
por Mercado Pago. Con `APP_PRODUCTION=true` no se publican en `/api/payments/plans`
y Express rechaza tanto la creación de su orden como el procesamiento de la
suscripción con `FEATURE_COMING_SOON`.

## Roles

El acceso del staff se resuelve con un RBAC jerárquico de cuatro roles base
protegidos y roles operativos personalizados. Cada usuario conserva un rol base
por compatibilidad y referencia un
`AccessRole`, cuya matriz de `AccessPermission` es la fuente autoritativa para
API y panel.

| Jerarquía | Rol           | Alcance predeterminado                                                         |
| --------- | ------------- | ------------------------------------------------------------------------------ |
| 1         | Super Admin   | Acceso total y protegido; supervisa toda la jerarquía                          |
| 2         | Administrador | Acceso total y protegido; administra PLU y Seguridad                           |
| 3         | PLU           | Representación de la federación; lectura operativa y exportación institucional |
| 4         | Seguridad     | Escáner en vivo del evento y puesto asignados                                  |

Reglas:

- Super Admin, Administrador, PLU y los roles personalizados de staff pueden
  operar también como atleta con el mismo email:
  `POST /api/auth/athlete-session` crea o reclama el perfil en `athletes`, emite
  `plu_athlete_session` y **no** revoca `plu_session`. Así el staff puede
  afiliarse e inscribirse sin una segunda cuenta. El cobro sigue las mismas
  reglas que cualquier atleta (perfil competitivo completo para inscripción,
  email verificado, etc.).
- Los permisos son capacidades explícitas por módulo y acción (`read`, `write`,
  `approve`, `execute`); no se deducen en el frontend.
- Los cuatro roles base no se eliminan ni cambian de jerarquía. Super Admin y
  Administrador pueden crear roles operativos personalizados, que nacen sin
  permisos y usan `operador_plu_arg` como rol base compatible.
- Super Admin y Administrador tienen acceso total; sus matrices no se pueden
  reducir ni modificar desde el panel.
- Super Admin y Administrador pueden otorgar o remover permisos de PLU,
  Seguridad y roles personalizados. Un permiso de escritura, aprobación o
  ejecución exige también la lectura del mismo módulo cuando esa capacidad
  existe.
- Administrador puede crear usuarios y asignar PLU o Seguridad. Super Admin
  también puede asignar Administrador; nadie puede asignar Super Admin.
- Nadie puede cambiar su propio rol ni modificar a otro Super Admin desde el
  panel.
- Sólo Super Admin puede eliminar cuentas de staff. No puede eliminar su propia
  cuenta ni otra cuenta Super Admin. La operación es atómica: borra perfil,
  sesiones, identidades, preferencias y membresías organizativas; las
  referencias históricas conservadas quedan anonimizadas, y se registra la
  acción en auditoría.
- Ningún rol operativo —PLU, Seguridad o personalizado— puede recibir
  `admin.users.write` ni `admin.roles.write`, aunque el resto de su matriz sea
  configurable.
- El portal de seguridad autoriza por `admin.checkin.execute`, no por nombre de
  rol. Super Admin, Administrador y cualquier rol global con ese permiso pueden
  operar cualquier evento. Una cuenta con evento asignado sólo puede operar ese
  evento, tanto en la interfaz como en la API.
- El rol de sistema **Organizador** (`organizador_evento`) es una cuenta por
  evento: su `AccessRole.scope = event` (con fallback legacy por clave) limita
  la operación a los grants de `UserEventAccess`. Al invitar o al pasar a ese
  rol, PLU debe autorizar al menos un evento en el mismo acto (desde Usuarios o
  desde el workspace del evento). Al ingresar, la cuenta entra a un shell
  exclusivo (sin menú global del admin). La API vuelve a validar el alcance con
  `eventScope`. El lote de cambio de rol no admite Organizador.
- El rol de sistema **Administrador de Seguridad** (`coordinador_seguridad`)
  también es por evento, con `baseRole` `operador_plu_arg` para no mezclarse
  con las cuentas de puerta. Puede leer sus eventos, armar el equipo y las
  zonas, ver quién compró y el QR, escanear, seguir los escaneos (tablero,
  informe y planilla: `admin.checkin.audit`) y dejar una vigencia individual
  para que el mismo QR siga abriendo (`admin.checkin.override`). **No toca
  plata** (decisión del 10/12/2026): no ve comprobantes ni habilita, rechaza,
  reabre o salda órdenes de entradas (`admin.tickets.enable` quedó afuera; eso
  es de Finanzas), no ve montos en el resumen ni cuentas de cobro. Tampoco
  cobra afiliaciones, inscripciones, tienda ni el libro de caja, no edita el evento y no
  administra usuarios globales. Las cuentas que da de alta siguen siendo
  `seguridad_plu_arg` atadas a ese evento. El lote de cambio de rol tampoco
  lo admite.
- La puerta (`seguridad_plu_arg`) registra el ingreso al escanear un QR con
  token o al ingresar el código corto de la entrada. La API responde con el
  veredicto y la hora del servidor. El puesto requiere conexión y opera sin
  padrones, búsqueda por DNI, historial de personas ni exportaciones.
  La coordinación del evento gestiona las órdenes y las excepciones de ingreso.
- El alta de puerta se hace en **Eventos → Seguridad → Equipo de puerta**,
  de a una persona o en lotes de hasta 50, en base al email (nombre y puesto
  opcionales). Se puede pegar una lista de correos y revisar las filas antes
  de confirmar. Al elegir el envío por email, la bienvenida incluye usuario,
  contraseña temporal, código de puerta y enlace directo al puesto.
  El panel distingue el correo aceptado por el proveedor de la entrega
  confirmada. Si el envío falla, la cuenta queda creada y se puede copiar el
  acceso o reenviarlo desde su fila.
- Reenviar comparte el enlace y el código. Si el código venció y el evento
  sigue abierto, genera uno vigente. La acción explícita **Reemplazar código y
  contraseña** crea credenciales nuevas y revoca las sesiones anteriores.
  Dar de baja también revoca el acceso. Si la invitación se abre con otra
  sesión en el navegador, el puesto pide confirmación antes de cambiar de
  cuenta.
- Los accesos de puerta vencen a las 00:00 de Argentina posteriores a la última
  jornada de `event_days`. Si el evento no tiene jornadas fechadas, se usa el
  día de `ends_at` o de `starts_at`. Un evento sin fechas conserva la baja
  manual. El cierre bloquea el login y corta los escaneos de sesiones abiertas
  sin depender del barrido de cuentas.
- **Puerta** y **Entrada en calor** son puestos asignables del equipo de
  Seguridad. El seguimiento de escaneos muestra la cuenta, el puesto,
  el momento, el resultado y el origen a la administración autorizada del
  evento (`admin.checkin.audit`) o del panel general.
- **Lista completa en PDF**, para staff autorizado, exporta las filas del
  evento disponibles en Control de acceso, sin aplicar la búsqueda ni los filtros. Incluye
  solamente los últimos cuatro caracteres del documento. **Equipo en PDF**
  incluye las cuentas, puestos y estados del evento. Ambos archivos
  excluyen credenciales y códigos. Guardar la lista sin conexión es una
  acción independiente de las exportaciones.
- La lista sin conexión del panel de staff no lleva tokens de atleta ni documentos en claro:
  viajan como huellas SHA-256 con sal del evento (`shared/doorPrivacy.js`) y
  el puesto compara contra la huella de lo que lee o tipea; del documento se
  muestran los últimos cuatro caracteres. Los tokens de entradas siguen en
  claro porque son del evento y la cola los necesita para sincronizar. La
  huella de un DNI es ofuscación, no secreto: lo que protege la lista es que
  se borra al perder la sesión y vence sola.
- Un ingreso sin conexión que se sincroniza otra jornada lo rechaza también
  el servidor (`PLU17`, `offlineScannedAt`) y queda para revisión.
- El escáner de Seguridad muestra «Ya ingresó» ante un ingreso previo
  (`PLU06`). El panel autorizado puede consultar la hora y el puesto.
- El PDF de ingreso del panel avisa si quedan ingresos en la cola local.
- Cada puesto de staff con acceso a la lista sincroniza únicamente los pendientes del evento que abrió.
  Al recuperar conexión, envía la cola y refresca la lista. Si vence la
  sesión, conserva los ingresos para reanudar después de iniciar sesión.
  Un ingreso offline de un competidor que se intenta sincronizar en otra
  jornada queda para revisión, sin registrarse como ingreso de ese día.
- Toda ruta sensible valida permisos en Express aunque la navegación no muestre
  el módulo.
- Si una matriz personalizada deja de coincidir con un rol base, no se emite un
  token Supabase privilegiado que pueda eludir la autorización de Express.

## Entrenadores y entrada en calor

Un atleta inscripto ingresa con su propia credencial (QR de afiliado) a la
puerta todos los días del torneo. La **entrada en calor** (zona
`athletes_coaches`) depende de quién entrena a quién, y eso sale de **dos
fuentes** (`20271204100000_competitor_coach_warmup`):

1. **Lo que declara el atleta.** A todo atleta con cuenta que no respondió le
   aparece un aviso en Mi cuenta (y un punto en la campana): "¿Quién es tu
   entrenador/a?". Responde ahí mismo, buscando una persona de la base, con un
   nombre escrito a mano o con "Me entreno solo/a". En el perfil el campo es
   obligatorio. Una línea con ícono de información avisa que **se valida en el
   pesaje de cada torneo**. Lo declarado **no habilita nada por sí solo**.

   **Obligatorio en toda inscripción a torneo** (desde 08/12/2026; antes era
   un interruptor por evento, `events.registration_asks_coach`, que quedó sin
   uso): el día de la competencia ese entrenador se habilita en la entrada en
   calor. La inscripción muestra la sección "Tu entrenador/a" antes del pago,
   prellenada con lo que ya declaró. Sin respuesta (persona, nombre de 2+
   letras o "Me entreno solo/a") el servidor no crea la orden
   (`422 COACH_REQUIRED`), también en el combo afiliación + inscripción. La
   alta manual por staff no lo exige (lo valida si viene). La respuesta se
   guarda en el perfil: es la misma fuente 1, no un dato aparte de la
   inscripción.

   **Quién aparece en el buscador** (`20280112120000_athlete_is_coach`): sólo
   quien activó **"Soy entrenador/a"** en Datos personales → Deportivo
   (`athletes.is_coach`, opt-in, arranca apagado para todos). Muestra nombre,
   equipo y ciudad; nunca DNI ni mail. Apagarlo no borra a quien ya lo eligió,
   y el nombre escrito a mano sigue sirviendo para quien no lo activó.

2. **Lo que valida el staff en el pesaje.** En Inscripciones → Pesaje, junto
   al peso, la pregunta "¿Quién es tu entrenador actual?" es obligatoria:
   hasta 3 personas o "Sin entrenador". Se busca en **toda la base** (no sólo
   inscriptos), sin importar tildes ni mayúsculas, por cualquier palabra del
   nombre y por parecido ("emma" encuentra "Emanuel"), tengan o no "Soy
   entrenador/a" activado (quien lo activó sube primero). Primero aparecen quienes
   más atletas nombran como entrenador. `%` y `_` se buscan como texto, no
   como comodines. Lo declarado se propone con un toque ("Confirmar"); si lo
   escribió a mano, se propone la persona con ese nombre sólo si hay **una
   sola** (con homónimos, el staff la busca). "Inscripción confirmada" junto a
   cada entrenador quiere decir exactamente eso: una inscripción pendiente o
   pagada sin confirmar no abre la entrada en calor y no se muestra así.
   Guardar el pesaje espera a que carguen los entrenadores. Cada respuesta
   queda en auditoría junto a lo declarado.

Quién entra a la entrada en calor:

- **Compite hoy** (su día de la grilla es hoy, hora de Argentina): entra.
- **Fue validado en el pesaje de este torneo como entrenador de alguien
  confirmado que compite hoy**, y además tiene su inscripción **confirmada** en el torneo: entra con
  su misma credencial. Si se inscribe después de la validación, también.
  Un entrenador validado que **no** está inscripto queda registrado, pero no
  tiene credencial del torneo para entrar.
- **Sin día asignado** en la grilla: se admite (no hay dato para negar).
- Si no, no abre la zona ("Hoy no compite ni entrena a nadie que compita
  hoy"). La puerta general no cambia.
- Sin respuesta del servidor (sin señal, o con señal pero el pedido caído) la
  entrada en calor **pide conexión**: no se encola un ingreso que después el
  servidor podría rechazar. La puerta general sí encola.

El ingreso a la entrada en calor es **uno por día y aparte del de la puerta**
(clave `warmup:event_day:AAAA-MM-DD`). La zona sale de la cuenta del escáner,
nunca del request. Sin conexión, la puerta no decide la entrada en calor de un
competidor: pide conexión. El buscador nunca devuelve DNI, mail ni teléfono.

## Cobros: borrar una orden que no se cobró

`staff_delete_athlete_payment_order` (permiso `admin.payments.approve`, motivo
obligatorio) da de baja una fila de Cobros. **Nunca** borra plata:

- `PLU31` orden cobrada/reembolsada, o combo financiado con derechos otorgados;
- `PLU32` comprobante adjunto (primero va a la papelera);
- `PLU33` pago declarado en una orden abierta;
- `PLU34` intento de pasarela en vuelo;
- `PLU35` movimientos en el libro de pagos o suscripción: queda como historial.

Una orden abierta se cancela antes (cupón devuelto, inscripción liberada) y recién
después se borra. Queda `payment_order.deleted` en la auditoría con quién, por qué
y una foto de la orden. Hoy cubre las órdenes de atleta (afiliación, inscripción,
combo); las de entradas y tienda no.

## Cobros: revisar una transferencia (cancelar, comprobante falso, anular)

Migración `20271212100000_transfer_review_actions`. Tres acciones sobre órdenes
`manual_link` de atleta, todas con motivo obligatorio (3–500 caracteres), RPC
`security definer` solo para `service_role`, auditoría en `domain_audit_logs`,
traza en `operational_event_logs` y aviso al atleta por el mismo email de rechazo:

- **Cancelar** (`staff_cancel_athlete_payment_order`, `admin.payments.approve`
  con alcance de evento): solo `creado`, `pendiente` o `validacion_manual`
  (`PLU31`) y sin intento de pasarela en vuelo (`PLU34`). Queda `cancelado` con
  `cancelled_by_staff`; cupón devuelto e inscripción cancelada, y se revocan los
  derechos de un combo financiado.
- **Marcar comprobante falso** (`staff_flag_athlete_payment_proof`, mismo
  permiso): solo `pendiente`/`validacion_manual` con archivo (`PLU31`/`PLU32`).
  Queda `cancelado` con `proof_flagged_fraudulent`, sin reintento sobre esa orden.
- **Anular una aprobación** (`staff_revoke_athlete_payment_approval`,
  `admin.payments.approve` **de toda la organización**, nunca de un organizador):
  solo `aprobado`. Corta con `PLU35` si la orden tiene movimientos en el libro
  de pagos (`athlete_payments`) y con `PLU36` si el torneo de una inscripción
  confirmada ya empezó: eso se corrige desde la inscripción. Cancela la
  inscripción y la afiliación que habilitó (no las de una renovación por
  `membership_order_targets`), devuelve al atleta a `registrado` si no le queda
  otra afiliación activa, y **no devuelve el código de descuento**. Puede marcar
  el comprobante como falso en el mismo paso.

**Huella del comprobante.** Al registrar un archivo se guarda su SHA-256 en
`payment_proof_files.content_sha256`; las subidas anteriores se calculan la
primera vez que alguien abre la revisión. El panel avisa si el mismo archivo
aparece en otra orden (de atleta, entradas o tienda) y si alguna ya estaba
marcada como falsa. Avisa, no bloquea: la decisión es de Finanzas.

**Checklist.** Aprobar una transferencia con archivo desde Cobros exige tildar
monto, cuenta destino y fecha; viaja como `reviewChecklist` en la traza. La
cuenta que se muestra es la configurada **hoy** para el cobro (perfil, evento o
variables de entorno), no una foto del momento de la orden.

**Orden de deploy:** migración antes que el código. Sin la migración, las rutas
nuevas devuelven 500 (`PGRST202`); la subida del comprobante sigue funcionando
porque la huella falla sin cortar el registro.

## Libro de caja

- Los ingresos de cobros de atletas y de entradas salen **solo** del ledger de
  pagos aprobados (`athlete_payments` / `ticket_payments`). El libro no los
  edita: se corrigen desde Cobros.
- Los asientos manuales (`financial_expenses` y `financial_incomes`) cubren lo
  que no pasa por un checkout: egresos, y ingresos como sponsors, donaciones o
  mostrador. Un ingreso manual **nunca confirma ni reemplaza un pago**.
- Alta, edición y baja de un asiento manual van por RPC `security definer` y
  quedan en `domain_audit_logs` (`finance.expense_*` / `finance.income_*`).
  Requieren `admin.payments.approve`; la lectura, `admin.payments.read`.
- Los días se cortan en **hora argentina** (UTC−3): un pago del 31 a las
  22:00 es del 31. El listado se lee paginado completo (no se queda en las
  primeras 1000 filas de PostgREST).
- **Monedas separadas**: el saldo, los totales y el desglose son en pesos;
  lo cobrado en otra moneda se muestra aparte y nunca se suma a los pesos.
- Los montos son **brutos**: no descuentan comisiones de Mercado Pago.
- Un **reembolso** (pago en `reembolsado`) es un egreso fechado cuando se
  reembolsó (`updated_at`); el ingreso original queda en su período.
- La **tienda** suma como ingreso las órdenes `aprobado`, por `approved_at`.
- Las **entradas aprobadas por el staff** (transferencia, efectivo, Wise) no
  dejan fila en `ticket_payments`: entran al libro por el monto de la orden,
  fechadas por su `ticket_order.approved` en `domain_audit_logs`. Cuentan solo
  si la orden sigue aprobada, cobró algo, no es invitación y no tiene ya un
  pago registrado. Una orden aprobada y después cancelada sale del libro.
- Cada cobro lleva su evento (inscripción, entrada o asiento imputado). El
  **cierre por evento** junta participación (inscripciones y entradas por
  estado), cobros, reembolsos, gastos por rubro y resultado, por moneda. Un
  combo (afiliación + inscripción) se cuenta entero en el evento: la orden es
  una sola y no se parte.
- Los rubros son texto libre normalizado (espacios); el panel sugiere los ya
  usados en cualquier período.

### Recuento en Cobros y Entradas

- Período (días en hora argentina sobre la **creación** de la orden), evento
  y concepto viajan a la base junto con estado y canal. Los totales
  (`withTotals`) suman el **filtro entero**, por estado y moneda, no las 200
  filas que se listan; la exportación (`all`) usa el mismo filtro sin ese
  tope (máximo 20.000 filas).

### Búsqueda e historial en el panel

- **Ctrl K** encuentra atletas también por código de afiliado (de cualquier
  año cargado en el panel) y busca pagos (atleta y entradas) en el servidor,
  desde 3 letras, solo para quien tiene `admin.payments.read` y la sección
  Pagos habilitada. Elegir un pago abre Pagos con esa orden.
- **Ficha del atleta, pestaña Pagos:** acreditado, por acreditar y
  reembolsado por moneda, de todas sus órdenes (lo suma la base con
  `athleteId`). La tabla sale del snapshot del panel, que trae las 500
  órdenes más recientes de la organización; si el atleta tiene más, la ficha
  lo dice.
- **Auditoría:** filtro de período (días en hora argentina sobre
  `created_at`) y exportación CSV del filtro vigente, paginada por cursor
  (hasta 5.000 entradas).

## Auditoría

Todo cambio sensible debe generar `audit_log` con: acción, entidad, actor,
timestamp. Esto incluye cambios de permisos y reasignación de roles de usuario.

Las transiciones técnicas de identidad, emails, webhooks y conciliación de pagos
se guardan en `operational_event_logs`, de forma append-only. El estado actual
puede cambiar, pero su historia no se sobrescribe. La bitácora de identidad
incluye alta de cuentas, login exitoso o fallido y cierre de sesión; los intentos
anónimos usan fingerprints y nunca guardan contraseñas, cookies ni tokens.

Cada cambio del ledger de Mercado Pago —pendiente, aprobado, rechazado,
cancelado o reembolsado— genera una entrada propia. Un error de carga del Brick,
un intento inválido, suprimido, rechazado o agotado también debe quedar
registrado con código de error y próximo reintento cuando corresponda.

La auditoría operativa debe poder detectar, como mínimo, pagos aprobados sin
afiliación activa y afiliaciones activas sin confirmación de entrega del email.
Que el proveedor acepte un email no equivale a que el destinatario lo haya
recibido: la confirmación es el evento `delivered` del webhook.

## Duplicados

No permitir registro con mismo email o documento que atleta existente.

Toda creación de orden requiere idempotency key. El evento se bloquea al tomar
cupos, los códigos se generan por secuencia y las reservas impagas vencen para
liberar capacidad. Una renovación crea un ciclo nuevo y nunca acorta ni
sobrescribe el derecho vigente. Una inscripción requiere evento publicado,
ventana abierta y cupo disponible. La afiliación activa vigente **no** es
condición para crear ni pagar la inscripción: puede quedar pendiente en
paralelo. Si el evento tiene `requires_membership`, el **check-in en puerta**
sí exige afiliación activa y vigente; sin ese requisito, la inscripción
confirmada alcanza para ingresar. La card del perfil, Mi QR, la página que
abre el QR y la lista de check-in usan esa misma condición: una persona no
puede figurar habilitada en una superficie y bloqueada en otra. Quien ya
tiene afiliación vigente carga el DNI en el perfil, sin volver a pagar.
Quien ya está inscripto y tiene código de credencial abre esa misma credencial desde el torneo: el botón nombra el evento y Mi QR muestra esa inscripción. Sin código, la fila no abre una credencial vacía. El QR de la persona se lee igual si el lector devuelve la URL, el token pelado, mayúsculas o un espacio de más. La puerta busca ese token en el evento que está acreditando, no en un evento viejo que haya quedado en el enlace. Un competidor
entra cada día del torneo, una sola vez por día calendario de Argentina; el
día en que levanta no le cierra el otro.

La credencial del competidor abre la puerta **sólo en las fechas del torneo**
(`20271208100000_competitor_door_window`): desde las 00:00 del primer día de
`event_days` —o del día del pesaje más temprano, si una tanda pesa la víspera—
hasta el comienzo del día posterior al último, exclusivo como en las entradas.
Sin días con fecha se usan `events.starts_at` / `ends_at`; sin ninguna fecha no
se restringe. `staff_check_in_registration` rechaza con `PLU14` (todavía no) y
`PLU15` (ya terminó); la credencial de staff trae la ventana (`door_window`)
para que la puerta lo diga antes de tocar "Registrar" ("El torneo arranca el
12 dic"). Un ingreso sin conexión fuera de fecha lo rechaza el servidor al
sincronizar y queda para revisión.

Al escanear una entrada de público la puerta dice el tipo (Espectador,
Entrenador…) y cuántos ingresos da: "Un solo ingreso" o "Un ingreso por
jornada", con "todavía no lo usó" / "ya lo usó" (o "hoy…" en las de una por
jornada). Sale de `access_usage_mode` y del ingreso de la ventana vigente que
ya trae `get_ticket_by_qr_token`.

Los pagos de Mercado Pago se acreditan únicamente por webhook firmado o por
conciliación server-side. Finanzas puede aprobar solamente métodos manuales.

Transferencia y Wise exigen comprobante por defecto. Finanzas puede acreditar
sin archivo solo con un **motivo de override** (≥ 8 caracteres) que queda en
`domain_audit_logs` (`overrideWithoutProof` + `overrideReason`). El efectivo en el
lugar (`cash_pitbull`, se cobra en la sede del evento) sigue sin exigir archivo porque la evidencia es el
cobro presencial. Force-settle de órdenes perdidas del proveedor **sigue**
exigiendo comprobante adjunto.

En transferencia y efectivo el atleta puede declarar que realizó la entrega.
La declaración cambia la orden a `validacion_manual`, evita su vencimiento
automático y genera auditoría, pero **no acredita el pago** ni crea un asiento
en `athlete_payments`: la aprobación sigue siendo exclusiva de Finanzas. Si la
orden fotografió `financing_allowed = true`, esa declaración habilita
provisionalmente afiliación e inscripción mientras la deuda permanece abierta,
y calcula `financed_payment_due_at` (ese momento + `financing_term_days`, el
plazo que trae el código/combo, 7 días si no trae uno propio). Un rechazo de
Finanzas revoca ambos derechos provisionales — y, desde 20260922100000, lo
mismo hace el reloj: `expire_financed_payment_orders`, corrida cada 3 minutos
por `pg_cron` junto al resto del barrido de vencimientos, revoca sola toda
orden financiada y declarada cuyo plazo venció sin que Finanzas acreditara.
Las dos vías comparten una única regla (`plu_private.revoke_financed_order`);
sólo cambian el `cancellation_code` (`cancelled_by_staff` vs.
`financing_term_expired`) y quién figura como actor.

20260923100000 cierra los tres huecos que esa migración dejó abiertos:
el vencimiento se **backfillea** en toda orden financiada que ya había
declarado el pago (esas órdenes tenían `financed_payment_due_at` en null y
por lo tanto quedaban exentas del reloj para siempre), resolviendo el plazo
con la misma precedencia que `settle_order_financing` —foto de la orden,
código, combo, 7 días—; las que ya estaban vencidas reciben un piso de
**3 días de gracia** desde el deploy, para que Finanzas pueda revisar el
listado (`payment.financing_term_backfilled`) antes de que la baja se
ejecute. La bitácora ahora distingue quién cortó: el reloj asienta
`payment.financing_term_expired` y la persona sigue asentando
`payment.rejected_manually` — el asiento se elige por el `cancellation_code`,
así que la fila de la orden y la bitácora no pueden contradecirse. Y el
barrido dejó de descartar sus errores: devuelve `failedOrders` junto a
`expiredOrders` y asienta cada fallo con su `sqlstate`
(`payment.financing_expiry_failed`), en vez de reintentar en silencio cada
3 minutos.

El financiamiento es una condición **del código** (`discount_codes.financed`,
con su propio `financing_term_days`) y, para el combo restringido, también de
la oferta (`event_combo_offers.financed`/`financing_term_days`).
`plu_private.settle_order_financing` es la única regla que lo decide, y corre en
los tres checkouts —afiliación, inscripción y combo— después de que el canal
quedó escrito: sólo fotografía `financing_allowed` y el plazo sobre
transferencia o efectivo, porque son los únicos canales donde existe una
declaración del atleta. Mercado Pago acredita solo y Wise tiene su propia
validación en USD. Un código no puede financiar sin declarar al menos un canal
manual —sería un interruptor inerte— ni siendo una promo pública, que se
aplica sola a todas las compras del concepto. La bandera nunca se apaga sola:
habilitar es automático, revocar es una decisión de Finanzas al rechazar o del
plazo al vencer.

Fuera del financiamiento, una orden de transferencia/efectivo (`manual_link`)
sin ninguna declaración tiene **5 días** para completarse antes de que
`expire_domain_orders` la cancele (antes: 1 día) — el plazo vive en
`plu_private.manual_link_checkout_window()`, un único punto de ajuste que
consultan las tres funciones de creación de orden, el switch de medio de pago
en un checkout retomado y `settle_manual_checkout_pricing` (que recotizaba el
canal `bank_transfer` de vuelta a 1 día en cada checkout si no se tocaba
también ahí). El efectivo en el evento (`cash_pitbull`) no usa este helper:
sigue con su propio vencimiento anclado a la fecha del evento
(`plu_private.cash_checkout_deadline`), casi siempre más generoso. Dos emails
avisan sobre este plazo — `payment_order_reminder` (~2 días antes) y
`payment_order_expired` (al cancelarse) — encolados por
`claim_payment_order_expiry_notifications` sobre la tabla
`payment_order_expiry_notifications`, mismo patrón de cola con reintentos que
`membership_renewal_notifications`.

En el panel esas tres columnas —`mercado_pago_enabled`, `manual_channels`,
`financed`— se cargan como **una sola decisión**, "cómo se cobra", con tres
modos: _Mercado Pago_ (la pasarela acredita sola), _sólo efectivo o
transferencia_ (Finanzas valida antes de habilitar) y _efectivo o transferencia
que habilita al avisar el pago_ (el financiamiento). Elegir un modo manual abre
los canales y cierra la pasarela; se puede reabrir y estrechar los canales dentro
del modo. Ninguna combinación que la base rechaza es alcanzable desde el
formulario: el financiamiento no puede quedar inerte ni existir sin canal manual.

Para un código vigente, `mercado_pago_enabled` y `manual_channels` forman una
**lista cerrada de medios de pago**. Si el administrador habilita únicamente
Mercado Pago, el checkout no ofrece transferencia, efectivo ni Wise aunque
estén abiertos globalmente; Express también rechaza con `PLU29` cualquier intento
de forzar esos medios. Un canal manual declarado por el código puede destrabar
ese canal para la compra puntual. Mercado Pago, en cambio, necesita estar
habilitado tanto en el código como en la configuración global.

Un `external_payment_id` de un proveedor pertenece a una única orden en todo el
sistema, incluso entre entradas y afiliaciones. Una suscripción queda ligada al
plan de la orden, conserva un snapshot inmutable de monto, moneda y frecuencia,
y su primer cobro usa exactamente el ciclo reservado al crear la orden. Un plan
ya asociado a Mercado Pago no se edita económicamente: se publica una versión
nueva.
