# Liquidaciones y reportes por camioneta

## Activación

1. Ejecuta la versión completa de `liquidacion_diaria_chofer.sql` en el editor SQL del proyecto Supabase de AguaPanel, incluso si ya habías instalado la primera versión. Requiere las tablas operativas y las funciones de permisos del sistema. El script conserva las declaraciones existentes.
2. Publica los HTML con `subir_github.bat`. El BAT no modifica Supabase.
3. Para revisar desde Flota, usa una cuenta con `flota.ver`. Para aprobar, observar o reabrir requiere también `flota.cerrar_ruta` o ser propietario.

## Operación

- El chofer entra en **Historial → Liquidar mi jornada**, cuenta el dinero y los vacíos, explica las diferencias y confirma. El cierre usa la fecha de Bolivia. El estado y la última observación se muestran al consultar nuevamente la jornada del día.
- En **Flota → Liquidaciones y reportes → Ventas y aprobaciones**, selecciona hoy, ayer, esta semana, este mes o un intervalo de hasta 366 días. En fechas personalizadas pulsa **Consultar**. El informe muestra también ventas entregadas sin declaración.
- Despliega la jornada. Comprueba los cobros, clientes, productos, pagos, saldo y comisión. Registra el efectivo y los envases que recibe administración. Indica el retorno físico de cada producto, incluido cero cuando corresponda. Una observación requiere motivo. Para resolverla, registra lo recibido y explica la solución al aprobar.
- La recepción documenta el conteo. El inventario y el corte semanal siguen en sus acciones habituales. No ingreses un abono ni un gasto nuevo por el solo hecho de aprobar.
- Si hubo varias camionetas para un chofer, sus ventas se distinguen por unidad. El dinero declarado corresponde a la jornada completa. Selecciona **Todas** para aprobarla.
- **Ver archivo aprobado** aplica el estado aprobado al periodo y a los filtros seleccionados. Puedes imprimir un comprobante, el consolidado o todas las jornadas detalladas. Selecciona **Guardar como PDF** en el diálogo de impresión si necesitas un archivo digital.
- **Reabrir revisión** requiere un motivo y preserva las revisiones anteriores. Permite corregir la recepción administrativa. Las ventas y la declaración original siguen cerradas.

## Cómo leer los datos

Las ventas incluyen crédito. El efectivo esperado suma ventas en efectivo y abonos en efectivo y resta egresos en efectivo. La comisión se calcula con los datos registrados en las entregas. La liquidación no deduce nuevamente la comisión ni aplica cargos automáticos por etiquetas o mantenimiento.

D1, D2 y siguientes agrupan por transacción los cambios en la cantidad inicial de la unidad desde la instalación. El saldo corresponde al inventario del momento de la declaración. El informe no reconstruye despachos anteriores a la instalación. Una declaración previa sin detalle se reconstruye con la información disponible y se conserva al revisarla. Para ventas sin cierre, se utiliza la asociación de flota y chofer disponible al consultar. Conviene liquidar antes de reasignar una camioneta.

## Pruebas locales

`node scripts/test-jornada.mjs` comprueba los HTML, el envío, las diferencias y la consolidación sin dependencias adicionales.

Para ejecutar el ensayo aislado en PostgreSQL y DOM con datos ficticios, instala las dependencias de prueba con `npm install --prefix node_modules/qa-agua --ignore-scripts @electric-sql/pglite@0.6.3 jsdom@31.3.0` y ejecuta `node scripts/test-revision.mjs`. No usa credenciales ni datos reales.
