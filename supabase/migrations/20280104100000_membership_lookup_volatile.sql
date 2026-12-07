-- public.get_membership_by_code_or_token estaba marcada STABLE pero llama a
-- plu_private.get_membership_by_code_or_token, que usa clock_timestamp()
-- (VOLATILE) para ventanas de acceso. supabase db lint --fail-on warning lo
-- frena en CI. La proyección pública hereda esa volatilidad.

alter function public.get_membership_by_code_or_token(text, text) volatile;
