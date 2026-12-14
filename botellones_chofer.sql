-- ============================================================================
-- MÓDULO DE BOTELLONES (VACÍOS) POR CHOFER · AQUAPANEL
-- ----------------------------------------------------------------------------
-- Qué resuelve:
--   1. Registra automáticamente los vacíos que recibe el chofer en cada venta.
--   2. Permite registrar manualmente devoluciones a planta, ajustes, pérdidas
--      e inventario inicial por chofer.
--   3. Deja un kardex auditable y un saldo actual por chofer para la sección
--      "Botellones" del panel administrador.
--
-- Cómo funciona el saldo:
--   Entrada = el chofer recibe vacíos (venta, ajuste positivo, inventario inicial)
--   Salida  = el chofer entrega vacíos (devolución a planta, pérdida, ajuste negativo)
--   Saldo   = SUM(Entrada) - SUM(Salida)
--
-- Este kardex controla la custodia del chofer. No reemplaza ni modifica el
-- inventario de fábrica: rpc_cerrar_ruta sigue siendo quien devuelve los
-- vacíos a planta; aquí solo se descuentan del saldo del chofer.
--
-- Es idempotente: se puede ejecutar más de una vez en el SQL Editor de Supabase.
-- ============================================================================

BEGIN;

-- Verificación mínima: evita crear el módulo en el proyecto equivocado o sin
-- la base de seguridad/permisos de AquaPanel.
DO $preflight$
DECLARE
  v_faltan text[] := ARRAY[]::text[];
  v_funciones text[] := ARRAY[
    'fn_aquapanel_seguridad_activa',
    'fn_aquapanel_usuario_activo',
    'fn_aquapanel_es_propietario',
    'fn_aquapanel_tiene_permiso',
    'fn_aquapanel_es_chofer',
    'fn_aquapanel_chofer_actual',
    'fn_aquapanel_validar_operacion_admin',
    'fn_aquapanel_operador_actual'
  ];
  v_nombre text;
BEGIN
  IF to_regclass('public.choferes') IS NULL THEN
    v_faltan := array_append(v_faltan, 'tabla public.choferes');
  END IF;
  IF to_regclass('public.flota') IS NULL THEN
    v_faltan := array_append(v_faltan, 'tabla public.flota');
  END IF;
  IF to_regclass('public.entregas') IS NULL THEN
    v_faltan := array_append(v_faltan, 'tabla public.entregas');
  END IF;

  FOREACH v_nombre IN ARRAY v_funciones
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND p.proname = v_nombre
    ) THEN
      v_faltan := array_append(v_faltan, 'función public.' || v_nombre);
    END IF;
  END LOOP;

  IF array_length(v_faltan, 1) > 0 THEN
    RAISE EXCEPTION 'Faltan objetos base de AquaPanel: %. Verifica el proyecto y ejecuta primero la migración base de seguridad/permisos.', array_to_string(v_faltan, ', ');
  END IF;
END
$preflight$;

-- ============================================================================
-- 1. KARDEX DE BOTELLONES VACÍOS POR CHOFER
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.botellones_movimientos (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  chofer_id uuid NOT NULL REFERENCES public.choferes(id) ON DELETE RESTRICT,
  flota_id uuid REFERENCES public.flota(id) ON DELETE SET NULL,
  entrega_id uuid REFERENCES public.entregas(id) ON DELETE CASCADE,
  tipo text NOT NULL,
  direccion text NOT NULL,
  cantidad integer NOT NULL,
  fecha date NOT NULL DEFAULT CURRENT_DATE,
  motivo text,
  origen text NOT NULL DEFAULT 'Manual',
  registrado_por text NOT NULL DEFAULT 'Administración',
  anulado boolean NOT NULL DEFAULT false,
  anulado_por text,
  anulado_at timestamp with time zone,
  anulado_motivo text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT botellones_movimientos_pkey PRIMARY KEY (id),
  CONSTRAINT botellones_mov_tipo_check CHECK (
    tipo IN ('Venta', 'Devolucion', 'Ajuste', 'Perdida', 'Inventario inicial')
  ),
  CONSTRAINT botellones_mov_direccion_check CHECK (
    direccion IN ('Entrada', 'Salida')
  ),
  CONSTRAINT botellones_mov_cantidad_check CHECK (cantidad > 0),
  CONSTRAINT botellones_mov_origen_check CHECK (
    origen IN ('Venta', 'Manual', 'Sistema')
  ),
  CONSTRAINT botellones_mov_venta_check CHECK (
    (tipo = 'Venta' AND origen = 'Venta' AND direccion = 'Entrada' AND entrega_id IS NOT NULL)
    OR (tipo <> 'Venta' AND origen <> 'Venta' AND entrega_id IS NULL)
  ),
  CONSTRAINT botellones_mov_devolucion_check CHECK (
    tipo <> 'Devolucion' OR direccion = 'Salida'
  ),
  CONSTRAINT botellones_mov_perdida_check CHECK (
    tipo <> 'Perdida' OR direccion = 'Salida'
  ),
  CONSTRAINT botellones_mov_inicial_check CHECK (
    tipo <> 'Inventario inicial' OR direccion = 'Entrada'
  )
);

COMMENT ON TABLE public.botellones_movimientos IS
  'Kardex de botellones vacíos en poder de cada chofer. Entrada suma y Salida resta al saldo del chofer.';
COMMENT ON COLUMN public.botellones_movimientos.chofer_id IS
  'Chofer responsable de los vacíos.';
COMMENT ON COLUMN public.botellones_movimientos.flota_id IS
  'Camioneta o unidad usada en el movimiento, si corresponde.';
COMMENT ON COLUMN public.botellones_movimientos.entrega_id IS
  'Venta que originó el movimiento automático. NULL en movimientos manuales.';
COMMENT ON COLUMN public.botellones_movimientos.tipo IS
  'Venta, Devolucion, Ajuste, Perdida o Inventario inicial.';
COMMENT ON COLUMN public.botellones_movimientos.direccion IS
  'Entrada = el chofer recibe vacíos; Salida = el chofer los entrega.';
COMMENT ON COLUMN public.botellones_movimientos.cantidad IS
  'Cantidad de botellones vacíos del movimiento (siempre positiva).';
COMMENT ON COLUMN public.botellones_movimientos.fecha IS
  'Fecha operativa del movimiento (zona América/La_Paz para las ventas).';
COMMENT ON COLUMN public.botellones_movimientos.origen IS
  'Venta = generado por una entrega; Manual = registrado por administración.';

-- Un solo movimiento automático por venta.
CREATE UNIQUE INDEX IF NOT EXISTS ux_botellones_mov_entrega_venta ON public.botellones_movimientos (entrega_id) WHERE tipo = 'Venta' AND entrega_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_botellones_mov_chofer_fecha ON public.botellones_movimientos (chofer_id, fecha DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_botellones_mov_flota_fecha ON public.botellones_movimientos (flota_id, fecha DESC);

CREATE INDEX IF NOT EXISTS idx_botellones_mov_tipo_fecha ON public.botellones_movimientos (tipo, fecha DESC);

-- ============================================================================
-- 2. updated_at AUTOMÁTICO
-- ============================================================================

CREATE OR REPLACE FUNCTION public.fn_botellones_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_botellones_updated_at ON public.botellones_movimientos;
CREATE TRIGGER trg_botellones_updated_at
  BEFORE UPDATE ON public.botellones_movimientos
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_botellones_set_updated_at();

-- ============================================================================
-- 3. REGISTRO AUTOMÁTICO DESDE LAS VENTAS (ENTREGAS)
-- ----------------------------------------------------------------------------
-- Cada vez que una entrega queda "Entregado" con vacios_devueltos > 0, se crea
-- (o actualiza) un movimiento "Venta" para el chofer de la flota. Si la entrega
-- se corrige o se marca "No entregado", el movimiento se ajusta o se elimina.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.fn_botellones_sync_entrega()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_chofer_id uuid;
  v_cantidad integer;
  v_fecha date;
BEGIN
  v_cantidad := CASE
    WHEN COALESCE(NEW.estado, 'Entregado') = 'Entregado'
      THEN GREATEST(COALESCE(NEW.vacios_devueltos, 0), 0)
    ELSE 0
  END;

  v_fecha := timezone('America/La_Paz', COALESCE(NEW.created_at, now()))::date;

  SELECT f.chofer_id
  INTO v_chofer_id
  FROM public.flota f
  WHERE f.id = NEW.flota_id;

  -- Sin vacíos: se limpia el movimiento automático previo (por ejemplo, si la
  -- venta se corrigió a 0 o se marcó como "No entregado").
  IF v_cantidad = 0 THEN
    DELETE FROM public.botellones_movimientos
    WHERE entrega_id = NEW.id
      AND tipo = 'Venta';
    RETURN NEW;
  END IF;

  -- Si la venta ya tiene su movimiento, se conserva el chofer/flota original
  -- para no reasignar el historial cuando una camioneta cambia de chofer.
  UPDATE public.botellones_movimientos
  SET
    cantidad = v_cantidad,
    fecha = v_fecha,
    motivo = left('Venta a ' || COALESCE(NULLIF(trim(NEW.cliente), ''), 'cliente'), 180),
    updated_at = now()
  WHERE entrega_id = NEW.id
    AND tipo = 'Venta';

  IF FOUND THEN
    RETURN NEW;
  END IF;

  -- Si no había movimiento y la flota no tiene chofer, no se puede atribuir.
  IF v_chofer_id IS NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.botellones_movimientos (
    chofer_id, flota_id, entrega_id, tipo, direccion, cantidad, fecha,
    motivo, origen, registrado_por
  ) VALUES (
    v_chofer_id,
    NEW.flota_id,
    NEW.id,
    'Venta',
    'Entrada',
    v_cantidad,
    v_fecha,
    left('Venta a ' || COALESCE(NULLIF(trim(NEW.cliente), ''), 'cliente'), 180),
    'Venta',
    'Sistema (venta)'
  );

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_botellones_sync_entrega_ins ON public.entregas;
CREATE TRIGGER trg_botellones_sync_entrega_ins
  AFTER INSERT ON public.entregas
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_botellones_sync_entrega();

DROP TRIGGER IF EXISTS trg_botellones_sync_entrega_upd ON public.entregas;
CREATE TRIGGER trg_botellones_sync_entrega_upd
  AFTER UPDATE OF estado, vacios_devueltos, flota_id, cliente, created_at ON public.entregas
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_botellones_sync_entrega();

-- ============================================================================
-- 4. BACKFILL DE VENTAS HISTÓRICAS
-- ----------------------------------------------------------------------------
-- Carga las ventas que ya existen con vacíos registrados. Es idempotente:
-- no duplica las entregas que ya tengan su movimiento "Venta".
-- Nota: las ventas históricas se atribuyen al chofer actual de la flota,
-- porque la tabla entregas no guarda el chofer de forma directa.
-- ============================================================================

INSERT INTO public.botellones_movimientos (
  chofer_id, flota_id, entrega_id, tipo, direccion, cantidad, fecha,
  motivo, origen, registrado_por, created_at
)
SELECT
  f.chofer_id,
  e.flota_id,
  e.id,
  'Venta',
  'Entrada',
  GREATEST(COALESCE(e.vacios_devueltos, 0), 0),
  timezone('America/La_Paz', COALESCE(e.created_at, now()))::date,
  left('Venta a ' || COALESCE(NULLIF(trim(e.cliente), ''), 'cliente'), 180),
  'Venta',
  'Sistema (venta histórica)',
  COALESCE(e.created_at, now())
FROM public.entregas e
JOIN public.flota f ON f.id = e.flota_id
WHERE COALESCE(e.estado, 'Entregado') = 'Entregado'
  AND COALESCE(e.vacios_devueltos, 0) > 0
  AND f.chofer_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.botellones_movimientos m
    WHERE m.entrega_id = e.id
      AND m.tipo = 'Venta'
  );

-- ============================================================================
-- 5. RLS Y SEGURIDAD
-- ----------------------------------------------------------------------------
-- La tabla es de solo lectura para el panel; las altas y anulaciones pasan por
-- funciones SECURITY DEFINER que validan permisos. El chofer puede consultar
-- sus propios movimientos si la seguridad está activa.
-- ============================================================================

ALTER TABLE public.botellones_movimientos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS botellones_mov_select ON public.botellones_movimientos;
CREATE POLICY botellones_mov_select ON public.botellones_movimientos
  FOR SELECT
  TO authenticated
  USING (
    NOT public.fn_aquapanel_seguridad_activa()
    OR (
      public.fn_aquapanel_usuario_activo()
      AND (
        public.fn_aquapanel_es_propietario()
        OR public.fn_aquapanel_tiene_permiso('botellones.ver')
        OR (
          public.fn_aquapanel_es_chofer()
          AND chofer_id = public.fn_aquapanel_chofer_actual()
        )
      )
    )
  );

REVOKE INSERT, UPDATE, DELETE ON public.botellones_movimientos FROM anon, authenticated;
GRANT SELECT ON public.botellones_movimientos TO authenticated;

-- ============================================================================
-- 6. PERMISOS DEL PANEL
-- ============================================================================

-- Siembra tolerante: agrega los permisos aunque la tabla no tenga las columnas
-- opcionales orden/activo. Si faltan las columnas básicas, avisa y continúa para
-- no bloquear la creación del módulo.
DO $seed_permisos$
DECLARE
  v_columnas text[];
  v_tiene_orden boolean;
  v_tiene_activo boolean;
  v_permisos text[][] := ARRAY[
    ['botellones.ver', 'Botellones', 'Ver botellones por chofer', 'Consultar el kardex y el saldo de vacíos de cada chofer', '80'],
    ['botellones.registrar', 'Botellones', 'Registrar movimientos de botellones', 'Registrar devoluciones, ajustes, pérdidas e inventario inicial de vacíos', '81']
  ];
  v_permiso text[];
  v_sql text;
  v_set_extra text;
  v_cols_extra text;
  v_vals_extra text;
  v_existe boolean;
BEGIN
  IF to_regclass('public.aquapanel_permisos') IS NULL THEN
    RAISE NOTICE 'Se omite la siembra de permisos: no existe public.aquapanel_permisos.';
    RETURN;
  END IF;

  SELECT array_agg(column_name::text)
  INTO v_columnas
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'aquapanel_permisos';

  IF v_columnas IS NULL
     OR NOT (v_columnas @> ARRAY['codigo', 'modulo', 'nombre', 'descripcion']) THEN
    RAISE NOTICE 'Se omite la siembra de permisos: faltan columnas básicas en public.aquapanel_permisos.';
    RETURN;
  END IF;

  v_tiene_orden := v_columnas @> ARRAY['orden'];
  v_tiene_activo := v_columnas @> ARRAY['activo'];

  FOREACH v_permiso SLICE 1 IN ARRAY v_permisos
  LOOP
    v_set_extra := '';
    IF v_tiene_orden THEN
      v_set_extra := v_set_extra || format(', orden = %L', v_permiso[5]);
    END IF;
    IF v_tiene_activo THEN
      v_set_extra := v_set_extra || format(', activo = %L', 'true');
    END IF;

    SELECT EXISTS (
      SELECT 1
      FROM public.aquapanel_permisos
      WHERE codigo = v_permiso[1]
    ) INTO v_existe;

    IF v_existe THEN
      v_sql := format(
        'UPDATE public.aquapanel_permisos SET modulo = %L, nombre = %L, descripcion = %L%s WHERE codigo = %L',
        v_permiso[2], v_permiso[3], v_permiso[4], v_set_extra, v_permiso[1]
      );
      EXECUTE v_sql;
    ELSE
      v_cols_extra := '';
      v_vals_extra := '';
      IF v_tiene_orden THEN
        v_cols_extra := v_cols_extra || ', orden';
        v_vals_extra := v_vals_extra || format(', %L', v_permiso[5]);
      END IF;
      IF v_tiene_activo THEN
        v_cols_extra := v_cols_extra || ', activo';
        v_vals_extra := v_vals_extra || format(', %L', 'true');
      END IF;

      v_sql := format(
        'INSERT INTO public.aquapanel_permisos (codigo, modulo, nombre, descripcion%s) VALUES (%L, %L, %L, %L%s)',
        v_cols_extra, v_permiso[1], v_permiso[2], v_permiso[3], v_permiso[4], v_vals_extra
      );
      EXECUTE v_sql;
    END IF;
  END LOOP;
END
$seed_permisos$;

INSERT INTO public.aquapanel_rpc_permisos (
  rpc_nombre, permiso_codigo, admite_chofer, requiere_revision, descripcion
)
VALUES
  (
    'rpc_listar_botellones_chofer',
    'botellones.ver',
    false,
    false,
    'Listar saldos y movimientos de botellones por chofer'
  ),
  (
    'rpc_registrar_movimiento_botellones',
    'botellones.registrar',
    false,
    false,
    'Registrar un movimiento manual de botellones vacíos'
  ),
  (
    'rpc_anular_movimiento_botellones',
    'botellones.registrar',
    false,
    false,
    'Anular un movimiento manual de botellones vacíos'
  )
ON CONFLICT (rpc_nombre) DO UPDATE SET
  permiso_codigo = EXCLUDED.permiso_codigo,
  admite_chofer = EXCLUDED.admite_chofer,
  requiere_revision = EXCLUDED.requiere_revision,
  descripcion = EXCLUDED.descripcion;

-- ============================================================================
-- 7. VISTAS DE CONSULTA
-- ============================================================================

CREATE OR REPLACE VIEW public.v_botellones_chofer
WITH (security_invoker = true) AS
WITH saldos AS (
  SELECT
    m.chofer_id,
    SUM(CASE WHEN m.direccion = 'Entrada' THEN m.cantidad ELSE -m.cantidad END)::integer AS saldo_vacios,
    SUM(CASE WHEN m.tipo = 'Venta' THEN m.cantidad ELSE 0 END)::integer AS vacios_recibidos,
    SUM(CASE WHEN m.tipo = 'Devolucion' THEN m.cantidad ELSE 0 END)::integer AS vacios_devueltos,
    SUM(CASE WHEN m.tipo = 'Perdida' THEN m.cantidad ELSE 0 END)::integer AS vacios_perdidos,
    SUM(
      CASE
        WHEN m.tipo = 'Ajuste' AND m.direccion = 'Entrada' THEN m.cantidad
        WHEN m.tipo = 'Ajuste' AND m.direccion = 'Salida' THEN -m.cantidad
        ELSE 0
      END
    )::integer AS ajustes,
    SUM(CASE WHEN m.tipo = 'Inventario inicial' THEN m.cantidad ELSE 0 END)::integer AS inventario_inicial,
    COUNT(*)::integer AS total_movimientos,
    MAX(m.created_at) AS ultimo_movimiento
  FROM public.botellones_movimientos m
  WHERE NOT m.anulado
  GROUP BY m.chofer_id
),
flota_actual AS (
  SELECT DISTINCT ON (f.chofer_id)
    f.chofer_id,
    f.id AS flota_id,
    f.nombre AS flota_nombre,
    f.estado AS flota_estado
  FROM public.flota f
  WHERE f.chofer_id IS NOT NULL
  ORDER BY f.chofer_id, f.created_at DESC NULLS LAST
)
SELECT
  c.id AS chofer_id,
  c.codigo,
  c.nombre,
  c.activo,
  fa.flota_id,
  fa.flota_nombre,
  fa.flota_estado,
  COALESCE(s.saldo_vacios, 0) AS saldo_vacios,
  COALESCE(s.vacios_recibidos, 0) AS vacios_recibidos,
  COALESCE(s.vacios_devueltos, 0) AS vacios_devueltos,
  COALESCE(s.vacios_perdidos, 0) AS vacios_perdidos,
  COALESCE(s.ajustes, 0) AS ajustes,
  COALESCE(s.inventario_inicial, 0) AS inventario_inicial,
  COALESCE(s.total_movimientos, 0) AS total_movimientos,
  s.ultimo_movimiento
FROM public.choferes c
LEFT JOIN saldos s ON s.chofer_id = c.id
LEFT JOIN flota_actual fa ON fa.chofer_id = c.id;

COMMENT ON VIEW public.v_botellones_chofer IS
  'Saldo actual y totales históricos de botellones vacíos por chofer.';

CREATE OR REPLACE VIEW public.v_botellones_movimientos
WITH (security_invoker = true) AS
SELECT
  m.id,
  m.chofer_id,
  c.codigo AS chofer_codigo,
  c.nombre AS chofer_nombre,
  m.flota_id,
  f.nombre AS flota_nombre,
  m.entrega_id,
  e.cliente AS entrega_cliente,
  m.tipo,
  m.direccion,
  m.cantidad,
  CASE WHEN m.direccion = 'Entrada' THEN m.cantidad ELSE -m.cantidad END AS cantidad_firmada,
  m.fecha,
  m.motivo,
  m.origen,
  m.registrado_por,
  m.anulado,
  m.anulado_por,
  m.anulado_at,
  m.anulado_motivo,
  m.created_at,
  m.updated_at
FROM public.botellones_movimientos m
JOIN public.choferes c ON c.id = m.chofer_id
LEFT JOIN public.flota f ON f.id = m.flota_id
LEFT JOIN public.entregas e ON e.id = m.entrega_id;

COMMENT ON VIEW public.v_botellones_movimientos IS
  'Kardex de botellones vacíos con datos del chofer, flota y venta.';

GRANT SELECT ON public.v_botellones_chofer TO authenticated;
GRANT SELECT ON public.v_botellones_movimientos TO authenticated;

-- ============================================================================
-- 8. RPC: LISTAR SALDOS Y MOVIMIENTOS (SECCIÓN ADMINISTRADOR)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_listar_botellones_chofer(
  p_desde date DEFAULT NULL,
  p_hasta date DEFAULT NULL,
  p_chofer_id uuid DEFAULT NULL,
  p_tipo text DEFAULT NULL,
  p_limite integer DEFAULT 200,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_desde date := COALESCE(p_desde, date_trunc('month', CURRENT_DATE)::date);
  v_hasta date := COALESCE(p_hasta, CURRENT_DATE);
  v_limite integer := LEAST(GREATEST(COALESCE(p_limite, 200), 1), 1000);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_tipo text := CASE lower(trim(COALESCE(p_tipo, '')))
    WHEN 'venta' THEN 'Venta'
    WHEN 'devolucion' THEN 'Devolucion'
    WHEN 'devolución' THEN 'Devolucion'
    WHEN 'ajuste' THEN 'Ajuste'
    WHEN 'perdida' THEN 'Perdida'
    WHEN 'pérdida' THEN 'Perdida'
    WHEN 'inventario inicial' THEN 'Inventario inicial'
    ELSE NULL
  END;
  v_choferes jsonb := '[]'::jsonb;
  v_movimientos jsonb := '[]'::jsonb;
  v_resumen jsonb := '{}'::jsonb;
  v_total integer := 0;
  v_saldo_total integer := 0;
  v_choferes_con_saldo integer := 0;
BEGIN
  IF public.fn_aquapanel_seguridad_activa() THEN
    PERFORM public.fn_aquapanel_validar_operacion_admin('botellones.ver');
  END IF;

  IF v_desde > v_hasta THEN
    RAISE EXCEPTION 'La fecha inicial no puede ser posterior a la fecha final';
  END IF;

  -- Saldo actual y totales históricos por chofer.
  WITH saldos AS (
    SELECT
      m.chofer_id,
      SUM(CASE WHEN m.direccion = 'Entrada' THEN m.cantidad ELSE -m.cantidad END)::integer AS saldo_vacios,
      SUM(CASE WHEN m.tipo = 'Venta' THEN m.cantidad ELSE 0 END)::integer AS vacios_recibidos,
      SUM(CASE WHEN m.tipo = 'Devolucion' THEN m.cantidad ELSE 0 END)::integer AS vacios_devueltos,
      SUM(CASE WHEN m.tipo = 'Perdida' THEN m.cantidad ELSE 0 END)::integer AS vacios_perdidos,
      SUM(
        CASE
          WHEN m.tipo = 'Ajuste' AND m.direccion = 'Entrada' THEN m.cantidad
          WHEN m.tipo = 'Ajuste' AND m.direccion = 'Salida' THEN -m.cantidad
          ELSE 0
        END
      )::integer AS ajustes,
      SUM(CASE WHEN m.tipo = 'Inventario inicial' THEN m.cantidad ELSE 0 END)::integer AS inventario_inicial,
      COUNT(*)::integer AS movimientos,
      MAX(m.created_at) AS ultimo_movimiento
    FROM public.botellones_movimientos m
    WHERE NOT m.anulado
    GROUP BY m.chofer_id
  ),
  flota_actual AS (
    SELECT DISTINCT ON (f.chofer_id)
      f.chofer_id,
      f.id AS flota_id,
      f.nombre AS flota_nombre,
      f.estado AS flota_estado
    FROM public.flota f
    WHERE f.chofer_id IS NOT NULL
    ORDER BY f.chofer_id, f.created_at DESC NULLS LAST
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.saldo_vacios DESC, x.nombre), '[]'::jsonb)
  INTO v_choferes
  FROM (
    SELECT
      c.id AS chofer_id,
      c.codigo,
      c.nombre,
      c.activo,
      fa.flota_id,
      fa.flota_nombre,
      fa.flota_estado,
      COALESCE(s.saldo_vacios, 0) AS saldo_vacios,
      COALESCE(s.vacios_recibidos, 0) AS vacios_recibidos,
      COALESCE(s.vacios_devueltos, 0) AS vacios_devueltos,
      COALESCE(s.vacios_perdidos, 0) AS vacios_perdidos,
      COALESCE(s.ajustes, 0) AS ajustes,
      COALESCE(s.inventario_inicial, 0) AS inventario_inicial,
      COALESCE(s.movimientos, 0) AS movimientos,
      s.ultimo_movimiento
    FROM public.choferes c
    LEFT JOIN saldos s ON s.chofer_id = c.id
    LEFT JOIN flota_actual fa ON fa.chofer_id = c.id
  ) x;

  -- Saldo actual (no depende del periodo, pero sí del chofer seleccionado).
  SELECT COALESCE(SUM(CASE WHEN direccion = 'Entrada' THEN cantidad ELSE -cantidad END), 0)::integer
  INTO v_saldo_total
  FROM public.botellones_movimientos
  WHERE NOT anulado
    AND (p_chofer_id IS NULL OR chofer_id = p_chofer_id);

  SELECT COUNT(*)::integer
  INTO v_choferes_con_saldo
  FROM (
    SELECT chofer_id
    FROM public.botellones_movimientos
    WHERE NOT anulado
      AND (p_chofer_id IS NULL OR chofer_id = p_chofer_id)
    GROUP BY chofer_id
    HAVING SUM(CASE WHEN direccion = 'Entrada' THEN cantidad ELSE -cantidad END) > 0
  ) q;

  -- Total de movimientos del periodo filtrado.
  SELECT COUNT(*)::integer
  INTO v_total
  FROM public.botellones_movimientos m
  WHERE NOT m.anulado
    AND m.fecha BETWEEN v_desde AND v_hasta
    AND (p_chofer_id IS NULL OR m.chofer_id = p_chofer_id)
    AND (v_tipo IS NULL OR m.tipo = v_tipo);

  -- Lista paginada de movimientos.
  SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.fecha DESC, x.created_at DESC), '[]'::jsonb)
  INTO v_movimientos
  FROM (
    SELECT
      m.id,
      m.chofer_id,
      c.codigo AS chofer_codigo,
      c.nombre AS chofer_nombre,
      m.flota_id,
      f.nombre AS flota_nombre,
      m.entrega_id,
      e.cliente AS entrega_cliente,
      m.tipo,
      m.direccion,
      m.cantidad,
      CASE WHEN m.direccion = 'Entrada' THEN m.cantidad ELSE -m.cantidad END AS cantidad_firmada,
      m.fecha,
      m.motivo,
      m.origen,
      m.registrado_por,
      m.anulado,
      m.anulado_por,
      m.anulado_at,
      m.anulado_motivo,
      m.created_at
    FROM public.botellones_movimientos m
    JOIN public.choferes c ON c.id = m.chofer_id
    LEFT JOIN public.flota f ON f.id = m.flota_id
    LEFT JOIN public.entregas e ON e.id = m.entrega_id
    WHERE NOT m.anulado
      AND m.fecha BETWEEN v_desde AND v_hasta
      AND (p_chofer_id IS NULL OR m.chofer_id = p_chofer_id)
      AND (v_tipo IS NULL OR m.tipo = v_tipo)
    ORDER BY m.fecha DESC, m.created_at DESC
    LIMIT v_limite OFFSET v_offset
  ) x;

  -- Resumen del periodo.
  SELECT jsonb_build_object(
    'saldo_total', v_saldo_total,
    'choferes_con_saldo', v_choferes_con_saldo,
    'recibidos_periodo', COALESCE(SUM(CASE WHEN tipo = 'Venta' THEN cantidad ELSE 0 END), 0)::integer,
    'devueltos_periodo', COALESCE(SUM(CASE WHEN tipo = 'Devolucion' THEN cantidad ELSE 0 END), 0)::integer,
    'perdidos_periodo', COALESCE(SUM(CASE WHEN tipo = 'Perdida' THEN cantidad ELSE 0 END), 0)::integer,
    'ajustes_periodo', COALESCE(SUM(
      CASE
        WHEN tipo = 'Ajuste' AND direccion = 'Entrada' THEN cantidad
        WHEN tipo = 'Ajuste' AND direccion = 'Salida' THEN -cantidad
        ELSE 0
      END
    ), 0)::integer,
    'movimientos_periodo', COUNT(*)::integer
  )
  INTO v_resumen
  FROM public.botellones_movimientos
  WHERE NOT anulado
    AND fecha BETWEEN v_desde AND v_hasta
    AND (p_chofer_id IS NULL OR chofer_id = p_chofer_id)
    AND (v_tipo IS NULL OR tipo = v_tipo);

  RETURN jsonb_build_object(
    'success', true,
    'desde', v_desde,
    'hasta', v_hasta,
    'resumen', v_resumen,
    'choferes', v_choferes,
    'movimientos', v_movimientos,
    'total_movimientos', v_total
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_listar_botellones_chofer(date, date, uuid, text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_listar_botellones_chofer(date, date, uuid, text, integer, integer) TO authenticated;

-- ============================================================================
-- 9. RPC: REGISTRAR MOVIMIENTO MANUAL
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_registrar_movimiento_botellones(
  p_chofer_id uuid,
  p_flota_id uuid DEFAULT NULL,
  p_tipo text DEFAULT 'Ajuste',
  p_direccion text DEFAULT 'Entrada',
  p_cantidad integer DEFAULT 0,
  p_fecha date DEFAULT CURRENT_DATE,
  p_motivo text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_chofer public.choferes%ROWTYPE;
  v_tipo text;
  v_direccion text;
  v_cantidad integer := COALESCE(p_cantidad, 0);
  v_fecha date := COALESCE(p_fecha, CURRENT_DATE);
  v_motivo text := NULLIF(trim(COALESCE(p_motivo, '')), '');
  v_operador text;
  v_saldo integer := 0;
  v_saldo_nuevo integer := 0;
  v_id uuid;
BEGIN
  IF public.fn_aquapanel_seguridad_activa() THEN
    PERFORM public.fn_aquapanel_validar_operacion_admin('botellones.registrar');
    v_operador := public.fn_aquapanel_operador_actual();
  ELSE
    v_operador := 'Administración';
  END IF;

  -- Bloquea al chofer para que dos salidas simultáneas no puedan superar el
  -- saldo disponible (la validación y el insert quedan serializados).
  SELECT * INTO v_chofer
  FROM public.choferes
  WHERE id = p_chofer_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Chofer no encontrado';
  END IF;

  IF p_flota_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.flota WHERE id = p_flota_id
  ) THEN
    RAISE EXCEPTION 'Flota no encontrada';
  END IF;

  v_tipo := CASE lower(trim(COALESCE(p_tipo, '')))
    WHEN 'devolucion' THEN 'Devolucion'
    WHEN 'devolución' THEN 'Devolucion'
    WHEN 'perdida' THEN 'Perdida'
    WHEN 'pérdida' THEN 'Perdida'
    WHEN 'ajuste' THEN 'Ajuste'
    WHEN 'inventario inicial' THEN 'Inventario inicial'
    ELSE NULL
  END;

  IF v_tipo IS NULL THEN
    RAISE EXCEPTION 'Tipo inválido. Usa Devolucion, Perdida, Ajuste o Inventario inicial';
  END IF;

  v_direccion := CASE lower(trim(COALESCE(p_direccion, '')))
    WHEN 'entrada' THEN 'Entrada'
    WHEN 'salida' THEN 'Salida'
    ELSE NULL
  END;

  IF v_direccion IS NULL THEN
    RAISE EXCEPTION 'Dirección inválida. Usa Entrada o Salida';
  END IF;

  IF v_cantidad <= 0 THEN
    RAISE EXCEPTION 'La cantidad debe ser mayor a cero';
  END IF;

  IF v_fecha > CURRENT_DATE THEN
    RAISE EXCEPTION 'La fecha no puede ser futura';
  END IF;

  IF v_fecha < DATE '2000-01-01' THEN
    RAISE EXCEPTION 'La fecha es demasiado antigua';
  END IF;

  IF v_tipo IN ('Devolucion', 'Perdida') AND v_direccion <> 'Salida' THEN
    RAISE EXCEPTION 'El tipo % solo permite salida', v_tipo;
  END IF;

  IF v_tipo = 'Inventario inicial' AND v_direccion <> 'Entrada' THEN
    RAISE EXCEPTION 'El inventario inicial solo permite entrada';
  END IF;

  IF v_tipo = 'Ajuste' AND v_motivo IS NULL THEN
    RAISE EXCEPTION 'El ajuste requiere un motivo';
  END IF;

  IF v_tipo = 'Inventario inicial' AND EXISTS (
    SELECT 1
    FROM public.botellones_movimientos
    WHERE chofer_id = p_chofer_id
      AND tipo = 'Inventario inicial'
      AND NOT anulado
  ) THEN
    RAISE EXCEPTION 'Este chofer ya tiene un inventario inicial activo. Anúlalo antes de registrar otro.';
  END IF;

  SELECT COALESCE(SUM(CASE WHEN direccion = 'Entrada' THEN cantidad ELSE -cantidad END), 0)::integer
  INTO v_saldo
  FROM public.botellones_movimientos
  WHERE chofer_id = p_chofer_id
    AND NOT anulado;

  IF v_tipo IN ('Devolucion', 'Perdida') AND v_cantidad > v_saldo THEN
    RAISE EXCEPTION
      'El chofer solo tiene % vacío(s) registrado(s); no se puede registrar una salida de %',
      v_saldo,
      v_cantidad;
  END IF;

  INSERT INTO public.botellones_movimientos (
    chofer_id, flota_id, tipo, direccion, cantidad, fecha, motivo,
    origen, registrado_por
  ) VALUES (
    p_chofer_id,
    p_flota_id,
    v_tipo,
    v_direccion,
    v_cantidad,
    v_fecha,
    v_motivo,
    'Manual',
    COALESCE(NULLIF(v_operador, ''), 'Administración')
  )
  RETURNING id INTO v_id;

  v_saldo_nuevo := v_saldo + CASE WHEN v_direccion = 'Entrada' THEN v_cantidad ELSE -v_cantidad END;

  RETURN jsonb_build_object(
    'success', true,
    'id', v_id,
    'chofer_id', p_chofer_id,
    'chofer_nombre', v_chofer.nombre,
    'tipo', v_tipo,
    'direccion', v_direccion,
    'cantidad', v_cantidad,
    'saldo_anterior', v_saldo,
    'saldo_nuevo', v_saldo_nuevo
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_registrar_movimiento_botellones(uuid, uuid, text, text, integer, date, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_registrar_movimiento_botellones(uuid, uuid, text, text, integer, date, text) TO authenticated;

-- ============================================================================
-- 10. RPC: ANULAR MOVIMIENTO MANUAL
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_anular_movimiento_botellones(
  p_movimiento_id uuid,
  p_motivo text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_mov public.botellones_movimientos%ROWTYPE;
  v_operador text;
  v_motivo text := NULLIF(trim(COALESCE(p_motivo, '')), '');
  v_saldo integer := 0;
BEGIN
  IF public.fn_aquapanel_seguridad_activa() THEN
    PERFORM public.fn_aquapanel_validar_operacion_admin('botellones.registrar');
    v_operador := public.fn_aquapanel_operador_actual();
  ELSE
    v_operador := 'Administración';
  END IF;

  SELECT * INTO v_mov
  FROM public.botellones_movimientos
  WHERE id = p_movimiento_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Movimiento no encontrado';
  END IF;

  IF v_mov.anulado THEN
    RAISE EXCEPTION 'El movimiento ya está anulado';
  END IF;

  IF v_mov.tipo = 'Venta' THEN
    RAISE EXCEPTION 'Los movimientos de venta se corrigen desde la entrega, no se anulan aquí';
  END IF;

  IF v_motivo IS NULL THEN
    RAISE EXCEPTION 'Indica el motivo de la anulación';
  END IF;

  UPDATE public.botellones_movimientos
  SET
    anulado = true,
    anulado_por = COALESCE(NULLIF(v_operador, ''), 'Administración'),
    anulado_at = now(),
    anulado_motivo = v_motivo,
    updated_at = now()
  WHERE id = p_movimiento_id;

  SELECT COALESCE(SUM(CASE WHEN direccion = 'Entrada' THEN cantidad ELSE -cantidad END), 0)::integer
  INTO v_saldo
  FROM public.botellones_movimientos
  WHERE chofer_id = v_mov.chofer_id
    AND NOT anulado;

  RETURN jsonb_build_object(
    'success', true,
    'id', p_movimiento_id,
    'saldo_nuevo', v_saldo
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_anular_movimiento_botellones(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_anular_movimiento_botellones(uuid, text) TO authenticated;

-- ============================================================================
-- 11. OPCIONAL: HABILITAR LA SECCIÓN A TODOS LOS ADMINISTRADORES ACTIVOS
-- ----------------------------------------------------------------------------
-- Descomenta y ejecuta este bloque si quieres que los administradores actuales
-- vean la sección sin asignarles los permisos uno por uno.
-- ============================================================================
-- INSERT INTO public.aquapanel_usuario_permisos (usuario_id, permiso_codigo, permitido)
-- SELECT u.id, p.codigo, true
-- FROM public.aquapanel_usuarios u
-- CROSS JOIN public.aquapanel_permisos p
-- WHERE u.rol = 'administrador'
--   AND u.activo
--   AND p.codigo IN ('botellones.ver', 'botellones.registrar')
-- ON CONFLICT (usuario_id, permiso_codigo) DO UPDATE SET
--   permitido = true;

COMMIT;
