-- Ejecutar en Supabase antes de publicar el HTML. Declaración independiente del corte oficial.
begin;
create table if not exists public.liquidaciones_diarias (
  chofer_id uuid not null references public.choferes(id),
  dia date not null,
  nombre text not null,
  resumen jsonb not null,
  efectivo numeric(14,2) not null check (efectivo >= 0),
  vacios integer not null check (vacios >= 0),
  nota text,
  creado timestamptz not null default now(),
  primary key (chofer_id,dia)
);
alter table public.liquidaciones_diarias enable row level security;
revoke all on public.liquidaciones_diarias from public, anon, authenticated;
grant select on public.liquidaciones_diarias to authenticated;
drop policy if exists lectura_diaria on public.liquidaciones_diarias;
create policy lectura_diaria on public.liquidaciones_diarias for select to authenticated
using (public.fn_aquapanel_usuario_activo() and (
  public.fn_aquapanel_es_propietario() or public.fn_aquapanel_tiene_permiso('flota.ver')
  or (public.fn_aquapanel_es_chofer() and chofer_id = public.fn_aquapanel_chofer_actual())
));

-- Sin argumentos devuelve la vista previa. La confirmación exige los mismos totales.
create or replace function public.rpc_jornada_chofer(
  p_resumen jsonb default null, p_efectivo numeric default null,
  p_vacios integer default null, p_nota text default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c uuid := public.fn_aquapanel_chofer_actual();
  d date := (now() at time zone 'America/La_Paz')::date;
  inicio timestamptz := d::timestamp at time zone 'America/La_Paz';
  fin timestamptz := (d+1)::timestamp at time zone 'America/La_Paz';
  registro public.liquidaciones_diarias;
  r jsonb;
  nota_limpia text := nullif(btrim(p_nota, E' \t\n\r'),'');
begin
  if c is null or (public.fn_aquapanel_usuario_activo() and public.fn_aquapanel_es_chofer()) is not true then
    raise exception 'Se requiere un chofer activo';
  end if;
  perform pg_advisory_xact_lock(hashtext(c::text), d-date '2000-01-01');
  select * into registro from public.liquidaciones_diarias where chofer_id=c and dia=d;
  if found then return to_jsonb(registro); end if;

  with unidades as (select id from public.flota where chofer_id=c),
  ventas as (
    select count(*) cantidad, coalesce(sum(total),0) total_dia,
      coalesce(sum(total) filter(where metodo_pago='Efectivo'),0) efectivo,
      coalesce(sum(total) filter(where metodo_pago='QR'),0) qr,
      coalesce(sum(total) filter(where metodo_pago='Transferencia'),0) transferencia,
      coalesce(sum(total) filter(where metodo_pago='Crédito'),0) credito,
      coalesce(sum(vacios_devueltos),0) envases
    from public.entregas where flota_id in (select id from unidades)
      and created_at >= inicio and created_at < fin and coalesce(estado,'Entregado')='Entregado'
  ), cobros as (
    select coalesce(sum(monto),0) abonos from public.abonos
    where (chofer_id=c or (chofer_id is null and flota_id in (select id from unidades)))
      and created_at >= inicio and created_at < fin and coalesce(metodo_pago,'Efectivo')='Efectivo'
  ), gastos as (
    select coalesce(sum(monto),0) egresos from public.movimientos_caja
    where (chofer_id=c or (chofer_id is null and flota_id in (select id from unidades)))
      and created_at >= inicio and created_at < fin and tipo='egreso'
      and coalesce(metodo_pago,'Efectivo')='Efectivo'
  )
  select jsonb_build_object('dia',d,'entregas',cantidad,'ventas',total_dia,'efectivo',efectivo,
    'qr',qr,'transferencia',transferencia,'credito',credito,'vacios',envases,
    'abonos',abonos,'gastos',egresos,'esperado',round((efectivo+abonos-egresos)::numeric,2))
    into r from ventas cross join cobros cross join gastos;

  if p_resumen is null then return jsonb_build_object('resumen',r); end if;
  if r <> p_resumen then raise exception 'Cambió la jornada. Actualiza y revisa los importes.'; end if;
  if p_efectivo is null or p_efectivo < 0 or p_efectivo >= 1e12 or round(p_efectivo,2) <> p_efectivo
     or p_vacios is null or p_vacios < 0 or length(nota_limpia)>500 then
    raise exception 'Revisa el efectivo, los vacíos y la observación.';
  end if;
  if (p_efectivo <> (r->>'esperado')::numeric or p_vacios <> (r->>'vacios')::bigint)
     and nota_limpia is null then raise exception 'Explica la diferencia antes de cerrar.'; end if;
  insert into public.liquidaciones_diarias(chofer_id,dia,nombre,resumen,efectivo,vacios,nota)
    values (c,d,(select nombre from public.choferes where id=c),r,p_efectivo,p_vacios,nota_limpia)
    returning * into registro;
  return to_jsonb(registro);
end $$;
revoke all on function public.rpc_jornada_chofer(jsonb,numeric,integer,text) from public,anon;
grant execute on function public.rpc_jornada_chofer(jsonb,numeric,integer,text) to authenticated;

-- Serializar altas del chofer con su cierre, incluso desde otro teléfono.
create or replace function public.validar_jornada_abierta() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c uuid;
  d date := (now() at time zone 'America/La_Paz')::date;
begin
  if public.fn_aquapanel_es_chofer() is not true then return new; end if;
  c := public.fn_aquapanel_chofer_actual();
  if c is null then raise exception 'Chofer no identificado'; end if;
  perform pg_advisory_xact_lock(hashtext(c::text), d-date '2000-01-01');
  if exists(select 1 from public.liquidaciones_diarias where chofer_id=c and dia=d) then
    raise exception 'Jornada liquidada. Contacta a administración.';
  end if;
  if tg_table_name='abonos' then new.chofer_id := c; end if;
  return new;
end $$;
drop trigger if exists jornada_entregas on public.entregas;
create trigger jornada_entregas before insert on public.entregas for each row execute function public.validar_jornada_abierta();
drop trigger if exists jornada_abonos on public.abonos;
create trigger jornada_abonos before insert on public.abonos for each row execute function public.validar_jornada_abierta();
drop trigger if exists jornada_gastos on public.movimientos_caja;
create trigger jornada_gastos before insert on public.movimientos_caja for each row
  when (new.tipo='egreso') execute function public.validar_jornada_abierta();
commit;
