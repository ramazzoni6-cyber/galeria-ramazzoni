-- RAMAZZONI — THE GALLERY — migração 15: etiqueta (pré-postagem) do pedido pelo MeusCorreios.
-- O token do MeusCorreios fica só no ambiente do servidor. Aqui só o endereço e o resultado.

alter table public.orders
  add column recipient     jsonb check (recipient is null or pg_column_size(recipient) <= 2000),
  add column label_state   text check (label_state in ('pending', 'done')),
  add column label_service text check (label_service is null or char_length(label_service) <= 20),
  add column label_link    text check (label_link is null or (label_link ~ '^https://' and char_length(label_link) <= 500));

-- Reserva o pedido ANTES de chamar o serviço externo: dois cliques não geram duas postagens.
-- 'pending' que ficou (servidor sem resposta) só é repetido com p_force, depois de conferir no MeusCorreios.
create function public.begin_order_label(p_order_id uuid, p_recipient jsonb, p_force boolean)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_order public.orders%rowtype;
begin
  perform private.require_admin();
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v_order.status = 'cancelled' then raise exception 'order_cancelled' using errcode = '22023'; end if;
  if v_order.label_state = 'done' or (v_order.label_state = 'pending' and not p_force) then
    raise exception 'label_exists' using errcode = '23505';
  end if;
  update public.orders set recipient = p_recipient, label_state = 'pending' where id = p_order_id;
  perform private.write_audit('order_label_requested', 'orders', p_order_id::text);
  return v_order.number;
end;
$$;

create function public.finish_order_label(p_order_id uuid, p_tracking text, p_service text, p_link text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  update public.orders
     set label_state = 'done', tracking_code = nullif(upper(btrim(p_tracking)), ''),
         label_service = nullif(p_service, ''), label_link = nullif(p_link, '')
   where id = p_order_id and label_state = 'pending';
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform private.write_audit('order_label_created', 'orders', p_order_id::text);
end;
$$;

-- Recusa clara do serviço (nada foi criado): libera o pedido para tentar de novo.
create function public.release_order_label(p_order_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  update public.orders set label_state = null where id = p_order_id and label_state = 'pending';
end;
$$;

revoke all on function public.begin_order_label(uuid, jsonb, boolean),
  public.finish_order_label(uuid, text, text, text), public.release_order_label(uuid) from public, anon;
grant execute on function public.begin_order_label(uuid, jsonb, boolean),
  public.finish_order_label(uuid, text, text, text), public.release_order_label(uuid) to authenticated;
