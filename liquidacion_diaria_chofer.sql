-- Ejecutar en Supabase antes de publicar el HTML. Declaración independiente del corte oficial.
begin;
-- Reglas comerciales para nuevas ventas. Sin precio de fábrica se conserva la comisión anterior.
alter table public.productos add column if not exists precio_fabrica numeric(14,2)
  check (precio_fabrica >= 0 and precio_fabrica < 1e12);
alter table public.entregas_detalles add column if not exists precio_fabrica numeric(14,2);
create or replace function public.aq_margen_fabrica() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if tg_op='INSERT' then
   select p.precio_fabrica into new.precio_fabrica from public.productos p
     join public.entregas e on e.id=new.entrega_id
     where p.id=new.producto_id and e.flota_id is not null and coalesce(e.estado,'Entregado')='Entregado';
 else
   new.precio_fabrica:=old.precio_fabrica;
 end if;
 if new.precio_fabrica is not null then
   new.comision_unitaria:=round(new.precio_unitario::numeric-new.precio_fabrica,2);
 end if;
 return new;
end $$;
drop trigger if exists aq_margen_fabrica on public.entregas_detalles;
create trigger aq_margen_fabrica before insert or update of precio_fabrica,precio_unitario,comision_unitaria
 on public.entregas_detalles for each row execute function public.aq_margen_fabrica();

-- La función existente registra el tipo de préstamo en una segunda operación.
-- La ausencia de compromiso identifica una solicitud por consumo desde el alta.
create or replace function public.aq_plazo_prestamo() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if tg_op='UPDATE' and new.fecha_compromiso is not distinct from old.fecha_compromiso
    and new.fecha_prestamo is not distinct from old.fecha_prestamo
    and new.tipo_prestamo is not distinct from old.tipo_prestamo
    and (new.estado_aprobacion is not distinct from old.estado_aprobacion or new.estado_aprobacion<>'Aprobado')
 then return new; end if;
 if new.fecha_compromiso is null then
   if tg_op='UPDATE' and new.tipo_prestamo is distinct from 'Por consumo' then
      raise exception 'Indica la fecha de devolución del préstamo temporal.';
   end if;
   new.tipo_prestamo:='Por consumo';
   if new.estado_aprobacion='Aprobado' and public.fn_aquapanel_es_propietario() is not true then
      raise exception 'Solo el propietario puede autorizar préstamos por consumo.';
   end if;
 elsif new.tipo_prestamo='Por consumo' then
   raise exception 'El préstamo por consumo no lleva fecha de devolución.';
 elsif new.fecha_prestamo is null or new.fecha_compromiso::date-new.fecha_prestamo::date not between 0 and 7 then
   raise exception 'Indica una fecha de devolución dentro de los siete días del préstamo.';
 end if;
 return new;
end $$;
do $instalar$
begin
 if to_regclass('public.prestamos') is not null then
   drop trigger if exists aq_plazo_prestamo on public.prestamos;
   create trigger aq_plazo_prestamo before insert or update of fecha_prestamo,fecha_compromiso,tipo_prestamo,estado_aprobacion
   on public.prestamos for each row execute function public.aq_plazo_prestamo();
 end if;
end $instalar$;

-- Cálculo único de cada revisión, sin duplicar ventas, movimientos de caja ni aportes.
create or replace function public.aq_comision_revisada(archivo jsonb,esperados integer,rec jsonb)
returns jsonb language plpgsql immutable set search_path=public,pg_temp as $$
declare
 recibidos integer:=(rec->>'vacios')::integer;
 competencia integer;
 faltantes integer:=greatest(esperados-recibidos,0);
 cobrables integer;
 ids jsonb:=coalesce(rec->'facturas','[]'::jsonb);
 base numeric;
 bruta numeric;
 seleccionadas int;
 it numeric;
begin
 if coalesce(rec->>'competencia','0') !~ '^[0-9]{1,9}$'
    or coalesce(rec->>'cobrables','0') !~ '^[0-9]{1,9}$'
    or jsonb_typeof(ids)<>'array' then raise exception 'Revisa los envases y facturas.'; end if;
 competencia:=coalesce((rec->>'competencia')::int,0);
 cobrables:=coalesce((rec->>'cobrables')::int,0);
 if competencia>recibidos then raise exception 'Los de competencia ya están incluidos en los vacíos recibidos.'; end if;
 if cobrables>faltantes then raise exception 'No puedes descontar más envases que los faltantes.'; end if;
 if faltantes>0 and not (rec ? 'cobrables') then raise exception 'Clasifica los faltantes antes de aprobar.'; end if;
 select coalesce(sum((v.value->>'comision')::numeric),0),
        coalesce(sum((v.value->>'total')::numeric) filter(where ids ? (v.value->>'id')),0),
        coalesce(sum(round((v.value->>'total')::numeric*0.03,2)) filter(where ids ? (v.value->>'id')),0),
        count(*) filter(where ids ? (v.value->>'id'))
 into bruta,base,it,seleccionadas
 from jsonb_array_elements(archivo) u cross join lateral jsonb_array_elements(u.value->'ventas') v;
 if seleccionadas<>jsonb_array_length(ids) then raise exception 'Hay facturas repetidas o ajenas al cierre.'; end if;
 return jsonb_build_object('bruta',round(bruta,2),'competencia',competencia,'etiquetas',competencia*1,
   'faltantes',faltantes,'cobrables',cobrables,'envases',cobrables::numeric*35,
   'base_it',base,'it',it,'neta',round(bruta,2)-competencia-cobrables::numeric*35-it);
end $$;
revoke all on function public.aq_comision_revisada(jsonb,integer,jsonb) from public,anon,authenticated;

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

-- Notas de ventas nuevas. Los abonos se aplican al saldo más antiguo del cliente.
create table if not exists public.aq_notas_credito (
 venta uuid primary key references public.entregas(id), cliente_id uuid not null,
 chofer_id uuid not null, flota_id uuid not null, cliente text, fecha timestamptz not null,
 importe numeric(14,2) not null, pendiente numeric(14,2) not null check(pendiente between 0 and importe)
);
create index if not exists aq_notas_cliente on public.aq_notas_credito(cliente_id,fecha) where pendiente>0;
create table if not exists public.aq_recuperaciones (
 abono text not null, venta uuid references public.aq_notas_credito(venta),
 fecha timestamptz not null, importe numeric(14,2) not null check(importe>0),
 aplicado date, primary key(abono,venta)
);
create table if not exists public.aq_aportes_cierre (
 chofer_id uuid, dia date, flota_id uuid not null, primary key(chofer_id,dia), unique(flota_id,dia)
);
alter table public.aq_notas_credito enable row level security;
alter table public.aq_recuperaciones enable row level security;
alter table public.aq_aportes_cierre enable row level security;
revoke all on public.aq_notas_credito,public.aq_recuperaciones,public.aq_aportes_cierre from public,anon,authenticated;

alter table public.clientes add column if not exists cobro_mensual boolean not null default false;
alter table public.aq_notas_credito add column if not exists mensual boolean not null default false;
create or replace function public.aq_plazo_cliente() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if (case when tg_op='INSERT' then new.cobro_mensual else new.cobro_mensual is distinct from old.cobro_mensual end)
 and (public.fn_aquapanel_usuario_activo() and not public.fn_aquapanel_es_chofer() and
 (public.fn_aquapanel_es_propietario() or public.fn_aquapanel_tiene_permiso('clientes.editar'))) is not true
 then raise exception 'Sin permiso para cambiar el plazo'; end if;
 return new;
end $$;
drop trigger if exists aq_plazo_cliente on public.clientes;
create trigger aq_plazo_cliente before insert or update of cobro_mensual on public.clientes for each row execute function public.aq_plazo_cliente();

create or replace function public.aq_nota_venta() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare vendedor uuid;
begin
 if tg_op='UPDATE' and exists(select 1 from public.aq_notas_credito where venta=old.id) then
   if row(old.total,old.estado,old.cliente_id,old.flota_id,old.metodo_pago) is distinct from
      row(new.total,new.estado,new.cliente_id,new.flota_id,new.metodo_pago) then
     raise exception 'Esta venta tiene una nota vinculada. Revisa la cobranza antes de modificarla.';
   end if;
   return new;
 end if;
 if tg_op='UPDATE' and old.metodo_pago='Crédito' and coalesce(old.estado,'Entregado')='Entregado' then return new; end if;
 if new.metodo_pago='Crédito' and coalesce(new.estado,'Entregado')='Entregado' and new.total>0 then
   select chofer_id into vendedor from public.flota where id=new.flota_id;
   if vendedor is null then return new; end if;
   if new.cliente_id is null then raise exception 'Selecciona un cliente para vender a crédito.'; end if;
   insert into public.aq_notas_credito values(new.id,new.cliente_id,vendedor,new.flota_id,new.cliente,new.created_at,new.total,new.total,
     coalesce((select cobro_mensual from public.clientes where id=new.cliente_id),false));
 end if;
 return new;
end $$;
drop trigger if exists aq_nota_venta on public.entregas;
create trigger aq_nota_venta after insert or update of estado,metodo_pago,total,cliente_id,flota_id on public.entregas
 for each row execute function public.aq_nota_venta();

create or replace function public.aq_aplicar_abono() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare n public.aq_notas_credito; resto numeric; parte numeric;
begin
 if tg_op<>'INSERT' then
   if exists(select 1 from public.aq_recuperaciones where abono=old.id::text) then
     raise exception 'El abono ya está aplicado a una nota de venta.';
   end if;
   return old;
 end if;
 resto:=new.monto;
 if new.cliente_id is null or resto is null or resto<=0 then return new; end if;
 for n in select * from public.aq_notas_credito where cliente_id=new.cliente_id and pendiente>0
   and fecha<=new.created_at order by fecha,venta for update loop
   parte:=least(resto,n.pendiente);
   insert into public.aq_recuperaciones(abono,venta,fecha,importe) values(new.id::text,n.venta,new.created_at,parte);
   update public.aq_notas_credito set pendiente=pendiente-parte where venta=n.venta;
   resto:=resto-parte;
   exit when resto<=0;
 end loop;
 return new;
end $$;
drop trigger if exists aq_aplicar_abono on public.abonos;
create trigger aq_aplicar_abono after insert or delete or update of monto,cliente_id on public.abonos
 for each row execute function public.aq_aplicar_abono();

create or replace function public.rpc_notas_jornada() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare administrador boolean;
begin
 if public.fn_aquapanel_usuario_activo() is not true then raise exception 'Sin acceso'; end if;
 administrador:=(public.fn_aquapanel_es_propietario() or public.fn_aquapanel_tiene_permiso('flota.ver')
   or public.fn_aquapanel_tiene_permiso('flota.cerrar_ruta')) and public.fn_aquapanel_es_chofer() is not true;
 return (select coalesce(jsonb_agg(jsonb_build_object('venta',n.venta,'cliente_id',n.cliente_id,
   'cliente',n.cliente,'chofer',ch.nombre,'chofer_id',n.chofer_id,'flota_id',n.flota_id,
   'mensual',n.mensual,'fecha',(n.fecha at time zone 'America/La_Paz')::date,
   'vence',case when n.mensual then (date_trunc('month',n.fecha at time zone 'America/La_Paz')+interval '1 month')::date-1
    else (n.fecha at time zone 'America/La_Paz')::date+1 end,'pendiente',n.pendiente,'importe',n.importe)
   order by n.fecha,n.venta),'[]') from public.aq_notas_credito n join public.choferes ch on ch.id=n.chofer_id
   where n.pendiente>0 and (administrador or (public.fn_aquapanel_es_chofer() and n.chofer_id=public.fn_aquapanel_chofer_actual())));
end $$;
revoke all on function public.rpc_notas_jornada() from public,anon;
grant execute on function public.rpc_notas_jornada() to authenticated;

-- Sin argumentos devuelve la vista previa. La confirmación exige los mismos totales.
-- Recargas. La recepción y el despacho se confirman en la misma transacción.
create table if not exists public.aq_retornos (
 solicitud uuid primary key, chofer uuid not null, flota uuid not null,
 declarados int not null check(declarados between 0 and 99999),
 canastos int not null check(canastos between 0 and 99999),
 competencia int not null check(competencia between 0 and declarados),
 previos int not null check(previos between 0 and 99999),
 recibidos int check(recibidos between 0 and 99999),
 rechazados int check(rechazados between 0 and recibidos),
 canastos_recibidos int check(canastos_recibidos between 0 and 99999),
 competencia_recibida int check(competencia_recibida between 0 and recibidos),
 previos_recibidos int check(previos_recibidos between 0 and 99999),
 fecha date, operador text, detalle text
);
alter table public.aq_retornos add column if not exists recibido_en timestamptz;
create index if not exists aq_retornos_flota on public.aq_retornos(flota,recibido_en);
create or replace function public.rpc_retornos_ruta(p_flota uuid,p_desde timestamptz) returns bigint
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
 if (public.fn_aquapanel_usuario_activo() and not public.fn_aquapanel_es_chofer() and
 (public.fn_aquapanel_es_propietario() or public.fn_aquapanel_tiene_permiso('flota.cerrar_ruta'))) is not true
 then raise exception 'Sin permiso para cerrar la ruta'; end if;
 return (select coalesce(sum(recibidos),0) from public.aq_retornos
 where flota=p_flota and recibido_en>coalesce(p_desde,'-infinity'::timestamptz));
end $$;
revoke all on function public.rpc_retornos_ruta(uuid,timestamptz) from public,anon;
grant execute on function public.rpc_retornos_ruta(uuid,timestamptz) to authenticated;

create index if not exists aq_retornos_dia on public.aq_retornos(chofer,fecha);
alter table public.aq_retornos enable row level security;
revoke all on public.aq_retornos from public,anon,authenticated;

create or replace function public.aq_proteger_caja() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if public.fn_aquapanel_es_chofer() then raise exception 'Solo administración gestiona la caja chica.'; end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;

create or replace function public.aq_control_solicitud() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if tg_op='INSERT' then
   perform set_config('agua.solicitud',new.id::text,true);
 elsif new.estado='Despachada' and old.estado is distinct from new.estado and
   exists(select from public.aq_retornos where solicitud=new.id and fecha is null) then
   raise exception 'Confirma los retornos antes de despachar.';
 end if;
 return new;
end $$;
do $$
begin
 if to_regclass('public.solicitudes_producto') is not null then
   drop trigger if exists aq_control_solicitud on public.solicitudes_producto;
   create trigger aq_control_solicitud after insert or update of estado on public.solicitudes_producto
   for each row execute function public.aq_control_solicitud();
 end if;
 if to_regclass('public.caja_chica_movimientos') is not null then
   drop trigger if exists aq_proteger_caja on public.caja_chica_movimientos;
   create trigger aq_proteger_caja before insert or update or delete on public.caja_chica_movimientos
   for each row execute function public.aq_proteger_caja();
 end if;
end $$;

create or replace function public.rpc_solicitar_recarga(p_flota_id uuid,p_chofer_id uuid,p_solicitado_por text,
 p_notas text,p_prioridad text,p_items jsonb,p_retorno jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare
 v int:=(p_retorno->>'v')::int; k int:=(p_retorno->>'k')::int;
 c int:=(p_retorno->>'c')::int; d int:=(p_retorno->>'d')::int;
 resultado jsonb; sid uuid;
begin
 if (public.fn_aquapanel_usuario_activo() and public.fn_aquapanel_es_chofer()
   and public.fn_aquapanel_chofer_actual()=p_chofer_id) is not true
   or not exists(select from public.flota where id=p_flota_id and chofer_id=p_chofer_id)
   then raise exception 'Camioneta no asignada'; end if;
 perform set_config('agua.solicitud','',true);
 resultado:=to_jsonb(public.rpc_crear_solicitud_producto(p_flota_id=>p_flota_id,p_chofer_id=>p_chofer_id,
 p_solicitado_por=>p_solicitado_por,p_notas=>concat(format('Entrega %s vacíos · %s competencia · %s canastillos · %s rechazos previos',v,c,k,d),
 case when p_notas is not null then ' — '||p_notas end),p_prioridad=>p_prioridad,p_items=>p_items));
 sid:=nullif(current_setting('agua.solicitud',true),'')::uuid;
 if not exists(select from public.solicitudes_producto where id=sid and chofer_id=p_chofer_id and flota_id=p_flota_id)
 then raise exception 'No se pudo vincular la solicitud'; end if;
 insert into public.aq_retornos(solicitud,chofer,flota,declarados,canastos,competencia,previos)
 values(sid,p_chofer_id,p_flota_id,v,k,c,d);
 return resultado;
end $$;

create or replace function public.rpc_despachar_recarga(p_id uuid,p_recepcion jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare
 x public.aq_retornos; hoy date:=(now() at time zone 'America/La_Paz')::date;
 v int:=(p_recepcion->>'v')::int; k int:=(p_recepcion->>'k')::int;
 c int:=(p_recepcion->>'c')::int; d int:=(p_recepcion->>'d')::int;
 z int:=(p_recepcion->>'z')::int; resultado jsonb; nota text; motivo text;
begin
 if (public.fn_aquapanel_usuario_activo() and not public.fn_aquapanel_es_chofer() and
 (public.fn_aquapanel_es_propietario() or public.fn_aquapanel_tiene_permiso('solicitudes.resolver'))) is not true
 then raise exception 'Sin permiso para despachar'; end if;
 select * into x from public.aq_retornos where solicitud=p_id for update;
 if not found or x.fecha is not null then raise exception 'Solicitud sin retorno pendiente'; end if;
 perform pg_advisory_xact_lock(hashtext(x.chofer::text), hoy-date '2000-01-01');
 if exists(select from public.liquidaciones_diarias where dia=hoy and chofer_id=x.chofer)
 or not exists(select from public.flota where id=x.flota and chofer_id=x.chofer)
 or not exists(select from public.solicitudes_producto where id=p_id and estado='Aprobada' and chofer_id=x.chofer and flota_id=x.flota for update)
 then raise exception 'Jornada cerrada, asignación modificada o solicitud no aprobada'; end if;
 if num_nulls(v,k,c,d,z)>0 or z>v or c>v or least(v,k,c,d,z)<0 or greatest(v,k,d)>99999
 then raise exception 'Revisa el conteo recibido'; end if;
 motivo:=nullif(trim(p_recepcion->>'motivo'),'');
 if (z>0 or (v,k,c,d)<>(x.declarados,x.canastos,x.competencia,x.previos)) and motivo is null
 then raise exception 'Explica el rechazo o la diferencia'; end if;
 nota:=format('Fábrica recibió %s aptos y %s rechazados · %s competencia · %s canastillos · %s rechazos previos',v-z,z,c,k,d)
 ||coalesce(' — '||left(motivo,120),'');
 update public.aq_retornos set fecha=hoy,recibido_en=now(),operador=public.fn_aquapanel_operador_actual(),detalle=nota,
 recibidos=v,canastos_recibidos=k,competencia_recibida=c,previos_recibidos=d,rechazados=z where solicitud=p_id;
 -- Rechazo solo clasifica. La salida del saldo físico incluye todos los recibidos.
 if v+d>0 and (public.fn_aquapanel_es_propietario() or public.fn_aquapanel_tiene_permiso('botellones.registrar')) is not true
 then raise exception 'Falta permiso para registrar botellones'; end if;
 if d>0 then perform public.rpc_registrar_movimiento_botellones(x.chofer,x.flota,'Devolucion rechazado','Devolucion rechazo',d,hoy,nota); end if;
 if v>0 then perform public.rpc_registrar_movimiento_botellones(x.chofer,x.flota,'Devolucion','Salida',v,hoy,nota); end if;
 if z>0 then perform public.rpc_registrar_movimiento_botellones(x.chofer,x.flota,'Rechazado','Rechazo',z,hoy,nota); end if;
 resultado:=to_jsonb(public.rpc_resolver_solicitud_producto(p_solicitud_id=>p_id,p_estado=>'Despachada',
 p_respuesta=>nota,p_usuario=>public.fn_aquapanel_operador_actual(),p_items=>null));
 if not exists(select from public.solicitudes_producto where id=p_id and estado='Despachada')
 then raise exception 'Despacho incompleto'; end if;
 return resultado;
end $$;
revoke all on function public.rpc_solicitar_recarga(uuid,uuid,text,text,text,jsonb,jsonb), public.rpc_despachar_recarga(uuid,jsonb) from public,anon;
grant execute on function public.rpc_solicitar_recarga(uuid,uuid,text,text,text,jsonb,jsonb), public.rpc_despachar_recarga(uuid,jsonb) to authenticated;

create or replace function public.rpc_retorno_pendiente(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
 if (public.fn_aquapanel_usuario_activo() and not public.fn_aquapanel_es_chofer() and
 (public.fn_aquapanel_es_propietario() or public.fn_aquapanel_tiene_permiso('solicitudes.resolver'))) is not true
 then raise exception 'Sin permiso para despachar'; end if;
 return (select jsonb_build_object('v',declarados,'k',canastos,'c',competencia,'d',previos)
 from public.aq_retornos where solicitud=p_id and fecha is null);
end $$;
revoke all on function public.rpc_retorno_pendiente(uuid) from public,anon;
grant execute on function public.rpc_retorno_pendiente(uuid) to authenticated;

-- Fechas de Bolivia con actividad sin declaración ni corte administrativo.
create or replace function public.aq_pendientes(c uuid) returns date[]
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare hoy date:=(now() at time zone 'America/La_Paz')::date; corte timestamptz;
begin
 if to_regclass('public.liquidaciones_ruta') is not null then
   execute 'select max(fecha_hasta) from public.liquidaciones_ruta where chofer_id=$1' into corte using c;
 end if;
 return array(
   with unidades as (select id from public.flota where chofer_id=c),
   actividad as (
     select created_at instante from public.entregas where flota_id in (select id from unidades) and coalesce(estado,'Entregado')='Entregado'
     union all select created_at from public.abonos where chofer_id=c or (chofer_id is null and flota_id in (select id from unidades))
     union all select created_at from public.movimientos_caja where tipo='egreso' and (chofer_id=c or (chofer_id is null and flota_id in (select id from unidades)))
     union all select recibido_en from public.aq_retornos where chofer=c and (recibidos+canastos_recibidos+previos_recibidos)>0
   ), dias as (select distinct (instante at time zone 'America/La_Paz')::date dia from actividad)
   select dia from dias where dia<hoy and (corte is null or dia>(corte at time zone 'America/La_Paz')::date)
     and not exists(select from public.liquidaciones_diarias l where l.chofer_id=c and l.dia=dias.dia)
   order by dia desc
 );
end $$;
revoke all on function public.aq_pendientes(uuid) from public,anon,authenticated;

create or replace function public.aq_cerrar_fecha(p_dia date,
  p_resumen jsonb default null, p_efectivo numeric default null,
  p_vacios integer default null, p_nota text default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c uuid := public.fn_aquapanel_chofer_actual();
  d date := p_dia;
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
  perform pg_advisory_xact_lock(hashtext(c::text),-987654);
  select * into registro from public.liquidaciones_diarias where chofer_id=c and dia=d;
  if found then return to_jsonb(registro); end if;
  if d<>(now() at time zone 'America/La_Paz')::date and not(d=any(public.aq_pendientes(c))) then
    raise exception 'Fecha sin actividad pendiente o ya incluida en un corte.';
  end if;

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

  select r||jsonb_build_object('retornos',coalesce(sum(recibidos),0),
   'rechazos_recarga',coalesce(sum(rechazados),0),'canastillos',coalesce(sum(canastos_recibidos),0),
   'competencia_recarga',coalesce(sum(competencia_recibida),0),'vacios_ventas',r->'vacios',
   'vacios',greatest(0,(r->>'vacios')::bigint-coalesce(sum(recibidos),0)))
   into r from public.aq_retornos where chofer=c and fecha=d;
  -- La venta fija el vendedor. El cobro cuenta una vez en su siguiente cierre.
  r:=r||jsonb_build_object(
    'credito_retenido',(select coalesce(sum(importe),0) from public.aq_notas_credito where chofer_id=c and fecha>=inicio and fecha<fin),
    'mantenimiento',case when (r->>'entregas')::int>0 then 50 else 0 end,
    'unidades_aporte',(select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'nombre',f.nombre) order by f.id),'[]')
      from public.flota f where f.chofer_id=c and exists(select 1 from public.entregas e where e.flota_id=f.id
        and e.created_at>=inicio and e.created_at<fin and coalesce(e.estado,'Entregado')='Entregado')));
  select r||jsonb_build_object('recuperado',coalesce(sum(a.importe),0),'recuperaciones',
      coalesce(jsonb_agg(jsonb_build_object('venta',n.venta,'cliente',n.cliente,'monto',a.importe,'abono',a.abono)
        order by a.fecha,a.abono,a.venta),'[]')) into r
    from public.aq_recuperaciones a join public.aq_notas_credito n on n.venta=a.venta
    where n.chofer_id=c and a.aplicado is null and a.fecha<fin;
  if p_resumen is null then return jsonb_build_object('resumen',r); end if;
  if coalesce(p_resumen->>'competencia','0') !~ '^[0-9]{1,9}$' then raise exception 'Revisa los vacíos de la competencia.'; end if;
  if coalesce((p_resumen->>'competencia')::int,0)>p_vacios then raise exception 'Los de competencia son parte del total de vacíos.'; end if;
  if r <> (p_resumen-'competencia') then raise exception 'Cambió la jornada. Actualiza y revisa los importes.'; end if;
  if p_efectivo is null or p_efectivo < 0 or p_efectivo >= 1e12 or round(p_efectivo,2) <> p_efectivo
     or p_vacios is null or p_vacios < 0 or length(nota_limpia)>500 then
    raise exception 'Revisa el efectivo, los vacíos y la observación.';
  end if;
  if (p_efectivo <> (r->>'esperado')::numeric or p_vacios <> (r->>'vacios')::bigint)
     and nota_limpia is null then raise exception 'Explica la diferencia antes de cerrar.'; end if;
  r:=r||jsonb_build_object('competencia',coalesce((p_resumen->>'competencia')::int,0));
  update public.aq_recuperaciones a set aplicado=d from jsonb_array_elements(r->'recuperaciones') x
    where a.venta=(x->>'venta')::uuid and a.abono=x->>'abono' and a.aplicado is null;
  insert into public.liquidaciones_diarias(chofer_id,dia,nombre,resumen,efectivo,vacios,nota)
    values (c,d,(select nombre from public.choferes where id=c),r,p_efectivo,p_vacios,nota_limpia)
    returning * into registro;
  return to_jsonb(registro);
end $$;
revoke all on function public.aq_cerrar_fecha(date,jsonb,numeric,integer,text) from public,anon,authenticated;

create or replace function public.rpc_jornada_fecha(p_dia date default null,p_resumen jsonb default null,
 p_efectivo numeric default null,p_vacios integer default null,p_nota text default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare hoy date:=(now() at time zone 'America/La_Paz')::date;
 d date:=coalesce(p_dia,hoy); c uuid:=public.fn_aquapanel_chofer_actual(); j jsonb;
begin
 j:=public.aq_cerrar_fecha(d,p_resumen,p_efectivo,p_vacios,p_nota);
 return j||jsonb_build_object('hoy',hoy,'pendientes',public.aq_pendientes(c),
  'inventario',coalesce(j->'archivo',public.aq_detalle_diario(c,d)));
end $$;
revoke all on function public.rpc_jornada_fecha(date,jsonb,numeric,integer,text) from public,anon;
grant execute on function public.rpc_jornada_fecha(date,jsonb,numeric,integer,text) to authenticated;

create or replace function public.rpc_jornada_chofer(
 p_resumen jsonb default null,p_efectivo numeric default null,p_vacios integer default null,p_nota text default null
) returns jsonb language sql security definer set search_path=public,pg_temp as $$
 select public.aq_cerrar_fecha((now() at time zone 'America/La_Paz')::date,p_resumen,p_efectivo,p_vacios,p_nota)
$$;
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
create table if not exists public.aq_correcciones_flota (
 lote bigint not null, flota_id uuid not null, producto_id uuid not null,
 antes integer not null, despues integer not null, motivo text not null,
 operador text not null, creado timestamptz not null default now(),
 primary key(lote,flota_id,producto_id)
);
alter table public.aq_correcciones_flota enable row level security;
revoke all on public.aq_correcciones_flota from public,anon,authenticated;

-- Conteo físico. Cambiar ambas cantidades conserva la diferencia ya vendida.
create or replace function public.rpc_corregir_stock_flota(
 p_flota uuid,p_producto uuid,p_esperado integer,p_nuevo integer,p_motivo text
) returns integer language plpgsql security definer set search_path=public,pg_temp as $$
declare fila public.flota_stock%rowtype; conductor uuid;
begin
 if (public.fn_aquapanel_usuario_activo() and public.fn_aquapanel_es_propietario()) is not true
 then raise exception 'Solo el propietario puede corregir cantidades'; end if;
 if p_nuevo is null or p_nuevo<0 or p_esperado is null or p_nuevo=p_esperado
 or coalesce(length(btrim(p_motivo)),0) not between 3 and 250
 then raise exception 'Revisa la cantidad y el motivo'; end if;
 select chofer_id into conductor from public.flota where id=p_flota and estado='ruta' for update;
 if not found then raise exception 'La camioneta ya no está en ruta'; end if;
 select * into strict fila from public.flota_stock
 where flota_id=p_flota and producto_id=p_producto for update;
 if fila.cantidad_actual is distinct from p_esperado or fila.cantidad_inicial is null
 then raise exception 'Cambió el saldo. Vuelve a abrir la camioneta'; end if;
 if exists(select 1 from public.liquidaciones_diarias where chofer_id=conductor
    and dia=(now() at time zone 'America/La_Paz')::date)
 then raise exception 'La jornada ya fue enviada. Revisa la liquidación antes de corregir'; end if;
 insert into public.aq_correcciones_flota(lote,flota_id,producto_id,antes,despues,motivo,operador)
 values(txid_current(),p_flota,p_producto,p_esperado,p_nuevo,btrim(p_motivo),public.fn_aquapanel_operador_actual());
 update public.flota_stock set cantidad_inicial=cantidad_inicial-p_esperado+p_nuevo,cantidad_actual=p_nuevo
 where flota_id=p_flota and producto_id=p_producto;
 return p_nuevo;
end $$;
revoke all on function public.rpc_corregir_stock_flota(uuid,uuid,integer,integer,text) from public,anon;
grant execute on function public.rpc_corregir_stock_flota(uuid,uuid,integer,integer,text) to authenticated;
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

-- El saldo se conserva en el vehículo. La nota solo observa movimientos.
create table if not exists public.aq_saldos_stock(
 flota_id uuid,producto_id uuid,dia date,inicial numeric,final numeric,
 primary key(flota_id,producto_id,dia)
);
alter table public.aq_saldos_stock enable row level security;
revoke all on public.aq_saldos_stock from public,anon,authenticated;
create or replace function public.aq_saldo_stock() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 insert into public.aq_saldos_stock values(coalesce(new.flota_id,old.flota_id),coalesce(new.producto_id,old.producto_id),
  (now() at time zone 'America/La_Paz')::date,coalesce(old.cantidad_actual,0),coalesce(new.cantidad_actual,0))
 on conflict(flota_id,producto_id,dia) do update set final=excluded.final;
 return null;
end $$;
drop trigger if exists aq_saldo_stock on public.flota_stock;
create trigger aq_saldo_stock after insert or delete or update of cantidad_actual on public.flota_stock
 for each row execute function public.aq_saldo_stock();
insert into public.aq_saldos_stock
 select flota_id,producto_id,(now() at time zone 'America/La_Paz')::date,null,sum(cantidad_actual)
 from public.flota_stock group by flota_id,producto_id on conflict do nothing;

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
 select a.flota_id,a.producto_id,a.cantidad,dense_rank() over(partition by a.flota_id order by a.lote) despacho,
 exists(select from public.aq_correcciones_flota z where z.lote=a.lote and z.flota_id=a.flota_id and z.producto_id=a.producto_id) ajuste
 from public.cargas_diarias a join unidades u on u.id=a.flota_id cross join periodo
 where a.creado>=ini and a.creado<fin
), articulos as (
 select v.flota_id,t.producto_id,t.cantidad,t.precio_unitario,t.precio_fabrica
 from ventas v join public.entregas_detalles t on t.entrega_id=v.id
), saldos as (
 select distinct on (s.flota_id,s.producto_id) s.* from public.aq_saldos_stock s
 join unidades u on u.id=s.flota_id where s.dia<=d order by s.flota_id,s.producto_id,s.dia desc
), productos_dia as (
 select flota_id,producto_id from saldos where final>0
 union select flota_id,producto_id from articulos union select flota_id,producto_id from cargas
 union select s.flota_id,s.producto_id from public.flota_stock s join unidades u on u.id=s.flota_id
 where d=(now() at time zone 'America/La_Paz')::date and (s.cantidad_actual>0 or exists(select 1 from ventas v where v.flota_id=s.flota_id))
), base as (
 select x.flota_id,x.producto_id,p.nombre,
 case when s.dia=d then s.inicial else s.final end apertura,
 coalesce((select sum(k.cantidad) from cargas k where k.flota_id=x.flota_id and k.producto_id=x.producto_id),0) carga,
 coalesce((select sum(t.cantidad) from articulos t where t.flota_id=x.flota_id and t.producto_id=x.producto_id),0) vendido,
 (select jsonb_agg(jsonb_build_array(a.cantidad,a.precio_unitario,a.precio_fabrica) order by a.precio_unitario,a.cantidad,a.precio_fabrica)
  from articulos a where a.flota_id=x.flota_id and a.producto_id=x.producto_id) precios,
 (select jsonb_agg(case when k.ajuste then jsonb_build_array(k.despacho,k.cantidad,'ajuste')
  else jsonb_build_array(k.despacho,k.cantidad) end order by k.despacho,k.cantidad)
  from cargas k where k.flota_id=x.flota_id and k.producto_id=x.producto_id) cargas,
 s.final saldo
 from productos_dia x left join public.productos p on p.id=x.producto_id
 left join saldos s on s.flota_id=x.flota_id and s.producto_id=x.producto_id
), detalle as (
 select b.*,coalesce(apertura,saldo+vendido-carga) anterior,
 coalesce(apertura+carga,saldo+vendido) disponible from base b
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
 unidad uuid;
 anterior uuid;
 aporte numeric;
 retenido numeric;
 recuperado numeric;
 calculo jsonb;
 resultado jsonb;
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
   if coalesce((j.resumen->>'competencia')::int,0)>0 and not (p_recepcion ? 'competencia') then raise exception 'Confirma los vacíos de competencia.'; end if;
   p_recepcion:=p_recepcion||jsonb_build_object('calculo',public.aq_comision_revisada(j.archivo,(j.resumen->>'vacios')::int,p_recepcion));
   if (p_recepcion->'calculo'->>'competencia')::int<>coalesce((j.resumen->>'competencia')::int,0) then diferencia:=true; end if;
   if (diferencia or j.estado='observada') and p_nota is null then raise exception 'Documenta la resolución de las diferencias.'; end if;
   -- Las declaraciones anteriores a esta versión mantienen sus reglas originales.
   if j.resumen ? 'mantenimiento' then
     aporte:=(j.resumen->>'mantenimiento')::numeric;
     retenido:=(j.resumen->>'credito_retenido')::numeric;
     recuperado:=(j.resumen->>'recuperado')::numeric;
     if aporte>0 then
       unidad:=nullif(p_recepcion->>'unidad_aporte','')::uuid;
       if unidad is null and jsonb_array_length(j.resumen->'unidades_aporte')=1 then
         unidad:=(j.resumen->'unidades_aporte'->0->>'id')::uuid;
       end if;
       if not exists(select 1 from jsonb_array_elements(j.resumen->'unidades_aporte') f where (f->>'id')::uuid=unidad)
         then raise exception 'Selecciona la camioneta para el aporte diario.'; end if;
       select flota_id into anterior from public.aq_aportes_cierre where chofer_id=p_chofer and dia=p_dia;
       if anterior is not null and anterior<>unidad then raise exception 'Esta jornada ya aportó a otra camioneta.'; end if;
       if anterior is null then
         insert into public.aq_aportes_cierre values(p_chofer,p_dia,unidad) on conflict do nothing;
         if not found then raise exception 'Esta camioneta ya recibió un aporte de otra jornada. Revisa caja chica.'; end if;
         select to_jsonb(public.rpc_aporte_diario_caja_chica(p_flota_id=>unidad,p_fecha=>p_dia,
           p_monto=>aporte,p_registrado_por=>operador)) into resultado;
         if resultado is null or resultado->>'success'='false' or resultado->>'error' is not null then
           raise exception 'No se confirmó el aporte de caja chica. Revisa los permisos.';
         end if;
       end if;
       if (select count(*) from public.v_caja_chica_detalle where flota_id=unidad and fecha=p_dia and tipo='Aporte')<>1
          or not exists(select 1 from public.v_caja_chica_detalle where flota_id=unidad and fecha=p_dia and tipo='Aporte' and monto=aporte)
         then raise exception 'Verifica el aporte de Bs 50 en caja chica. No se guardó la aprobación.'; end if;
     end if;
     calculo:=p_recepcion->'calculo';
     if coalesce((j.resumen->>'competencia_recarga')::int,0)>0 then
       calculo:=calculo||jsonb_build_object(
        'competencia',(calculo->>'competencia')::int+(j.resumen->>'competencia_recarga')::int,
        'etiquetas',(calculo->>'etiquetas')::int+(j.resumen->>'competencia_recarga')::int,
        'neta',(calculo->>'neta')::numeric-(j.resumen->>'competencia_recarga')::int);
     end if;
     calculo:=calculo||jsonb_build_object('credito_retenido',retenido,'recuperado',recuperado,
       'disponible',(calculo->>'bruta')::numeric-retenido+recuperado,'mantenimiento',aporte,
       'neta',(calculo->>'neta')::numeric-retenido+recuperado-aporte);
     p_recepcion:=p_recepcion||jsonb_build_object('calculo',calculo,'unidad_aporte',unidad);
   end if;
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
