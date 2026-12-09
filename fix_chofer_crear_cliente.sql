-- ============================================================================
-- PERMITIR AL CHOFER REGISTRAR CLIENTES NUEVOS DE FORMA SEGURA (AQUAPANEL_V4)
-- Seguro para ejecutar en Supabase SQL Editor (idempotente).
-- Mantiene intacta la política RLS aquapanel_v4_admin_insert sobre clientes y
-- expone una RPC SECURITY DEFINER controlada para la ruta activa del chofer.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_chofer_crear_cliente(
  p_flota_id uuid,
  p_nombre character varying,
  p_telefono character varying DEFAULT NULL,
  p_tipo_cliente character varying DEFAULT 'Minorista',
  p_lat numeric DEFAULT NULL,
  p_lng numeric DEFAULT NULL,
  p_direccion text DEFAULT NULL,
  p_dia_visita character varying DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_flota public.flota%ROWTYPE;
  v_ruta_id uuid;
  v_tipo text;
  v_nombre text;
  v_cliente public.clientes%ROWTYPE;
BEGIN
  IF public.fn_aquapanel_seguridad_activa() THEN
    IF NOT public.fn_aquapanel_usuario_activo() THEN
      RAISE EXCEPTION 'Usuario no autorizado' USING ERRCODE = '42501';
    END IF;

    IF public.fn_aquapanel_es_chofer() THEN
      PERFORM public.fn_aquapanel_exigir_flota_chofer(p_flota_id);
    ELSE
      PERFORM public.fn_aquapanel_validar_operacion_admin('clientes.crear');
    END IF;
  END IF;

  v_nombre := NULLIF(trim(COALESCE(p_nombre, '')), '');
  IF v_nombre IS NULL THEN
    RAISE EXCEPTION 'El nombre del cliente es obligatorio' USING ERRCODE = '22023';
  END IF;

  IF p_flota_id IS NULL THEN
    RAISE EXCEPTION 'Se requiere una ruta activa para registrar el cliente' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_flota
  FROM public.flota
  WHERE id = p_flota_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Flota no encontrada' USING ERRCODE = '22023';
  END IF;

  v_tipo := initcap(lower(trim(COALESCE(p_tipo_cliente, 'Minorista'))));
  IF v_tipo NOT IN ('Minorista', 'Mayorista', 'Especial') THEN
    v_tipo := 'Minorista';
  END IF;

  v_ruta_id := v_flota.ruta_id;
  IF v_ruta_id IS NULL THEN
    SELECT r.id INTO v_ruta_id
    FROM public.rutas r
    WHERE lower(trim(r.nombre)) = lower(trim(v_flota.nombre))
       OR (v_flota.chofer_id IS NOT NULL AND r.chofer_id = v_flota.chofer_id AND r.activa = true)
    ORDER BY (lower(trim(r.nombre)) = lower(trim(v_flota.nombre))) DESC, r.created_at DESC
    LIMIT 1;
  END IF;

  INSERT INTO public.clientes (
    nombre,
    telefono,
    tipo_cliente,
    latitud,
    longitud,
    direccion,
    ruta_id,
    zona,
    dia_visita,
    saldo_envases_prestados,
    saldo_pendiente,
    activo
  ) VALUES (
    v_nombre,
    NULLIF(trim(COALESCE(p_telefono, '')), ''),
    v_tipo,
    p_lat,
    p_lng,
    NULLIF(trim(COALESCE(p_direccion, '')), ''),
    v_ruta_id,
    v_flota.nombre,
    NULLIF(trim(COALESCE(p_dia_visita, '')), ''),
    0,
    0,
    true
  )
  RETURNING * INTO v_cliente;

  RETURN jsonb_build_object(
    'success', true,
    'cliente', to_jsonb(v_cliente)
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_chofer_crear_cliente(
  uuid, character varying, character varying, character varying, numeric, numeric, text, character varying
) TO authenticated;

INSERT INTO public.aquapanel_rpc_permisos (rpc_nombre, permiso_codigo, admite_chofer, requiere_revision, descripcion)
VALUES (
  'rpc_chofer_crear_cliente',
  'clientes.crear',
  true,
  false,
  'Permite al chofer en ruta registrar un cliente nuevo asignado a su ruta'
)
ON CONFLICT (rpc_nombre) DO UPDATE
  SET admite_chofer = true,
      permiso_codigo = EXCLUDED.permiso_codigo;
