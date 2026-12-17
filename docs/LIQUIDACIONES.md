# Liquidaciones y reportes por camioneta

## Activación

1. Ejecuta la versión completa de `liquidacion_diaria_chofer.sql` en el editor SQL del proyecto Supabase de AguaPanel, incluso si ya habías instalado la primera versión. Requiere las tablas operativas y las funciones de permisos del sistema. El script conserva las declaraciones existentes.
2. Publica los HTML con `subir_github.bat`. El BAT no modifica Supabase.
3. Para revisar desde Flota, usa una cuenta con `flota.ver`. Para aprobar, observar o reabrir requiere también `flota.cerrar_ruta` o ser propietario.

## Jornadas pendientes y nota diaria

Actualiza la base con el SQL completo. El chofer puede abrir el aviso de Ruta o entrar en Historial → Liquidar mi jornada y elegir una fecha pendiente de Bolivia. Antes de confirmar, comprueba la fecha y usa el conteo correspondiente a ese día. El cierre de ayer no modifica las ventas ni el inventario de hoy. Si ya hubo un corte administrativo, revisa primero Historial de cortes. El selector omite los días cubiertos hasta la fecha del último corte.

La nota de carga muestra anterior, carga nueva, disponible, vendido y saldo. Por ejemplo, si quedan 10 y se reciben 20, hay 30 disponibles. Al vender 5 quedan 25. Solo se solicita la cantidad nueva. La liquidación económica deja la mercadería en la camioneta. Cerrar la ruta es otra operación.

Los saldos quedan registrados desde la instalación. Si no hay saldo histórico, se muestra un guion. El primer día de instalación, el saldo anterior se estima a partir del disponible, las cargas y las ventas registradas. Liquida antes de reasignar una camioneta porque las ventas sin declaración dependen del chofer asignado.

## Recargas y gastos

Antes de actualizar, comprueba que estén instalados los módulos de solicitudes, botellones y caja chica. La migración amplía esos módulos. Para despachar, asigna permisos de solicitudes y registro de botellones al despachador. Ejecuta `subir_github.bat --validar --no-pause` para las pruebas locales.

1. El chofer abre Solicitar productos. En la primera carga deja los retornos en cero. Cuando vuelve a fábrica, indica los vacíos totales de esa entrega, cuántos son de competencia, los canastillos vacíos y los rechazos anteriores devueltos aparte. Un canastillo de 40 sachets cuenta como un canastillo.
2. Administración aprueba. En Despachar a camioneta revisa los conteos, identifica los rechazados del total actual y explica cualquier diferencia o rechazo. Con 30 recibidos y uno rechazado deben quedar 29 aptos y un rechazo. Si la operación falla, revisa primero el saldo del chofer en Botellones. Las solicitudes anteriores a la actualización conservan el despacho anterior.
3. Al liquidar, cuenta solo los vacíos que aún están en la camioneta. Revisa los recibidos en cada recarga en el historial de solicitudes. Los canastillos se cuentan por recepción. No se calcula un saldo de canastillos prestados. Los rechazos previos se aplican a los pendientes de rechazo. El cierre incluye las etiquetas de competencia de las recargas y las finales.
4. En Gastos del chofer, registra gasolina en efectivo de la venta diaria. En Caja chica, administración elige la camioneta, registra el egreso por mantenimiento e indica el método real, por ejemplo QR. El chofer consulta el saldo.
5. Para probar 5 + 1, configura el producto con precio de venta Bs 12 y precio de fábrica Bs 6. Con un cliente de precio editable agrega seis unidades y pulsa 5 + 1 en el carrito. Verifica Bs 60 de venta, seis unidades de salida y Bs 24 de comisión bruta. Si cambias la cantidad, vuelve a aplicar la promoción. El precio medio debe expresarse en centavos exactos.
6. Para empresas, abre Clientes → Editar → Créditos nuevos y elige vencimiento a fin de mes. Registra las entregas como Crédito. Revisa el saldo mensual en Ventas y aprobaciones. Al abonar se reduce el pendiente. Las notas existentes mantienen su plazo original. La retención y la selección de facturas para IT siguen las reglas actuales.

## Operación

- El chofer entra en **Historial → Liquidar mi jornada**, cuenta el dinero y los vacíos, explica las diferencias y confirma. El cierre usa la fecha de Bolivia. El estado y la última observación se muestran al consultar nuevamente la jornada del día.
- En **Flota → Liquidaciones y reportes → Ventas y aprobaciones**, selecciona hoy, ayer, esta semana, este mes o un intervalo de hasta 366 días. En fechas personalizadas pulsa **Consultar**. El informe muestra también ventas entregadas sin declaración.
- Despliega la jornada. Comprueba los cobros, clientes, productos, pagos, saldo y comisión. Registra el efectivo y los envases que recibe administración. Indica el retorno físico de cada producto, incluido cero cuando corresponda. Una observación requiere motivo. Para resolverla, registra lo recibido y explica la solución al aprobar.
- La recepción documenta el conteo. El inventario y el corte semanal siguen en sus acciones habituales. No ingreses un abono ni un gasto nuevo por el solo hecho de aprobar.
- Si hubo varias camionetas para un chofer, sus ventas se distinguen por unidad. El dinero declarado corresponde a la jornada completa. Selecciona **Todas** para aprobarla.
- **Ver archivo aprobado** aplica el estado aprobado al periodo y a los filtros seleccionados. Puedes imprimir un comprobante, el consolidado o todas las jornadas detalladas. Selecciona **Guardar como PDF** en el diálogo de impresión si necesitas un archivo digital.
- **Reabrir revisión** requiere un motivo y preserva las revisiones anteriores. Permite corregir la recepción administrativa. Las ventas y la declaración original siguen cerradas.

## Cómo leer los datos

Las ventas incluyen crédito. El efectivo esperado suma ventas en efectivo y abonos en efectivo y resta egresos en efectivo. Los totales de ventas muestran comisión bruta. En el detalle de cada declaración aprobada figura la comisión neta luego de descuentos. Una jornada anterior sin desglose conserva sus datos originales.

## Reglas comerciales

1. En **Productos**, abre cada producto y escribe su **Precio de fábrica** en bolivianos. Se guarda una copia por línea de venta. Para nuevas entregas se calcula (precio cobrado − precio de fábrica) × cantidad. En blanco continúa la comisión anterior. No uses el costo de producción como sustituto del precio de fábrica.
2. En **Liquidar mi jornada**, el chofer cuenta los vacíos que aún lleva e indica cuántos son de competencia. Si entrega 53, cinco de ellos de competencia, escribe 53 y 5. Administración verifica ambos números. El descuento por etiquetas es Bs 5.
3. Si se esperaban 55 y llegaron 53, administración puede descontar de cero a dos botellones a Bs 35 cada uno. Revisa préstamos y ventas antes de decidir. Para los no cobrados, deja el motivo y la referencia en la nota. Un faltante descontado de la comisión no genera otra venta ni un movimiento de efectivo.
4. En la revisión marca individualmente las ventas con factura a las que corresponde el IT. El cálculo redondea el 3 % de cada venta al centavo. No se seleccionan facturas por volumen automáticamente. La aplicación no emite facturas fiscales.
5. Desde la instalación, cada venta nueva a crédito con cliente genera una nota por el importe completo. Se retiene ese importe de la comisión y se recupera con abonos, sin repetir la venta. Las notas ordinarias vencen al día siguiente. Las de empresas configuradas para cobro mensual vencen el último día del mes de la venta. Cada abono se aplica primero a la nota abierta más antigua del cliente, hasta su saldo. Se devuelve la comisión al vendedor original, incluso si otra persona recibe el pago. El dinero físico lo rinde quien lo cobra. Un abono posterior al cierre queda para el próximo cierre del vendedor. Los saldos anteriores a la instalación requieren revisión aparte, especialmente si se mezclan con deudas nuevas.
   El chofer ve **Por cobrar** en Ruta. Administración ve **Notas por cobrar** en Ventas y aprobaciones. El saldo pendiente es actual y no se limita al periodo del informe.
   Cada jornada con entregas descuenta Bs 50 de la comisión al aprobarse. Si hay varias camionetas, selecciona una para el fondo. Se verifica el aporte por unidad y fecha. La reapertura conserva la unidad y el aporte original. No repitas el aporte manual ni elimines el movimiento desde Caja Chica. Si el resultado es negativo, revisa el caso con el propietario antes de aprobar. No se crea deuda automática.
6. En **Préstamos** el compromiso de devolución debe estar dentro de siete días de la entrega. Para uso sin fecha, selecciona **Por consumo**. La solicitud del chofer queda pendiente de autorización del propietario. Registra el cliente y el equipo correspondiente. Las fechas de devolución se controlan al registrar o modificar el plazo.

Para comprobar la instalación local sin subir a GitHub, ejecuta `subir_github.bat --validar`. El BAT verifica los archivos y ejecuta las pruebas locales disponibles. La aplicación de la migración en Supabase es independiente.

D1, D2 y siguientes agrupan por transacción los cambios en la cantidad inicial de la unidad desde la instalación. El saldo corresponde al inventario del momento de la declaración. El informe no reconstruye despachos anteriores a la instalación. Una declaración previa sin detalle se reconstruye con la información disponible y se conserva al revisarla. Para ventas sin cierre, se utiliza la asociación de flota y chofer disponible al consultar. Conviene liquidar antes de reasignar una camioneta.

## Pruebas locales

`node scripts/test-jornada.mjs` comprueba los HTML, el envío, las diferencias y la consolidación sin dependencias adicionales.

Para ejecutar el ensayo aislado en PostgreSQL y DOM con datos ficticios, instala las dependencias de prueba con `npm install --prefix node_modules/qa-agua --ignore-scripts @electric-sql/pglite@0.6.3 jsdom@31.3.0` y ejecuta `node scripts/test-revision.mjs`. No usa credenciales ni datos reales.
