-- Ejecutar una vez en el SQL Editor del proyecto de AguaPanel.
-- La pantalla de acceso solo recibe nombres abreviados, sin abrir las tablas.
begin;

create or replace function public.rpc_choferes_en_ruta()
returns table (nombre text)
language sql stable security definer
set search_path = ''
as $$
  with en_ruta as (
    select regexp_split_to_array(btrim(c.nombre), '[[:space:]]+') as partes,
           upper(btrim(c.codigo::text)) as codigo
    from public.choferes c
    where c.activo is not false
      and exists (
        select 1 from public.flota f
        where f.chofer_id = c.id and f.estado = 'ruta'
      )
  ), visibles as (
    select case
      when partes[1] ~ '^[[:alpha:]ÁÉÍÓÚÜÑáéíóúüñ-]{1,32}$'
      then partes[1] || case when partes[2] ~ '^[[:alpha:]ÁÉÍÓÚÜÑáéíóúüñ]'
                             then ' ' || upper(left(partes[2],1)) || '.' else '' end
    end as alias_publico, codigo
    from en_ruta
  )
  select case when alias_publico is null
                    or strpos(upper(alias_publico), nullif(codigo,'')) > 0
              then 'Chofer' else alias_publico end as nombre
  from visibles
  order by 1
$$;

revoke all on function public.rpc_choferes_en_ruta() from public;
grant execute on function public.rpc_choferes_en_ruta() to anon, authenticated;
notify pgrst, 'reload schema';
commit;
