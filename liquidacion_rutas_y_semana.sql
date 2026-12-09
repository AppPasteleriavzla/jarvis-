-- ============================================================================
-- MÓDULO DE LIQUIDACIÓN DE RUTAS Y CORTE SEMANAL (AQUAPANEL)
-- Seguro para ejecutar en Supabase SQL Editor (idempotente).
-- Permite registrar cortes de liquidación (por cierre de ruta o corte semanal)
-- sin borrar el historial de entregas ni dañar reportes/calendario.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.liquidaciones_ruta (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  flota_id uuid REFERENCES public.flota(id) ON DELETE SET NULL,
  chofer_id uuid REFERENCES public.choferes(id) ON DELETE SET NULL,
  ruta_nombre text,
  chofer_nombre text,
  tipo character varying NOT NULL DEFAULT 'corte_semana'
    CHECK (tipo::text = ANY (ARRAY['cierre_ruta'::text, 'corte_semana'::text])),
  fecha_desde timestamp with time zone NOT NULL,
  fecha_hasta timestamp with time zone NOT NULL,
  entregas_count integer NOT NULL DEFAULT 0,
  ventas_total numeric(14,2) NOT NULL DEFAULT 0,
  efectivo_ventas numeric(14,2) NOT NULL DEFAULT 0,
  qr_ventas numeric(14,2) NOT NULL DEFAULT 0,
  transferencia_ventas numeric(14,2) NOT NULL DEFAULT 0,
  credito_ventas numeric(14,2) NOT NULL DEFAULT 0,
  abonos_efectivo numeric(14,2) NOT NULL DEFAULT 0,
  gastos_efectivo numeric(14,2) NOT NULL DEFAULT 0,
  comisiones_total numeric(14,2) NOT NULL DEFAULT 0,
  efectivo_rendido numeric(14,2) NOT NULL DEFAULT 0,
  vacios_registrados integer NOT NULL DEFAULT 0,
  vacios_entregados integer NOT NULL DEFAULT 0,
  notas text,
  registrado_por text DEFAULT 'Administración',
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT liquidaciones_ruta_pkey PRIMARY KEY (id)
);

CREATE INDEX IF NOT EXISTS idx_liquidaciones_ruta_flota
  ON public.liquidaciones_ruta (flota_id, fecha_hasta DESC);

CREATE INDEX IF NOT EXISTS idx_liquidaciones_ruta_chofer
  ON public.liquidaciones_ruta (chofer_id, fecha_hasta DESC);

ALTER TABLE public.liquidaciones_ruta ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS aquapanel_liquidaciones_select ON public.liquidaciones_ruta;
CREATE POLICY aquapanel_liquidaciones_select ON public.liquidaciones_ruta
  FOR SELECT
  TO authenticated
  USING (
    NOT public.fn_aquapanel_seguridad_activa()
    OR (
      public.fn_aquapanel_usuario_activo()
      AND (
        public.fn_aquapanel_es_propietario()
        OR public.fn_aquapanel_tiene_permiso('flota.ver')
        OR (public.fn_aquapanel_es_chofer() AND chofer_id = public.fn_aquapanel_chofer_actual())
      )
    )
  );

DROP POLICY IF EXISTS aquapanel_liquidaciones_insert ON public.liquidaciones_ruta;
CREATE POLICY aquapanel_liquidaciones_insert ON public.liquidaciones_ruta
  FOR INSERT
  TO authenticated
  WITH CHECK (
    NOT public.fn_aquapanel_seguridad_activa()
    OR (
      public.fn_aquapanel_usuario_activo()
      AND (
        public.fn_aquapanel_es_propietario()
        OR public.fn_aquapanel_tiene_permiso('flota.cerrar_ruta')
      )
    )
  );

CREATE OR REPLACE FUNCTION public.rpc_registrar_liquidacion_ruta(
  p_flota_id uuid DEFAULT NULL,
  p_chofer_id uuid DEFAULT NULL,
  p_tipo text DEFAULT 'corte_semana',
  p_fecha_desde timestamp with time zone DEFAULT NULL,
  p_fecha_hasta timestamp with time zone DEFAULT now(),
  p_entregas_count integer DEFAULT 0,
  p_ventas_total numeric DEFAULT 0,
  p_efectivo_ventas numeric DEFAULT 0,
  p_qr_ventas numeric DEFAULT 0,
  p_transferencia_ventas numeric DEFAULT 0,
  p_credito_ventas numeric DEFAULT 0,
  p_abonos_efectivo numeric DEFAULT 0,
  p_gastos_efectivo numeric DEFAULT 0,
  p_comisiones_total numeric DEFAULT 0,
  p_efectivo_rendido numeric DEFAULT 0,
  p_vacios_registrados integer DEFAULT 0,
  p_vacios_entregados integer DEFAULT 0,
  p_notas text DEFAULT NULL,
  p_registrado_por text DEFAULT 'Administración'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_id uuid;
  v_tipo text;
  v_ruta_nombre text;
  v_chofer_id uuid;
  v_chofer_nombre text;
  v_desde timestamptz;
  v_hasta timestamptz;
  v_operador text;
BEGIN
  IF public.fn_aquapanel_seguridad_activa() THEN
    PERFORM public.fn_aquapanel_validar_operacion_admin('flota.cerrar_ruta');
    v_operador := public.fn_aquapanel_operador_actual();
  ELSE
    v_operador := COALESCE(NULLIF(trim(p_registrado_por), ''), 'Administración');
  END IF;

  v_tipo := CASE WHEN lower(trim(COALESCE(p_tipo, ''))) = 'cierre_ruta' THEN 'cierre_ruta' ELSE 'corte_semana' END;
  v_hasta := COALESCE(p_fecha_hasta, now());
  v_desde := COALESCE(p_fecha_desde, date_trunc('week', v_hasta));

  v_chofer_id := p_chofer_id;

  IF p_flota_id IS NOT NULL THEN
    SELECT f.nombre, COALESCE(v_chofer_id, f.chofer_id)
    INTO v_ruta_nombre, v_chofer_id
    FROM public.flota f
    WHERE f.id = p_flota_id;
  END IF;

  IF v_chofer_id IS NOT NULL THEN
    SELECT ch.nombre INTO v_chofer_nombre
    FROM public.choferes ch
    WHERE ch.id = v_chofer_id;
  END IF;

  INSERT INTO public.liquidaciones_ruta (
    flota_id, chofer_id, ruta_nombre, chofer_nombre, tipo,
    fecha_desde, fecha_hasta, entregas_count,
    ventas_total, efectivo_ventas, qr_ventas, transferencia_ventas, credito_ventas,
    abonos_efectivo, gastos_efectivo, comisiones_total, efectivo_rendido,
    vacios_registrados, vacios_entregados, notas, registrado_por
  ) VALUES (
    p_flota_id, v_chofer_id, v_ruta_nombre, v_chofer_nombre, v_tipo,
    v_desde, v_hasta, GREATEST(0, COALESCE(p_entregas_count, 0)),
    ROUND(COALESCE(p_ventas_total, 0), 2),
    ROUND(COALESCE(p_efectivo_ventas, 0), 2),
    ROUND(COALESCE(p_qr_ventas, 0), 2),
    ROUND(COALESCE(p_transferencia_ventas, 0), 2),
    ROUND(COALESCE(p_credito_ventas, 0), 2),
    ROUND(COALESCE(p_abonos_efectivo, 0), 2),
    ROUND(COALESCE(p_gastos_efectivo, 0), 2),
    ROUND(COALESCE(p_comisiones_total, 0), 2),
    ROUND(COALESCE(p_efectivo_rendido, 0), 2),
    GREATEST(0, COALESCE(p_vacios_registrados, 0)),
    GREATEST(0, COALESCE(p_vacios_entregados, 0)),
    NULLIF(trim(p_notas), ''),
    v_operador
  )
  RETURNING id INTO v_id;

  RETURN jsonb_build_object(
    'success', true,
    'id', v_id,
    'tipo', v_tipo,
    'fecha_desde', v_desde,
    'fecha_hasta', v_hasta
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.rpc_registrar_liquidacion_ruta(
  uuid, uuid, text, timestamptz, timestamptz, integer, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, integer, integer, text, text
) TO authenticated;

INSERT INTO public.aquapanel_rpc_permisos (rpc_nombre, permiso_codigo, admite_chofer, requiere_revision, descripcion)
VALUES (
  'rpc_registrar_liquidacion_ruta',
  'flota.cerrar_ruta',
  false,
  false,
  'Registrar corte o liquidación semanal / de ruta'
)
ON CONFLICT (rpc_nombre) DO NOTHING;
