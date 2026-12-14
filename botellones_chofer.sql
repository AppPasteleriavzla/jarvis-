-- ============================================================================
-- MÓDULO DE BOTELLONES (VACÍOS, RECHAZADOS Y DEVOLUCIONES) POR CHOFER · AQUAPANEL
-- ----------------------------------------------------------------------------
-- Qué resuelve:
--   1. Registra automáticamente los vacíos buenos que recibe el chofer en cada venta.
--   2. Permite registrar botellones rechazados al recibir en fábrica / producción
--      (por camioneta / chofer), aclarando que el rechazo ocurre en planta y no
--      hacia el cliente.
--   3. Permite registrar la devolución de botellones previamente rechazados
--      ('Devolucion rechazado') y calcula automáticamente los pendientes por
--      rendir: pendientes = rechazados_acumulados - rechazados_devueltos
--      (ejemplo: 5 rechazados - 4 devueltos = 1 pendiente).
--   4. Permite registrar devoluciones a planta, ajustes, pérdidas e inventario
--      inicial por chofer, dejando un kardex auditable visible para el
--      propietario y para todos los usuarios creados desde el propietario.
--
-- Cómo funciona el saldo:
--   Entrada            = el chofer recibe vacíos buenos (venta, ajuste +, inv. inicial)
--   Salida             = el chofer entrega vacíos buenos (devolución a planta, pérdida, ajuste -)
--   Saldo vacíos       = SUM(Entrada) - SUM(Salida)
--   Rechazo            = botellones rechazados en fábrica/recepción (+ pendientes)
--   Devolucion rechazo = devolución de botellones que fueron rechazados (- pendientes)
--   Rech. pendientes   = SUM(Rechazo) - SUM(Devolucion rechazo)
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
-- 1. KARDEX DE BOTELLONES VACÍOS Y RECHAZADOS POR CHOFER
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.botellones_movimientos (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  chofer_id uuid NOT NULL REFERENCES public.choferes(id) ON DELETE RESTRICT,
  flota_id uuid REFERENCES public.flota(id) ON DELETE SET NULL,
  entrega_id uuid REFERENCES public.entregas(id) ON DELETE CASCADE,
  cliente_nombre text,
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
    tipo IN (
      'Venta',
      'Devolucion',
      'Ajuste',
      'Perdida',
      'Inventario inicial',
      'Rechazado',
      'Devolucion rechazado'
    )
  ),
  CONSTRAINT botellones_mov_direccion_check CHECK (
    direccion IN ('Entrada', 'Salida', 'Rechazo', 'Devolucion rechazo')
  ),
  CONSTRAINT botellones_mov_cantidad_check CHECK (cantidad > 0),
  CONSTRAINT botellones_mov_origen_check CHECK (
    origen IN ('Venta', 'Manual', 'Sistema', 'Chofer')
  ),
  CONSTRAINT botellones_mov_venta_check CHECK (
    (tipo = 'Venta' AND origen = 'Venta' AND direccion = 'Entrada' AND entrega_id IS NOT NULL)
    OR (tipo = 'Rechazado' AND direccion = 'Rechazo' AND origen IN ('Chofer', 'Manual', 'Venta'))
    OR (tipo = 'Devolucion rechazado' AND direccion = 'Devolucion rechazo' AND origen IN ('Manual', 'Chofer'))
    OR (tipo NOT IN ('Venta', 'Rechazado', 'Devolucion rechazado') AND origen NOT IN ('Venta', 'Chofer') AND entrega_id IS NULL)
  ),
  CONSTRAINT botellones_mov_devolucion_check CHECK (
    tipo <> 'Devolucion' OR direccion = 'Salida'
  ),
  CONSTRAINT botellones_mov_perdida_check CHECK (
    tipo <> 'Perdida' OR direccion = 'Salida'
  ),
  CONSTRAINT botellones_mov_inicial_check CHECK (
    tipo <> 'Inventario inicial' OR direccion = 'Entrada'
  ),
  CONSTRAINT botellones_mov_rechazado_check CHECK (
    tipo <> 'Rechazado' OR direccion = 'Rechazo'
  ),
  CONSTRAINT botellones_mov_dev_rechazado_check CHECK (
    tipo <> 'Devolucion rechazado' OR direccion = 'Devolucion rechazo'
  )
);

-- Migración idempotente para instalaciones previas de botellones_movimientos.
ALTER TABLE public.botellones_movimientos
  ADD COLUMN IF NOT EXISTS cliente_nombre text;

ALTER TABLE public.botellones_movimientos
  DROP CONSTRAINT IF EXISTS botellones_mov_tipo_check,
  DROP CONSTRAINT IF EXISTS botellones_mov_direccion_check,
  DROP CONSTRAINT IF EXISTS botellones_mov_origen_check,
  DROP CONSTRAINT IF EXISTS botellones_mov_venta_check,
  DROP CONSTRAINT IF EXISTS botellones_mov_rechazado_check,
  DROP CONSTRAINT IF EXISTS botellones_mov_dev_rechazado_check;

ALTER TABLE public.botellones_movimientos
  ADD CONSTRAINT botellones_mov_tipo_check CHECK (
    tipo IN (
      'Venta',
      'Devolucion',
      'Ajuste',
      'Perdida',
      'Inventario inicial',
      'Rechazado',
      'Devolucion rechazado'
    )
  ),
  ADD CONSTRAINT botellones_mov_direccion_check CHECK (
    direccion IN ('Entrada', 'Salida', 'Rechazo', 'Devolucion rechazo')
  ),
  ADD CONSTRAINT botellones_mov_origen_check CHECK (
    origen IN ('Venta', 'Manual', 'Sistema', 'Chofer')
  ),
  ADD CONSTRAINT botellones_mov_venta_check CHECK (
    (tipo = 'Venta' AND origen = 'Venta' AND direccion = 'Entrada' AND entrega_id IS NOT NULL)
    OR (tipo = 'Rechazado' AND direccion = 'Rechazo' AND origen IN ('Chofer', 'Manual', 'Venta'))
    OR (tipo = 'Devolucion rechazado' AND direccion = 'Devolucion rechazo' AND origen IN ('Manual', 'Chofer'))
    OR (tipo NOT IN ('Venta', 'Rechazado', 'Devolucion rechazado') AND origen NOT IN ('Venta', 'Chofer') AND entrega_id IS NULL)
  ),
  ADD CONSTRAINT botellones_mov_rechazado_check CHECK (
    tipo <> 'Rechazado' OR direccion = 'Rechazo'
  ),
  ADD CONSTRAINT botellones_mov_dev_rechazado_check CHECK (
    tipo <> 'Devolucion rechazado' OR direccion = 'Devolucion rechazo'
  );

COMMENT ON TABLE public.botellones_movimientos IS
  'Kardex de botellones vacíos y rechazados por chofer. Entrada/Salida controlan vacíos buenos; Rechazo y Devolucion rechazo controlan rechazados pendientes.';
COMMENT ON COLUMN public.botellones_movimientos.chofer_id IS
  'Chofer responsable de los vacíos o de la camioneta evaluada.';
COMMENT ON COLUMN public.botellones_movimientos.flota_id IS
  'Camioneta o unidad usada en el movimiento, si corresponde.';
COMMENT ON COLUMN public.botellones_movimientos.entrega_id IS
  'Venta que originó el movimiento automático. NULL en movimientos de planta/fábrica.';
COMMENT ON COLUMN public.botellones_movimientos.cliente_nombre IS
  'Referencia opcional de entrega/cliente.';
COMMENT ON COLUMN public.botellones_movimientos.tipo IS
  'Venta, Devolucion, Ajuste, Perdida, Inventario inicial, Rechazado o Devolucion rechazado.';
COMMENT ON COLUMN public.botellones_movimientos.direccion IS
  'Entrada/Salida para vacíos buenos; Rechazo/Devolucion rechazo para botellones rechazados en fábrica/recepción.';
COMMENT ON COLUMN public.botellones_movimientos.cantidad IS
  'Cantidad de botellones del movimiento (siempre positiva).';
COMMENT ON COLUMN public.botellones_movimientos.fecha IS
  'Fecha operativa del movimiento (zona América/La_Paz).';
COMMENT ON COLUMN public.botellones_movimientos.origen IS
  'Venta = generado por una entrega; Manual = registrado en fábrica/administración; Chofer = app chofer.';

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

  IF v_cantidad = 0 THEN
    DELETE FROM public.botellones_movimientos
    WHERE entrega_id = NEW.id
      AND tipo = 'Venta';
    RETURN NEW;
  END IF;

  UPDATE public.botellones_movimientos
  SET
    cantidad = v_cantidad,
    fecha = v_fecha,
    cliente_nombre = NULLIF(trim(COALESCE(NEW.cliente, '')), ''),
    motivo = left('Venta a ' || COALESCE(NULLIF(trim(NEW.cliente), ''), 'cliente'), 180),
    updated_at = now()
  WHERE entrega_id = NEW.id
    AND tipo = 'Venta';

  IF FOUND THEN
    RETURN NEW;
  END IF;

  IF v_chofer_id IS NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.botellones_movimientos (
    chofer_id, flota_id, entrega_id, cliente_nombre, tipo, direccion, cantidad, fecha,
    motivo, origen, registrado_por
  ) VALUES (
    v_chofer_id,
    NEW.flota_id,
    NEW.id,
    NULLIF(trim(COALESCE(NEW.cliente, '')), ''),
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
-- ============================================================================

INSERT INTO public.botellones_movimientos (
  chofer_id, flota_id, entrega_id, cliente_nombre, tipo, direccion, cantidad, fecha,
  motivo, origen, registrado_por, created_at
)
SELECT
  f.chofer_id,
  e.flota_id,
  e.id,
  NULLIF(trim(COALESCE(e.cliente, '')), ''),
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
        OR NOT public.fn_aquapanel_es_chofer()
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

DO $seed_permisos$
DECLARE
  v_columnas text[];
  v_tiene_orden boolean;
  v_tiene_activo boolean;
  v_permisos text[][] := ARRAY[
    ['botellones.ver', 'Botellones', 'Ver botellones por chofer', 'Consultar el kardex, saldo de vacíos y botellones rechazados/pendientes de cada chofer', '80'],
    ['botellones.registrar', 'Botellones', 'Registrar movimientos de botellones', 'Registrar devoluciones, rechazos, devoluciones de rechazados, ajustes, pérdidas e inventario inicial', '81']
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
    'Listar saldos, movimientos, rechazados y pendientes por chofer'
  ),
  (
    'rpc_registrar_movimiento_botellones',
    'botellones.registrar',
    false,
    false,
    'Registrar movimiento manual (devolución, rechazo, devolución de rechazado, ajuste, pérdida o inventario inicial)'
  ),
  (
    'rpc_anular_movimiento_botellones',
    'botellones.registrar',
    false,
    false,
    'Anular un movimiento manual, rechazo o devolución de rechazados'
  ),
  (
    'rpc_registrar_botellon_rechazado',
    'botellones.registrar',
    true,
    false,
    'Registrar botellones rechazados en recepción/fábrica'
  ),
  (
    'rpc_listar_botellones_rechazados_chofer',
    'botellones.ver',
    true,
    false,
    'Listar los botellones rechazados, devueltos y pendientes del chofer autenticado'
  )
ON CONFLICT (rpc_nombre) DO UPDATE SET
  permiso_codigo = EXCLUDED.permiso_codigo,
  admite_chofer = EXCLUDED.admite_chofer,
  requiere_revision = EXCLUDED.requiere_revision,
  descripcion = EXCLUDED.descripcion;

-- ============================================================================
-- 7. VISTAS DE CONSULTA
-- ============================================================================

DROP VIEW IF EXISTS public.v_botellones_chofer;
CREATE VIEW public.v_botellones_chofer
WITH (security_invoker = true) AS
WITH saldos AS (
  SELECT
    m.chofer_id,
    SUM(
      CASE
        WHEN m.direccion = 'Entrada' THEN m.cantidad
        WHEN m.direccion = 'Salida' THEN -m.cantidad
        ELSE 0
      END
    )::integer AS saldo_vacios,
    SUM(CASE WHEN m.tipo = 'Venta' THEN m.cantidad ELSE 0 END)::integer AS vacios_recibidos,
    SUM(CASE WHEN m.tipo = 'Devolucion' THEN m.cantidad ELSE 0 END)::integer AS vacios_devueltos,
    SUM(CASE WHEN m.tipo = 'Perdida' THEN m.cantidad ELSE 0 END)::integer AS vacios_perdidos,
    SUM(CASE WHEN m.tipo = 'Rechazado' THEN m.cantidad ELSE 0 END)::integer AS vacios_rechazados,
    SUM(CASE WHEN m.tipo = 'Devolucion rechazado' THEN m.cantidad ELSE 0 END)::integer AS vacios_rechazados_devueltos,
    SUM(
      CASE
        WHEN m.tipo = 'Rechazado' THEN m.cantidad
        WHEN m.tipo = 'Devolucion rechazado' THEN -m.cantidad
        ELSE 0
      END
    )::integer AS rechazados_pendientes,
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
  COALESCE(s.vacios_rechazados, 0) AS vacios_rechazados,
  COALESCE(s.vacios_rechazados_devueltos, 0) AS vacios_rechazados_devueltos,
  COALESCE(s.rechazados_pendientes, 0) AS rechazados_pendientes,
  COALESCE(s.ajustes, 0) AS ajustes,
  COALESCE(s.inventario_inicial, 0) AS inventario_inicial,
  COALESCE(s.total_movimientos, 0) AS total_movimientos,
  s.ultimo_movimiento
FROM public.choferes c
LEFT JOIN saldos s ON s.chofer_id = c.id
LEFT JOIN flota_actual fa ON fa.chofer_id = c.id;

COMMENT ON VIEW public.v_botellones_chofer IS
  'Saldo actual, rechazados acumulados, devoluciones de rechazados y pendientes por chofer.';

DROP VIEW IF EXISTS public.v_botellones_movimientos;
CREATE VIEW public.v_botellones_movimientos
WITH (security_invoker = true) AS
SELECT
  m.id,
  m.chofer_id,
  c.codigo AS chofer_codigo,
  c.nombre AS chofer_nombre,
  m.flota_id,
  f.nombre AS flota_nombre,
  m.entrega_id,
  COALESCE(NULLIF(trim(m.cliente_nombre), ''), e.cliente) AS entrega_cliente,
  m.cliente_nombre,
  m.tipo,
  m.direccion,
  m.cantidad,
  CASE
    WHEN m.direccion = 'Entrada' THEN m.cantidad
    WHEN m.direccion = 'Salida' THEN -m.cantidad
    WHEN m.direccion = 'Rechazo' THEN m.cantidad
    WHEN m.direccion = 'Devolucion rechazo' THEN -m.cantidad
    ELSE 0
  END AS cantidad_firmada,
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
  'Kardex de botellones vacíos, rechazados y devoluciones de rechazados por chofer y flota.';

GRANT SELECT ON public.v_botellones_chofer TO authenticated;
GRANT SELECT ON public.v_botellones_movimientos TO authenticated;

-- ============================================================================
-- 8. RPC: LISTAR SALDOS, MOVIMIENTOS, RECHAZADOS Y PENDIENTES (PANEL ADMIN)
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
  v_hoy date := timezone('America/La_Paz', now())::date;
  v_desde date := COALESCE(p_desde, date_trunc('month', v_hoy)::date);
  v_hasta date := COALESCE(p_hasta, v_hoy);
  v_limite integer := LEAST(GREATEST(COALESCE(p_limite, 200), 1), 1000);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_tipo text := CASE lower(trim(COALESCE(p_tipo, '')))
    WHEN 'venta' THEN 'Venta'
    WHEN 'devolucion' THEN 'Devolucion'
    WHEN 'devolución' THEN 'Devolucion'
    WHEN 'ajuste' THEN 'Ajuste'
    WHEN 'perdida' THEN 'Perdida'
    WHEN 'pérdida' THEN 'Perdida'
    WHEN 'rechazado' THEN 'Rechazado'
    WHEN 'rechazados' THEN 'Rechazado'
    WHEN 'devolucion rechazado' THEN 'Devolucion rechazado'
    WHEN 'devolución rechazado' THEN 'Devolucion rechazado'
    WHEN 'devolucion rechazados' THEN 'Devolucion rechazado'
    WHEN 'devolución rechazados' THEN 'Devolucion rechazado'
    WHEN 'devolucion_rechazado' THEN 'Devolucion rechazado'
    WHEN 'inventario inicial' THEN 'Inventario inicial'
    ELSE NULL
  END;
  v_choferes jsonb := '[]'::jsonb;
  v_movimientos jsonb := '[]'::jsonb;
  v_resumen jsonb := '{}'::jsonb;
  v_total integer := 0;
  v_saldo_total integer := 0;
  v_choferes_con_saldo integer := 0;
  v_rechazados_acumulados_total integer := 0;
  v_rechazados_devueltos_total integer := 0;
  v_rechazados_pendientes_total integer := 0;
  v_choferes_con_rechazados integer := 0;
BEGIN
  -- Visible para el propietario y para todos los usuarios administrativos
  -- activos creados desde el propietario (no para cuentas de chofer).
  IF public.fn_aquapanel_seguridad_activa() THEN
    IF NOT public.fn_aquapanel_usuario_activo() OR public.fn_aquapanel_es_chofer() THEN
      RAISE EXCEPTION 'Sin permiso para ver el módulo de botellones' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_desde > v_hasta THEN
    RAISE EXCEPTION 'La fecha inicial no puede ser posterior a la fecha final';
  END IF;

  -- Saldo actual y totales históricos por chofer.
  WITH saldos AS (
    SELECT
      m.chofer_id,
      SUM(
        CASE
          WHEN m.direccion = 'Entrada' THEN m.cantidad
          WHEN m.direccion = 'Salida' THEN -m.cantidad
          ELSE 0
        END
      )::integer AS saldo_vacios,
      SUM(CASE WHEN m.tipo = 'Venta' THEN m.cantidad ELSE 0 END)::integer AS vacios_recibidos,
      SUM(CASE WHEN m.tipo = 'Devolucion' THEN m.cantidad ELSE 0 END)::integer AS vacios_devueltos,
      SUM(CASE WHEN m.tipo = 'Perdida' THEN m.cantidad ELSE 0 END)::integer AS vacios_perdidos,
      SUM(CASE WHEN m.tipo = 'Rechazado' THEN m.cantidad ELSE 0 END)::integer AS vacios_rechazados,
      SUM(CASE WHEN m.tipo = 'Devolucion rechazado' THEN m.cantidad ELSE 0 END)::integer AS vacios_rechazados_devueltos,
      SUM(
        CASE
          WHEN m.tipo = 'Rechazado' THEN m.cantidad
          WHEN m.tipo = 'Devolucion rechazado' THEN -m.cantidad
          ELSE 0
        END
      )::integer AS rechazados_pendientes,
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
  SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.rechazados_pendientes DESC, x.saldo_vacios DESC, x.nombre), '[]'::jsonb)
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
      COALESCE(s.vacios_rechazados, 0) AS vacios_rechazados,
      COALESCE(s.vacios_rechazados_devueltos, 0) AS vacios_rechazados_devueltos,
      COALESCE(s.rechazados_pendientes, 0) AS rechazados_pendientes,
      COALESCE(s.ajustes, 0) AS ajustes,
      COALESCE(s.inventario_inicial, 0) AS inventario_inicial,
      COALESCE(s.movimientos, 0) AS movimientos,
      s.ultimo_movimiento
    FROM public.choferes c
    LEFT JOIN saldos s ON s.chofer_id = c.id
    LEFT JOIN flota_actual fa ON fa.chofer_id = c.id
  ) x;

  -- Totales acumulados actuales (no dependen del rango de fechas, sí del chofer filtrado).
  SELECT
    COALESCE(SUM(CASE WHEN direccion = 'Entrada' THEN cantidad WHEN direccion = 'Salida' THEN -cantidad ELSE 0 END), 0)::integer,
    COALESCE(SUM(CASE WHEN tipo = 'Rechazado' THEN cantidad ELSE 0 END), 0)::integer,
    COALESCE(SUM(CASE WHEN tipo = 'Devolucion rechazado' THEN cantidad ELSE 0 END), 0)::integer,
    COALESCE(SUM(CASE WHEN tipo = 'Rechazado' THEN cantidad WHEN tipo = 'Devolucion rechazado' THEN -cantidad ELSE 0 END), 0)::integer
  INTO
    v_saldo_total,
    v_rechazados_acumulados_total,
    v_rechazados_devueltos_total,
    v_rechazados_pendientes_total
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
    HAVING SUM(
      CASE
        WHEN direccion = 'Entrada' THEN cantidad
        WHEN direccion = 'Salida' THEN -cantidad
        ELSE 0
      END
    ) > 0
  ) q;

  SELECT COUNT(*)::integer
  INTO v_choferes_con_rechazados
  FROM (
    SELECT chofer_id
    FROM public.botellones_movimientos
    WHERE NOT anulado
      AND (p_chofer_id IS NULL OR chofer_id = p_chofer_id)
    GROUP BY chofer_id
    HAVING SUM(
      CASE
        WHEN tipo = 'Rechazado' THEN cantidad
        WHEN tipo = 'Devolucion rechazado' THEN -cantidad
        ELSE 0
      END
    ) > 0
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
      COALESCE(NULLIF(trim(m.cliente_nombre), ''), e.cliente) AS entrega_cliente,
      m.cliente_nombre,
      m.tipo,
      m.direccion,
      m.cantidad,
      CASE
        WHEN m.direccion = 'Entrada' THEN m.cantidad
        WHEN m.direccion = 'Salida' THEN -m.cantidad
        WHEN m.direccion = 'Rechazo' THEN m.cantidad
        WHEN m.direccion = 'Devolucion rechazo' THEN -m.cantidad
        ELSE 0
      END AS cantidad_firmada,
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

  -- Resumen del periodo + acumulados actuales.
  SELECT jsonb_build_object(
    'saldo_total', v_saldo_total,
    'choferes_con_saldo', v_choferes_con_saldo,
    'rechazados_acumulados_total', v_rechazados_acumulados_total,
    'rechazados_devueltos_total', v_rechazados_devueltos_total,
    'rechazados_pendientes_total', v_rechazados_pendientes_total,
    'choferes_con_rechazados', v_choferes_con_rechazados,
    'recibidos_periodo', COALESCE(SUM(CASE WHEN tipo = 'Venta' THEN cantidad ELSE 0 END), 0)::integer,
    'devueltos_periodo', COALESCE(SUM(CASE WHEN tipo = 'Devolucion' THEN cantidad ELSE 0 END), 0)::integer,
    'perdidos_periodo', COALESCE(SUM(CASE WHEN tipo = 'Perdida' THEN cantidad ELSE 0 END), 0)::integer,
    'rechazados_periodo', COALESCE(SUM(CASE WHEN tipo = 'Rechazado' THEN cantidad ELSE 0 END), 0)::integer,
    'devueltos_rechazados_periodo', COALESCE(SUM(CASE WHEN tipo = 'Devolucion rechazado' THEN cantidad ELSE 0 END), 0)::integer,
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
-- 9. RPC: REGISTRAR MOVIMIENTO MANUAL (ADMINISTRACIÓN / FÁBRICA / RECEPCIÓN)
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
  v_hoy date := GREATEST(CURRENT_DATE, timezone('America/La_Paz', now())::date);
  v_fecha date := COALESCE(p_fecha, timezone('America/La_Paz', now())::date);
  v_motivo text := NULLIF(trim(COALESCE(p_motivo, '')), '');
  v_operador text;
  v_saldo integer := 0;
  v_saldo_nuevo integer := 0;
  v_rech_pendientes integer := 0;
  v_rech_pendientes_nuevo integer := 0;
  v_id uuid;
BEGIN
  IF public.fn_aquapanel_seguridad_activa() THEN
    PERFORM public.fn_aquapanel_validar_operacion_admin('botellones.registrar');
    v_operador := public.fn_aquapanel_operador_actual();
  ELSE
    v_operador := 'Administración';
  END IF;

  -- Bloquea al chofer para serializar salidas y devoluciones concurrentes.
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
    WHEN 'rechazado' THEN 'Rechazado'
    WHEN 'rechazados' THEN 'Rechazado'
    WHEN 'devolucion rechazado' THEN 'Devolucion rechazado'
    WHEN 'devolución rechazado' THEN 'Devolucion rechazado'
    WHEN 'devolucion rechazados' THEN 'Devolucion rechazado'
    WHEN 'devolución rechazados' THEN 'Devolucion rechazado'
    WHEN 'devolucion_rechazado' THEN 'Devolucion rechazado'
    WHEN 'inventario inicial' THEN 'Inventario inicial'
    ELSE NULL
  END;

  IF v_tipo IS NULL THEN
    RAISE EXCEPTION 'Tipo inválido. Usa Devolucion, Rechazado, Devolucion rechazado, Perdida, Ajuste o Inventario inicial';
  END IF;

  IF v_tipo = 'Rechazado' THEN
    v_direccion := 'Rechazo';
  ELSIF v_tipo = 'Devolucion rechazado' THEN
    v_direccion := 'Devolucion rechazo';
  ELSE
    v_direccion := CASE lower(trim(COALESCE(p_direccion, '')))
      WHEN 'entrada' THEN 'Entrada'
      WHEN 'salida' THEN 'Salida'
      ELSE NULL
    END;
  END IF;

  IF v_direccion IS NULL THEN
    RAISE EXCEPTION 'Dirección inválida. Usa Entrada o Salida';
  END IF;

  IF v_cantidad <= 0 THEN
    RAISE EXCEPTION 'La cantidad debe ser mayor a cero';
  END IF;

  IF v_fecha > v_hoy THEN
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

  IF v_tipo IN ('Ajuste', 'Rechazado') AND v_motivo IS NULL THEN
    RAISE EXCEPTION 'Este tipo de movimiento requiere un motivo';
  END IF;

  IF v_tipo = 'Devolucion rechazado' AND v_motivo IS NULL THEN
    v_motivo := 'Devolución de botellones rechazados';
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

  SELECT
    COALESCE(SUM(CASE WHEN direccion = 'Entrada' THEN cantidad WHEN direccion = 'Salida' THEN -cantidad ELSE 0 END), 0)::integer,
    COALESCE(SUM(CASE WHEN tipo = 'Rechazado' THEN cantidad WHEN tipo = 'Devolucion rechazado' THEN -cantidad ELSE 0 END), 0)::integer
  INTO v_saldo, v_rech_pendientes
  FROM public.botellones_movimientos
  WHERE chofer_id = p_chofer_id
    AND NOT anulado;

  IF v_tipo IN ('Devolucion', 'Perdida') AND v_cantidad > v_saldo THEN
    RAISE EXCEPTION
      'El chofer solo tiene % vacío(s) registrado(s); no se puede registrar una salida de %',
      v_saldo,
      v_cantidad;
  END IF;

  IF v_tipo = 'Devolucion rechazado' AND v_cantidad > v_rech_pendientes THEN
    RAISE EXCEPTION
      'El chofer solo tiene % botellón(es) rechazado(s) pendiente(s) por devolver; no se puede registrar devolución de %',
      v_rech_pendientes,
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

  v_saldo_nuevo := v_saldo + CASE
    WHEN v_direccion = 'Entrada' THEN v_cantidad
    WHEN v_direccion = 'Salida' THEN -v_cantidad
    ELSE 0
  END;

  v_rech_pendientes_nuevo := v_rech_pendientes + CASE
    WHEN v_tipo = 'Rechazado' THEN v_cantidad
    WHEN v_tipo = 'Devolucion rechazado' THEN -v_cantidad
    ELSE 0
  END;

  RETURN jsonb_build_object(
    'success', true,
    'id', v_id,
    'chofer_id', p_chofer_id,
    'chofer_nombre', v_chofer.nombre,
    'tipo', v_tipo,
    'direccion', v_direccion,
    'cantidad', v_cantidad,
    'saldo_anterior', v_saldo,
    'saldo_nuevo', v_saldo_nuevo,
    'rechazados_pendientes_anterior', v_rech_pendientes,
    'rechazados_pendientes_nuevo', v_rech_pendientes_nuevo
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_registrar_movimiento_botellones(uuid, uuid, text, text, integer, date, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_registrar_movimiento_botellones(uuid, uuid, text, text, integer, date, text) TO authenticated;

-- ============================================================================
-- 10. RPC: REGISTRAR BOTELLÓN RECHAZADO (FÁBRICA / RECEPCIÓN / CHOFER)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_registrar_botellon_rechazado(
  p_flota_id uuid DEFAULT NULL,
  p_cantidad integer DEFAULT 1,
  p_motivo text DEFAULT NULL,
  p_cliente_nombre text DEFAULT NULL,
  p_entrega_id uuid DEFAULT NULL,
  p_fecha date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_chofer_id uuid;
  v_chofer public.choferes%ROWTYPE;
  v_flota_id uuid := p_flota_id;
  v_entrega_id uuid := NULL;
  v_cantidad integer := COALESCE(p_cantidad, 0);
  v_hoy date := timezone('America/La_Paz', now())::date;
  v_fecha date := COALESCE(p_fecha, timezone('America/La_Paz', now())::date);
  v_motivo text := NULLIF(left(trim(COALESCE(p_motivo, '')), 240), '');
  v_cliente text := NULLIF(left(trim(COALESCE(p_cliente_nombre, '')), 140), '');
  v_origen text := 'Chofer';
  v_operador text := 'Chofer';
  v_id uuid;
  v_rechazados_hoy integer := 0;
  v_rechazados_pendientes integer := 0;
BEGIN
  IF public.fn_aquapanel_seguridad_activa() THEN
    IF NOT public.fn_aquapanel_usuario_activo() THEN
      RAISE EXCEPTION 'Usuario no autorizado' USING ERRCODE = '42501';
    END IF;

    IF public.fn_aquapanel_es_chofer() THEN
      v_chofer_id := public.fn_aquapanel_chofer_actual();
      IF v_chofer_id IS NULL THEN
        RAISE EXCEPTION 'Cuenta de chofer no vinculada' USING ERRCODE = '42501';
      END IF;
      IF v_flota_id IS NOT NULL THEN
        PERFORM public.fn_aquapanel_exigir_flota_chofer(v_flota_id);
      ELSE
        SELECT f.id INTO v_flota_id
        FROM public.flota f
        WHERE f.chofer_id = v_chofer_id
          AND f.estado = 'ruta'
        ORDER BY f.created_at DESC NULLS LAST
        LIMIT 1;
      END IF;
      v_origen := 'Chofer';
    ELSE
      PERFORM public.fn_aquapanel_validar_operacion_admin('botellones.registrar');
      IF v_flota_id IS NOT NULL THEN
        SELECT f.chofer_id INTO v_chofer_id
        FROM public.flota f
        WHERE f.id = v_flota_id;
      END IF;
      v_origen := 'Manual';
      v_operador := COALESCE(NULLIF(public.fn_aquapanel_operador_actual(), ''), 'Administración');
    END IF;
  ELSE
    IF v_flota_id IS NOT NULL THEN
      SELECT f.chofer_id INTO v_chofer_id
      FROM public.flota f
      WHERE f.id = v_flota_id;
    END IF;
  END IF;

  IF v_chofer_id IS NULL THEN
    RAISE EXCEPTION 'No se pudo identificar al chofer para el rechazo';
  END IF;

  SELECT * INTO v_chofer
  FROM public.choferes
  WHERE id = v_chofer_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Chofer no encontrado';
  END IF;

  IF v_origen = 'Chofer' THEN
    v_operador := COALESCE(NULLIF(trim(v_chofer.nombre), ''), 'Chofer');
  END IF;

  IF v_cantidad <= 0 THEN
    RAISE EXCEPTION 'La cantidad de botellones rechazados debe ser mayor a cero';
  END IF;

  IF v_motivo IS NULL THEN
    RAISE EXCEPTION 'Indica el motivo del botellón rechazado';
  END IF;

  IF v_fecha > GREATEST(CURRENT_DATE, v_hoy) THEN
    RAISE EXCEPTION 'La fecha no puede ser futura';
  END IF;

  IF v_fecha < DATE '2000-01-01' THEN
    RAISE EXCEPTION 'La fecha es demasiado antigua';
  END IF;

  IF p_entrega_id IS NOT NULL THEN
    SELECT e.id, COALESCE(v_cliente, NULLIF(trim(COALESCE(e.cliente, '')), ''))
    INTO v_entrega_id, v_cliente
    FROM public.entregas e
    WHERE e.id = p_entrega_id
      AND (v_flota_id IS NULL OR e.flota_id = v_flota_id);
  END IF;

  INSERT INTO public.botellones_movimientos (
    chofer_id, flota_id, entrega_id, cliente_nombre, tipo, direccion,
    cantidad, fecha, motivo, origen, registrado_por
  ) VALUES (
    v_chofer_id,
    v_flota_id,
    v_entrega_id,
    v_cliente,
    'Rechazado',
    'Rechazo',
    v_cantidad,
    v_fecha,
    v_motivo,
    v_origen,
    v_operador
  )
  RETURNING id INTO v_id;

  SELECT
    COALESCE(SUM(CASE WHEN tipo = 'Rechazado' AND fecha = v_fecha THEN cantidad ELSE 0 END), 0)::integer,
    COALESCE(SUM(CASE WHEN tipo = 'Rechazado' THEN cantidad WHEN tipo = 'Devolucion rechazado' THEN -cantidad ELSE 0 END), 0)::integer
  INTO v_rechazados_hoy, v_rechazados_pendientes
  FROM public.botellones_movimientos
  WHERE chofer_id = v_chofer_id
    AND NOT anulado;

  RETURN jsonb_build_object(
    'success', true,
    'id', v_id,
    'chofer_id', v_chofer_id,
    'chofer_nombre', v_chofer.nombre,
    'flota_id', v_flota_id,
    'entrega_id', v_entrega_id,
    'cliente_nombre', v_cliente,
    'cantidad', v_cantidad,
    'motivo', v_motivo,
    'fecha', v_fecha,
    'rechazados_hoy', v_rechazados_hoy,
    'rechazados_pendientes', v_rechazados_pendientes
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_registrar_botellon_rechazado(uuid, integer, text, text, uuid, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_registrar_botellon_rechazado(uuid, integer, text, text, uuid, date) TO authenticated;

-- ============================================================================
-- 11. RPC: LISTAR RECHAZADOS, DEVUELTOS Y PENDIENTES DEL CHOFER AUTENTICADO
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_listar_botellones_rechazados_chofer(
  p_fecha date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_chofer_id uuid;
  v_fecha date := COALESCE(p_fecha, timezone('America/La_Paz', now())::date);
  v_registros jsonb := '[]'::jsonb;
  v_total_hoy integer := 0;
  v_acumulados integer := 0;
  v_devueltos integer := 0;
  v_pendientes integer := 0;
BEGIN
  IF public.fn_aquapanel_seguridad_activa() THEN
    IF NOT public.fn_aquapanel_usuario_activo() THEN
      RAISE EXCEPTION 'Usuario no autorizado' USING ERRCODE = '42501';
    END IF;
    IF NOT public.fn_aquapanel_es_chofer() THEN
      RAISE EXCEPTION 'Esta consulta es solo para choferes' USING ERRCODE = '42501';
    END IF;
    v_chofer_id := public.fn_aquapanel_chofer_actual();
  END IF;

  IF v_chofer_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', true,
      'fecha', v_fecha,
      'total_rechazados', 0,
      'rechazados_acumulados', 0,
      'rechazados_devueltos', 0,
      'rechazados_pendientes', 0,
      'registros', '[]'::jsonb
    );
  END IF;

  SELECT
    COALESCE(SUM(CASE WHEN tipo = 'Rechazado' AND fecha = v_fecha THEN cantidad ELSE 0 END), 0)::integer,
    COALESCE(SUM(CASE WHEN tipo = 'Rechazado' THEN cantidad ELSE 0 END), 0)::integer,
    COALESCE(SUM(CASE WHEN tipo = 'Devolucion rechazado' THEN cantidad ELSE 0 END), 0)::integer,
    COALESCE(SUM(CASE WHEN tipo = 'Rechazado' THEN cantidad WHEN tipo = 'Devolucion rechazado' THEN -cantidad ELSE 0 END), 0)::integer
  INTO v_total_hoy, v_acumulados, v_devueltos, v_pendientes
  FROM public.botellones_movimientos
  WHERE chofer_id = v_chofer_id
    AND tipo IN ('Rechazado', 'Devolucion rechazado')
    AND NOT anulado;

  SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.fecha DESC, x.created_at DESC), '[]'::jsonb)
  INTO v_registros
  FROM (
    SELECT
      m.id,
      m.flota_id,
      f.nombre AS flota_nombre,
      m.entrega_id,
      COALESCE(NULLIF(trim(m.cliente_nombre), ''), e.cliente) AS cliente_nombre,
      m.tipo,
      m.direccion,
      m.cantidad,
      m.motivo,
      m.registrado_por,
      m.fecha,
      m.created_at
    FROM public.botellones_movimientos m
    LEFT JOIN public.flota f ON f.id = m.flota_id
    LEFT JOIN public.entregas e ON e.id = m.entrega_id
    WHERE m.chofer_id = v_chofer_id
      AND m.tipo IN ('Rechazado', 'Devolucion rechazado')
      AND NOT m.anulado
    ORDER BY m.fecha DESC, m.created_at DESC
    LIMIT 100
  ) x;

  RETURN jsonb_build_object(
    'success', true,
    'fecha', v_fecha,
    'total_rechazados', v_total_hoy,
    'rechazados_acumulados', v_acumulados,
    'rechazados_devueltos', v_devueltos,
    'rechazados_pendientes', v_pendientes,
    'registros', v_registros
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_listar_botellones_rechazados_chofer(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_listar_botellones_rechazados_chofer(date) TO authenticated;

-- ============================================================================
-- 12. RPC: ANULAR MOVIMIENTO MANUAL, RECHAZO O DEVOLUCIÓN DE RECHAZADO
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
  v_rech_pendientes integer := 0;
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

  IF v_mov.tipo = 'Rechazado' THEN
    SELECT COALESCE(
      SUM(
        CASE
          WHEN tipo = 'Rechazado' THEN cantidad
          WHEN tipo = 'Devolucion rechazado' THEN -cantidad
          ELSE 0
        END
      ), 0
    )::integer
    INTO v_rech_pendientes
    FROM public.botellones_movimientos
    WHERE chofer_id = v_mov.chofer_id
      AND NOT anulado;

    IF (v_rech_pendientes - v_mov.cantidad) < 0 THEN
      RAISE EXCEPTION 'No se puede anular este rechazo porque ya tiene devoluciones registradas; anula primero la devolución de rechazados.';
    END IF;
  END IF;

  UPDATE public.botellones_movimientos
  SET
    anulado = true,
    anulado_por = COALESCE(NULLIF(v_operador, ''), 'Administración'),
    anulado_at = now(),
    anulado_motivo = v_motivo,
    updated_at = now()
  WHERE id = p_movimiento_id;

  SELECT
    COALESCE(SUM(CASE WHEN direccion = 'Entrada' THEN cantidad WHEN direccion = 'Salida' THEN -cantidad ELSE 0 END), 0)::integer,
    COALESCE(SUM(CASE WHEN tipo = 'Rechazado' THEN cantidad WHEN tipo = 'Devolucion rechazado' THEN -cantidad ELSE 0 END), 0)::integer
  INTO v_saldo, v_rech_pendientes
  FROM public.botellones_movimientos
  WHERE chofer_id = v_mov.chofer_id
    AND NOT anulado;

  RETURN jsonb_build_object(
    'success', true,
    'id', p_movimiento_id,
    'saldo_nuevo', v_saldo,
    'rechazados_pendientes_nuevo', v_rech_pendientes
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_anular_movimiento_botellones(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_anular_movimiento_botellones(uuid, text) TO authenticated;

-- ============================================================================
-- 13. VISIBILIDAD AUTOMÁTICA PARA EL PROPIETARIO Y TODOS LOS USUARIOS CREADOS
--     DESDE EL PROPIETARIO (ADMINISTRADORES ACTUALES Y FUTUROS)
-- ============================================================================

DO $grant_admins$
BEGIN
  IF to_regclass('public.aquapanel_usuarios') IS NOT NULL
     AND to_regclass('public.aquapanel_permisos') IS NOT NULL
     AND to_regclass('public.aquapanel_usuario_permisos') IS NOT NULL THEN
    INSERT INTO public.aquapanel_usuario_permisos (usuario_id, permiso_codigo, permitido)
    SELECT u.id, p.codigo, true
    FROM public.aquapanel_usuarios u
    CROSS JOIN public.aquapanel_permisos p
    WHERE u.rol = 'administrador'
      AND u.activo
      AND p.codigo = 'botellones.ver'
    ON CONFLICT (usuario_id, permiso_codigo) DO UPDATE SET
      permitido = true;
  END IF;
END
$grant_admins$;

CREATE OR REPLACE FUNCTION public.fn_botellones_auto_permiso_admin()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.rol = 'administrador'
     AND to_regclass('public.aquapanel_permisos') IS NOT NULL
     AND to_regclass('public.aquapanel_usuario_permisos') IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.aquapanel_permisos WHERE codigo = 'botellones.ver') THEN
    INSERT INTO public.aquapanel_usuario_permisos (usuario_id, permiso_codigo, permitido)
    VALUES (NEW.id, 'botellones.ver', true)
    ON CONFLICT (usuario_id, permiso_codigo) DO UPDATE SET
      permitido = true;
  END IF;
  RETURN NEW;
END;
$function$;

DO $trg_admins$
BEGIN
  IF to_regclass('public.aquapanel_usuarios') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_botellones_auto_permiso_admin ON public.aquapanel_usuarios;
    CREATE TRIGGER trg_botellones_auto_permiso_admin
      AFTER INSERT ON public.aquapanel_usuarios
      FOR EACH ROW
      EXECUTE FUNCTION public.fn_botellones_auto_permiso_admin();
  END IF;
END
$trg_admins$;

COMMIT;
