-- Landing Constructor: sponsors con nombre y link, galería con descripción por
-- foto y tres bloques nuevos.
--
--   sponsors  name1…name8 (80) y link1…link8 (https:// o ruta interna).
--   gallery   alt1…alt6 (140): la descripción de cada foto, para el lector de
--             pantalla y el pie de la vista ampliada.
--   social    instagram, youtube, tiktok, facebook, website: sólo https://.
--   document  title, body, label y file: la ruta de un PDF en event-media (el
--             reglamento, por ejemplo). El bucket pasa a aceptar application/pdf.
--   faqs      q1…q10 (120) y a1…a10 (400).
--
-- Además, cada tipo guarda sólo sus claves (v_type_keys). El resto de la función
-- es idéntico a 20270102120000_event_landing_payments_block.sql.

create or replace function public.staff_merge_event_landing_layout(
  p_slug text,
  p_layout jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_motions constant text[] := array['none', 'soft', 'bold', 'depth'];
  v_core constant text[] := array[
    'hero', 'facts', 'countdown', 'experience', 'categories', 'schedule',
    'weighIns', 'location', 'tickets', 'livestream', 'calendar', 'faq', 'materials'
  ];
  v_custom constant text[] := array[
    'text', 'image', 'cta', 'gallery', 'sponsors', 'video', 'map', 'payments',
    'social', 'document', 'faqs'
  ];
  v_limits constant jsonb := jsonb_build_object(
    'eyebrow', 60, 'title', 120, 'body', 1200, 'label', 40,
    'href', 300, 'path', 200, 'alt', 140, 'caption', 200, 'video', 300,
    'path1', 200, 'path2', 200, 'path3', 200, 'path4', 200,
    'path5', 200, 'path6', 200, 'path7', 200, 'path8', 200
  )
  || jsonb_build_object('alt1', 140, 'alt2', 140, 'alt3', 140, 'alt4', 140, 'alt5', 140, 'alt6', 140)
  || jsonb_build_object('name1', 80, 'name2', 80, 'name3', 80, 'name4', 80, 'name5', 80, 'name6', 80, 'name7', 80, 'name8', 80)
  || jsonb_build_object('link1', 300, 'link2', 300, 'link3', 300, 'link4', 300, 'link5', 300, 'link6', 300, 'link7', 300, 'link8', 300)
  || jsonb_build_object(
    'instagram', 300, 'youtube', 300, 'tiktok', 300, 'facebook', 300, 'website', 300,
    'file', 200
  )
  || jsonb_build_object('q1', 120, 'q2', 120, 'q3', 120, 'q4', 120, 'q5', 120, 'q6', 120, 'q7', 120, 'q8', 120, 'q9', 120, 'q10', 120)
  || jsonb_build_object('a1', 400, 'a2', 400, 'a3', 400, 'a4', 400, 'a5', 400, 'a6', 400, 'a7', 400, 'a8', 400, 'a9', 400, 'a10', 400);
  -- Claves que acepta cada tipo: una clave de otro tipo se descarta en vez de
  -- guardarse (antes cualquier bloque propio aceptaba cualquier clave).
  v_type_keys constant jsonb := jsonb_build_object(
    'text', jsonb_build_array('eyebrow', 'title', 'body'),
    'image', jsonb_build_array('path', 'alt', 'caption'),
    'cta', jsonb_build_array('title', 'body', 'label', 'href'),
    'gallery', jsonb_build_array('title', 'caption',
      'path1', 'path2', 'path3', 'path4', 'path5', 'path6',
      'alt1', 'alt2', 'alt3', 'alt4', 'alt5', 'alt6'),
    'sponsors', jsonb_build_array('title',
      'path1', 'path2', 'path3', 'path4', 'path5', 'path6', 'path7', 'path8',
      'name1', 'name2', 'name3', 'name4', 'name5', 'name6', 'name7', 'name8',
      'link1', 'link2', 'link3', 'link4', 'link5', 'link6', 'link7', 'link8'),
    'video', jsonb_build_array('title', 'body', 'video'),
    'map', jsonb_build_array('title', 'body', 'href'),
    'payments', jsonb_build_array('title', 'body'),
    'social', jsonb_build_array('title', 'instagram', 'youtube', 'tiktok', 'facebook', 'website'),
    'document', jsonb_build_array('title', 'body', 'label', 'file'),
    'faqs', jsonb_build_array('title',
      'q1', 'a1',
      'q2', 'a2',
      'q3', 'a3',
      'q4', 'a4',
      'q5', 'a5',
      'q6', 'a6',
      'q7', 'a7',
      'q8', 'a8',
      'q9', 'a9',
      'q10', 'a10')
  );
  v_blocks jsonb;
  v_palette jsonb;
  v_block jsonb;
  v_props jsonb;
  v_clean_blocks jsonb := '[]'::jsonb;
  v_clean_palette jsonb := '{}'::jsonb;
  v_seen text[] := array[]::text[];
  v_type text;
  v_id text;
  v_key text;
  v_val text;
  v_motion text;
  v_landing jsonb;
begin
  if coalesce(length(trim(p_slug)), 0) < 2 then
    raise exception 'Slug de evento inválido.' using errcode = 'PLU01';
  end if;

  if p_layout is null or jsonb_typeof(p_layout) <> 'object' then
    raise exception 'Layout de landing inválido.' using errcode = 'PLU01';
  end if;

  v_blocks := coalesce(p_layout -> 'blocks', '[]'::jsonb);
  if jsonb_typeof(v_blocks) <> 'array' then
    raise exception 'Los bloques de la landing deben ser una lista.' using errcode = 'PLU01';
  end if;
  if jsonb_array_length(v_blocks) > 24 then
    raise exception 'La landing admite hasta 24 bloques.' using errcode = 'PLU01';
  end if;

  for v_block in select value from jsonb_array_elements(v_blocks) loop
    if jsonb_typeof(v_block) <> 'object' then
      raise exception 'Bloque de landing inválido.' using errcode = 'PLU01';
    end if;

    v_type := v_block ->> 'type';
    v_id := v_block ->> 'id';

    if v_type is null or not (v_type = any (v_core) or v_type = any (v_custom)) then
      raise exception 'Tipo de bloque inválido.' using errcode = 'PLU01';
    end if;
    -- Los integrados se validan abajo contra su tipo (`weighIns` lleva
    -- mayúscula); el patrón es para los ids que elige el staff.
    if v_id is null
      or (not (v_type = any (v_core)) and v_id !~ '^[a-z0-9][a-z0-9-]{0,39}$') then
      raise exception 'Id de bloque inválido.' using errcode = 'PLU01';
    end if;
    if v_id = any (v_seen) then
      raise exception 'Id de bloque repetido.' using errcode = 'PLU01';
    end if;
    -- Los integrados son uno por tipo y su id es el tipo.
    if v_type = any (v_core) and v_id <> v_type then
      raise exception 'Id de bloque integrado inválido.' using errcode = 'PLU01';
    end if;
    v_seen := v_seen || v_id;

    v_props := '{}'::jsonb;
    if v_type = any (v_custom) then
      for v_key in select jsonb_array_elements_text(v_type_keys -> v_type) loop
        v_val := nullif(trim(coalesce(v_block -> 'props' ->> v_key, '')), '');
        if v_val is null then
          continue;
        end if;
        if length(v_val) > (v_limits ->> v_key)::int then
          raise exception 'Texto de bloque demasiado largo.' using errcode = 'PLU01';
        end if;
        if (v_key = 'href' or v_key ~ '^link[1-8]$')
          and v_val !~* '^(https://[^[:space:]]+|/[^/[:space:]][^[:space:]]*|/)$' then
          raise exception 'Link de bloque inválido.' using errcode = 'PLU01';
        end if;
        -- Una red siempre es un sitio externo: sólo https.
        if v_key in ('instagram', 'youtube', 'tiktok', 'facebook', 'website')
          and v_val !~* '^https://[^[:space:]]+$' then
          raise exception 'Link de red inválido.' using errcode = 'PLU01';
        end if;
        -- Documento descargable: un PDF subido a event-media.
        if v_key = 'file'
          and (v_val like '%..%' or v_val !~ '^[A-Za-z0-9._()+/-]+\.pdf$') then
          raise exception 'Ruta de documento inválida.' using errcode = 'PLU01';
        end if;
        -- `path` (imagen) y `path1`…`path8` (galería y sponsors): misma regla.
        if (v_key = 'path' or v_key ~ '^path[1-8]$')
          and (v_val like '%..%' or v_val !~ '^[A-Za-z0-9._()+/-]+$') then
          raise exception 'Ruta de imagen inválida.' using errcode = 'PLU01';
        end if;
        -- Video: solo YouTube o Vimeo por https, que es lo único que se embebe.
        if v_key = 'video' and v_val !~* '^https://((www\.|m\.)?youtube\.com/(watch\?|shorts/|embed/|live/)|youtu\.be/|(www\.)?vimeo\.com/[0-9])' then
          raise exception 'Link de video inválido.' using errcode = 'PLU01';
        end if;
        v_props := v_props || jsonb_build_object(v_key, v_val);
      end loop;
    end if;

    v_clean_blocks := v_clean_blocks || jsonb_build_array(
      jsonb_strip_nulls(
        jsonb_build_object(
          'id', v_id,
          'type', v_type,
          'visible', case
            when jsonb_typeof(v_block -> 'visible') = 'boolean' then (v_block ->> 'visible')::boolean
            else true
          end,
          'props', case when v_props = '{}'::jsonb then null else v_props end
        )
      )
    );
  end loop;

  v_palette := coalesce(p_layout -> 'palette', '{}'::jsonb);
  if jsonb_typeof(v_palette) <> 'object' then
    raise exception 'Paleta de landing inválida.' using errcode = 'PLU01';
  end if;
  foreach v_key in array array['accent', 'action', 'background'] loop
    v_val := nullif(trim(coalesce(v_palette ->> v_key, '')), '');
    if v_val is null then
      continue;
    end if;
    if v_val !~ '^#[0-9a-fA-F]{6}$' then
      raise exception 'Color de landing inválido.' using errcode = 'PLU01';
    end if;
    v_clean_palette := v_clean_palette || jsonb_build_object(v_key, lower(v_val));
  end loop;

  v_motion := lower(trim(coalesce(p_layout ->> 'motion', 'soft')));
  if not (v_motion = any (v_motions)) then
    raise exception 'Animación de landing inválida.' using errcode = 'PLU01';
  end if;

  select coalesce(rules -> 'landing', '{}'::jsonb)
  into v_landing
  from public.events
  where slug = trim(p_slug)
  for update;

  if not found then
    raise exception 'Evento no encontrado.' using errcode = 'PLU04';
  end if;

  update public.events
  set
    rules = jsonb_set(
      coalesce(rules, '{}'::jsonb),
      '{landing}',
      v_landing || jsonb_build_object(
        'layout',
        jsonb_build_object('blocks', v_clean_blocks, 'palette', v_clean_palette, 'motion', v_motion)
      ),
      true
    ),
    updated_at = now()
  where slug = trim(p_slug);
end;
$$;

revoke all on function public.staff_merge_event_landing_layout(text, jsonb)
from public, anon, authenticated;

grant execute on function public.staff_merge_event_landing_layout(text, jsonb)
to service_role;

do $verification$
begin
  if to_regprocedure('public.staff_merge_event_landing_layout(text,jsonb)') is null then
    raise exception 'Falta public.staff_merge_event_landing_layout.';
  end if;
end
$verification$;
-- El reglamento se sube como PDF al mismo bucket público de la landing. El
-- tope sigue en 5 MB; la API firma la subida sólo para application/pdf con la
-- extensión .pdf.
update storage.buckets
set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
where id = 'event-media';

do $bucket$
begin
  if not exists (
    select 1 from storage.buckets
    where id = 'event-media' and 'application/pdf' = any (allowed_mime_types)
  ) then
    raise exception 'El bucket event-media no acepta PDF.' using errcode = 'PLU01';
  end if;
end
$bucket$;
