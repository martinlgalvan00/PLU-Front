-- Recorridos del panel por rol y por versión. Re-ejecutable. Aditiva.
--
-- Hasta acá la marca `admin_tour` era una sola por cuenta: el recorrido no
-- volvía aunque a la persona le cambiaran el rol ni aunque cambiaran los pasos.
-- Ahora el panel guarda `tour:admin.<rol>@<versión>` (ver shared/uiTours.js).
-- El servidor solo acepta la marca del rol de la sesión y de la versión
-- vigente: el cliente no puede inventar claves.
--
-- No toca filas: la marca vieja sigue valiendo como "versión 1 vista".

alter table public.account_ui_flags
  drop constraint if exists account_ui_flags_flag_check;

alter table public.account_ui_flags
  add constraint account_ui_flags_flag_check check (
    flag in ('admin_tour', 'home_guide', 'assist_orientation')
    or flag ~ '^tour:admin\.[a-z0-9_]{1,40}@[0-9]{1,3}$'
  );
