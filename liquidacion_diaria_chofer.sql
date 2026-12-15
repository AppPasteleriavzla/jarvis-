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
-- Revisión administrativa. Las ventas se agrupan por unidad y se archivan al aprobar.
alter table public.liquidaciones_diarias
  add column if not exists estado text not null default 'pendiente' check (estado in ('pendiente','observada','aprobada')),
  add column if not exists revision integer not null default 0,
  add column if not exists historial jsonb not null default '[]',
  add column if not exists archivo jsonb,
  add column if not exists recepcion jsonb;

create table if not exists public.cargas_diarias (
  id bigint generated always as identity primary key,
  flota_id uuid not null, producto_id uuid not null, lote bigint not null,
  cantidad numeric not null, creado timestamptz not null default now()
);
alter table public.cargas_diarias enable row level security;
revoke all on public.cargas_diarias from public, anon, authenticated;
create or replace function public.aq_anotar_carga() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare incremento numeric;
begin
  incremento := new.cantidad_inicial;
  if tg_op='UPDATE' then incremento := incremento-old.cantidad_inicial; end if;
  if incremento<>0 then
    insert into public.cargas_diarias(flota_id,producto_id,lote,cantidad)
    values(new.flota_id,new.producto_id,txid_current(),incremento);
  end if;
  return new;
end $$;
drop trigger if exists aq_carga on public.flota_stock;
create trigger aq_carga after insert or update of cantidad_inicial on public.flota_stock
for each row execute function public.aq_anotar_carga();

-- La consulta interna solo se invoca desde funciones con control de acceso.
create or replace function public.aq_detalle_diario(c uuid,d date) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
with periodo as (
 select d::timestamp at time zone 'America/La_Paz' as ini,(d+1)::timestamp at time zone 'America/La_Paz' as fin
), unidades as (
 select f.id,f.nombre from public.flota f where f.chofer_id is not distinct from c
), ventas as (
 select e.id,e.flota_id,e.created_at,e.cliente,e.total,e.metodo_pago,e.vacios_devueltos,
   coalesce((select sum(coalesce(t.comision_unitaria,0)*t.cantidad) from public.entregas_detalles t where t.entrega_id=e.id),e.comision_total,0) comision
 from public.entregas e join unidades u on u.id=e.flota_id cross join periodo
 where e.created_at>=ini and e.created_at<fin and coalesce(e.estado,'Entregado')='Entregado'
), cargas as (
 select a.flota_id,a.producto_id,a.cantidad,dense_rank() over(partition by a.flota_id order by a.lote) despacho
 from public.cargas_diarias a join unidades u on u.id=a.flota_id cross join periodo
 where a.creado>=ini and a.creado<fin
), articulos as (
 select v.flota_id,t.producto_id,t.cantidad,t.precio_unitario
 from ventas v join public.entregas_detalles t on t.entrega_id=v.id
), productos_dia as (
 select flota_id,producto_id from articulos union select flota_id,producto_id from cargas
 union select s.flota_id,s.producto_id from public.flota_stock s join unidades u on u.id=s.flota_id
 where d=(now() at time zone 'America/La_Paz')::date and (s.cantidad_actual>0 or exists(select 1 from ventas v where v.flota_id=s.flota_id))
), detalle as (
 select x.flota_id,x.producto_id,p.nombre,
 (select jsonb_agg(jsonb_build_array(a.cantidad,a.precio_unitario) order by a.precio_unitario,a.cantidad)
  from articulos a where a.flota_id=x.flota_id and a.producto_id=x.producto_id) precios,
 (select jsonb_agg(jsonb_build_array(k.despacho,k.cantidad) order by k.despacho,k.cantidad)
  from cargas k where k.flota_id=x.flota_id and k.producto_id=x.producto_id) cargas,
 (select sum(s.cantidad_actual) from public.flota_stock s where s.flota_id=x.flota_id and s.producto_id=x.producto_id
   and d=(now() at time zone 'America/La_Paz')::date) saldo
 from productos_dia x left join public.productos p on p.id=x.producto_id
)
select coalesce(jsonb_agg(jsonb_build_object('id',u.id,'nombre',u.nombre,
 'ventas',coalesce((select jsonb_agg(to_jsonb(v) order by v.created_at,v.id) from ventas v where v.flota_id=u.id),'[]'),
 'productos',coalesce((select jsonb_agg(to_jsonb(t) order by t.nombre,t.producto_id) from detalle t where t.flota_id=u.id),'[]')
) order by u.id),'[]') from unidades u where exists(select 1 from ventas v where v.flota_id=u.id)
 or exists(select 1 from detalle t where t.flota_id=u.id)
$$;
revoke all on function public.aq_detalle_diario(uuid,date) from public,anon,authenticated;

-- Congelar el detalle al enviar. El stock posterior no modifica la rendición.
create or replace function public.aq_guardar_detalle() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 new.archivo:=public.aq_detalle_diario(new.chofer_id,new.dia);
 return new;
end $$;
drop trigger if exists aq_detalle on public.liquidaciones_diarias;
create trigger aq_detalle before insert on public.liquidaciones_diarias for each row execute function public.aq_guardar_detalle();

create or replace function public.rpc_informe_jornadas(p_desde date,p_hasta date)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if (public.fn_aquapanel_usuario_activo() and (public.fn_aquapanel_es_propietario()
   or public.fn_aquapanel_tiene_permiso('flota.ver') or public.fn_aquapanel_tiene_permiso('flota.cerrar_ruta'))) is not true
 then raise exception 'Sin permiso para consultar flota'; end if;
 if p_desde is null or p_hasta is null or p_hasta<p_desde or p_hasta-p_desde>365 then
   raise exception 'Selecciona un periodo de hasta 366 días.'; end if;
 return (
 with claves as (
   select chofer_id,dia from public.liquidaciones_diarias where dia between p_desde and p_hasta
   union
   select f.chofer_id,(e.created_at at time zone 'America/La_Paz')::date from public.entregas e join public.flota f on f.id=e.flota_id
   where e.created_at>=p_desde::timestamp at time zone 'America/La_Paz'
   and e.created_at<(p_hasta+1)::timestamp at time zone 'America/La_Paz' and coalesce(e.estado,'Entregado')='Entregado'
 )
 select coalesce(jsonb_agg(coalesce(to_jsonb(l),'{}') || jsonb_build_object(
 'dia',k.dia,'chofer_id',k.chofer_id,'nombre',coalesce(l.nombre,ch.nombre,'Sin chofer'),
 'estado',coalesce(l.estado,'abierta'),'archivo',coalesce(l.archivo,public.aq_detalle_diario(k.chofer_id,k.dia)))
 order by k.dia desc,ch.nombre,k.chofer_id),'[]')
 from claves k left join public.choferes ch on ch.id=k.chofer_id
 left join public.liquidaciones_diarias l on l.chofer_id=k.chofer_id and l.dia=k.dia
 );
end $$;
revoke all on function public.rpc_informe_jornadas(date,date) from public,anon;
grant execute on function public.rpc_informe_jornadas(date,date) to authenticated;

create or replace function public.rpc_revisar_jornada(p_chofer uuid,p_dia date,p_revision integer,
 p_accion text,p_nota text,p_recepcion jsonb,p_archivo jsonb)
returns integer language plpgsql security definer set search_path=public,pg_temp as $$
declare
 j public.liquidaciones_diarias;
 evento jsonb;
 destino text;
 operador text;
 articulo jsonb;
 clave text;
 diferencia boolean;
begin
 if (public.fn_aquapanel_usuario_activo() and (public.fn_aquapanel_es_propietario()
   or public.fn_aquapanel_tiene_permiso('flota.cerrar_ruta'))) is not true
 then raise exception 'No tienes permiso de cierre'; end if;
 operador:=public.fn_aquapanel_operador_actual();
 select * into j from public.liquidaciones_diarias where chofer_id=p_chofer and dia=p_dia for update;
 if not found or j.revision is distinct from p_revision then raise exception 'La jornada cambió. Actualiza el informe.'; end if;
 j.archivo:=coalesce(j.archivo,public.aq_detalle_diario(p_chofer,p_dia));
 if j.archivo is distinct from p_archivo then raise exception 'Cambió el detalle. Vuelve a consultar.'; end if;
 p_nota:=nullif(btrim(p_nota,E' \t\n\r'),'');
 if length(p_nota)>500 then raise exception 'La nota supera los 500 caracteres.'; end if;
 if p_accion='reabrir' and j.estado='aprobada' then
   destino:='pendiente';
 elsif p_accion='observar' and j.estado='pendiente' then
   destino:='observada';
 elsif p_accion='aprobar' and j.estado in ('pendiente','observada') then
   destino:='aprobada';
   if coalesce(p_recepcion->>'efectivo','') !~ '^[0-9]{1,12}([.][0-9]{1,2})?$'
      or coalesce(p_recepcion->>'vacios','') !~ '^[0-9]{1,9}$' then raise exception 'Revisa los importes recibidos.'; end if;
   diferencia:=(p_recepcion->>'efectivo')::numeric<>j.efectivo or (p_recepcion->>'vacios')::numeric<>j.vacios
     or j.efectivo<>(j.resumen->>'esperado')::numeric or j.vacios<>(j.resumen->>'vacios')::numeric;
   for articulo in select a.value from jsonb_array_elements(j.archivo) u cross join lateral jsonb_array_elements(u.value->'productos') a loop
     clave:=(articulo->>'flota_id')||'/'||(articulo->>'producto_id');
     if coalesce(p_recepcion->'retornos'->>clave,'') !~ '^[0-9]{1,9}$' then raise exception 'Cuenta los retornos de cada producto.'; end if;
     if (articulo->>'saldo')::numeric is distinct from (p_recepcion->'retornos'->>clave)::numeric then diferencia:=true; end if;
   end loop;
   if (diferencia or j.estado='observada') and p_nota is null then raise exception 'Documenta la resolución de las diferencias.'; end if;
   j.recepcion:=p_recepcion;
 else raise exception 'Acción no válida para el estado actual.'; end if;
 if destino<>'aprobada' and p_nota is null then raise exception 'Indica el motivo.'; end if;
 evento:=jsonb_build_object('accion',p_accion,'estado',destino,'operador',operador,'fecha',now(),'nota',p_nota,'recepcion',j.recepcion);
 update public.liquidaciones_diarias set estado=destino,revision=j.revision+1,
   historial=j.historial||jsonb_build_array(evento),archivo=j.archivo,recepcion=j.recepcion
 where chofer_id=p_chofer and dia=p_dia;
 return j.revision+1;
end $$;
revoke all on function public.rpc_revisar_jornada(uuid,date,integer,text,text,jsonb,jsonb) from public,anon;
grant execute on function public.rpc_revisar_jornada(uuid,date,integer,text,text,jsonb,jsonb) to authenticated;

commit;