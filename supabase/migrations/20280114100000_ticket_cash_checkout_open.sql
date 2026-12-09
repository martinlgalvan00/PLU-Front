-- Efectivo de entradas en el checkout público.
--
-- Mercado Pago de entradas queda como esté: este hotfix no lo vuelve a abrir.
-- La transferencia ya estaba habilitada; el corte de 72 horas la cerraba en
-- la API y eso se corrige en código. El efectivo nacía apagado en la matriz
-- y, sin esta celda, el checkout no lo ofrece.

update public.platform_payment_channels
set enabled = true,
    updated_at = now()
where concept = 'ticket'
  and channel = 'cash_pitbull'
  and enabled is distinct from true;
