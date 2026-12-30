-- Rodapé da loja (migração 24): marca, CNPJ, telefone, e-mail, endereço, horário, links (Google Meu Negócio,
-- Instagram) e selos em texto. Fica em site_settings (chave 'footer', pública). Só o administrador grava,
-- sempre por esta função, que confere cada campo (nada de HTML, links só https, CNPJ com dígito verificador).

create function private.cnpj_valid(p text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  d int[];
  w1 int[] := array[5,4,3,2,9,8,7,6,5,4,3,2];
  w2 int[] := array[6,5,4,3,2,9,8,7,6,5,4,3,2];
  s int; r int; i int;
begin
  if p is null or p !~ '^[0-9]{14}$' or p ~ '^(.)\1{13}$' then return false; end if;
  d := array(select substr(p, g, 1)::int from generate_series(1, 14) g);
  s := 0; for i in 1..12 loop s := s + d[i] * w1[i]; end loop;
  r := s % 11; if (case when r < 2 then 0 else 11 - r end) <> d[13] then return false; end if;
  s := 0; for i in 1..13 loop s := s + d[i] * w2[i]; end loop;
  r := s % 11; return (case when r < 2 then 0 else 11 - r end) = d[14];
end;
$$;
revoke execute on function private.cnpj_valid(text) from public, anon, authenticated;

-- Texto simples: sem < > nem caracteres de controle, tamanho limitado. Vazio vira null.
create function private.footer_text(p jsonb, p_key text, p_max int) returns text
language plpgsql immutable set search_path = '' as $$
declare v text;
begin
  if p -> p_key is null or jsonb_typeof(p -> p_key) = 'null' then return null; end if;
  if jsonb_typeof(p -> p_key) <> 'string' then raise exception 'invalid_footer' using errcode = '22023', detail = p_key; end if;
  v := btrim(p ->> p_key);
  if v = '' then return null; end if;
  if char_length(v) > p_max or v ~ '[<>\x00-\x1f\x7f]' then raise exception 'invalid_footer' using errcode = '22023', detail = p_key; end if;
  return v;
end;
$$;
revoke execute on function private.footer_text(jsonb, text, int) from public, anon, authenticated;

create function private.footer_url(p_url text, p_hosts text[], p_key text) returns text
language plpgsql immutable set search_path = '' as $$
declare h text;
begin
  if p_url is null then return null; end if;
  if p_url !~ '^https://[A-Za-z0-9.-]+(:[0-9]+)?(/[^\s"''<>]*)?$' then raise exception 'invalid_footer' using errcode = '22023', detail = p_key; end if;
  h := lower(substring(p_url from '^https://([A-Za-z0-9.-]+)'));
  if p_hosts is not null and not exists (select 1 from unnest(p_hosts) a where h = a or h like '%.' || a) then
    raise exception 'invalid_footer' using errcode = '22023', detail = p_key;
  end if;
  return p_url;
end;
$$;
revoke execute on function private.footer_url(text, text[], text) from public, anon, authenticated;

create function public.save_site_footer(p_value jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_addr jsonb := coalesce(p_value -> 'address', '{}'::jsonb);
  v_out jsonb;
  v_cnpj text; v_phone text; v_email text; v_uf text; v_cep text;
  v_seals jsonb := '[]'::jsonb;
  v_seal jsonb;
begin
  perform private.require_admin();
  if p_value is null or jsonb_typeof(p_value) <> 'object' or jsonb_typeof(v_addr) <> 'object' then
    raise exception 'invalid_footer' using errcode = '22023';
  end if;
  v_cnpj := nullif(regexp_replace(coalesce(private.footer_text(p_value, 'cnpj', 20), ''), '[^0-9]', '', 'g'), '');
  if v_cnpj is not null and not private.cnpj_valid(v_cnpj) then raise exception 'invalid_cnpj' using errcode = '22023'; end if;
  v_phone := nullif(regexp_replace(coalesce(private.footer_text(p_value, 'phone', 20), ''), '[^0-9]', '', 'g'), '');
  if v_phone is not null and v_phone !~ '^[1-9][0-9][0-9]{8,9}$' then raise exception 'invalid_phone' using errcode = '22023'; end if;
  v_email := lower(private.footer_text(p_value, 'email', 120));
  if v_email is not null and v_email !~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$' then raise exception 'invalid_footer' using errcode = '22023', detail = 'email'; end if;
  v_uf := upper(private.footer_text(v_addr, 'state', 2));
  if v_uf is not null and v_uf !~ '^[A-Z]{2}$' then raise exception 'invalid_footer' using errcode = '22023', detail = 'state'; end if;
  v_cep := nullif(regexp_replace(coalesce(private.footer_text(v_addr, 'cep', 10), ''), '[^0-9]', '', 'g'), '');
  if v_cep is not null and v_cep !~ '^[0-9]{8}$' then raise exception 'invalid_footer' using errcode = '22023', detail = 'cep'; end if;

  if p_value -> 'seals' is not null and jsonb_typeof(p_value -> 'seals') <> 'null' then
    if jsonb_typeof(p_value -> 'seals') <> 'array' or jsonb_array_length(p_value -> 'seals') > 8 then
      raise exception 'invalid_footer' using errcode = '22023', detail = 'seals';
    end if;
    for v_seal in select * from jsonb_array_elements(p_value -> 'seals') loop
      if jsonb_typeof(v_seal) <> 'object' or private.footer_text(v_seal, 'text', 40) is null then
        raise exception 'invalid_footer' using errcode = '22023', detail = 'seals';
      end if;
      v_seals := v_seals || jsonb_strip_nulls(jsonb_build_object(
        'text', private.footer_text(v_seal, 'text', 40),
        'url', private.footer_url(private.footer_text(v_seal, 'url', 300), null, 'seals')));
    end loop;
  end if;

  v_out := jsonb_strip_nulls(jsonb_build_object(
    'brandName', private.footer_text(p_value, 'brandName', 80),
    'legalName', private.footer_text(p_value, 'legalName', 120),
    'cnpj', v_cnpj,
    'phone', v_phone,
    'whatsapp', case when v_phone is not null and (p_value ->> 'whatsapp') = 'true' then true end,
    'email', v_email,
    'hours', private.footer_text(p_value, 'hours', 120),
    'googleBusinessUrl', private.footer_url(private.footer_text(p_value, 'googleBusinessUrl', 300),
        array['google.com', 'google.com.br', 'g.page', 'goo.gl', 'maps.app.goo.gl', 'g.co'], 'googleBusinessUrl'),
    'instagramUrl', private.footer_url(private.footer_text(p_value, 'instagramUrl', 300), array['instagram.com'], 'instagramUrl'),
    'address', nullif(jsonb_strip_nulls(jsonb_build_object(
        'street', private.footer_text(v_addr, 'street', 120), 'number', private.footer_text(v_addr, 'number', 20),
        'complement', private.footer_text(v_addr, 'complement', 60), 'district', private.footer_text(v_addr, 'district', 60),
        'city', private.footer_text(v_addr, 'city', 60), 'state', v_uf, 'cep', v_cep)), '{}'::jsonb),
    'seals', nullif(v_seals, '[]'::jsonb)));

  insert into public.site_settings (key, value, is_public, updated_by) values ('footer', v_out, true, auth.uid())
  on conflict (key) do update set value = excluded.value, is_public = true, updated_by = excluded.updated_by;
  perform private.write_audit('site_footer_saved', 'site_settings', 'footer', 'success', jsonb_build_object('fields', (select jsonb_agg(k) from jsonb_object_keys(v_out) k)));
  return v_out;
end;
$$;
revoke execute on function public.save_site_footer(jsonb) from public, anon;
grant execute on function public.save_site_footer(jsonb) to authenticated;
