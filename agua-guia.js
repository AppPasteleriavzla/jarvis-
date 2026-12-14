/* ============================================================
 * Jarvis · Aqua Guía
 * Asistente de voz, navegación guiada y onboarding de AquaPanel.
 *
 * - No ejecuta nada sin confirmación de la persona.
 * - Funciona con IA (Groq vía Edge Function `agua-ia`) y también
 *   con una guía local si la IA no está disponible.
 * - Guía con spotlight: navega, resalta el elemento exacto y habla.
 * ============================================================ */
(() => {
  'use strict';

  const VERSION = '1.0.0';
  const FUNCION_IA = 'agua-ia';
  const CLAVE_PERFIL = 'aqGuiaPerfilV1';
  const MAX_LOG = 80;
  const MAX_HISTORIAL_IA = 6;

  // ---------------------------------------------------------------
  // Catálogo de pantallas
  // ---------------------------------------------------------------
  const PANTALLAS = {
    inicio: {
      label: 'Inicio', icono: 'fa-house', perm: 'dashboard.ver',
      desc: 'Es tu tablero del día. Arriba ves la semana y el balance de hoy; abajo, alertas de stock, ventas por hora y deudas.',
      tips: ['Revisa las alertas de stock antes de despachar.', 'Toca una barra de la semana para ver ese día.', 'El botón Calendario abre el detalle por fecha.'],
      mision: 'tour',
    },
    productos: {
      label: 'Productos', icono: 'fa-boxes-stacked', perm: 'productos.ver',
      desc: 'Aquí está el catálogo. Puedes crear productos, cambiar precios, comisiones, stock y el orden en que aparecen.',
      tips: ['El precio mayorista solo se cobra a clientes Mayorista.', 'El stock mínimo dispara las alertas de Inicio.', 'Usa Ajustar rápido para corregir varios stocks.'],
      mision: 'producto',
    },
    clientes: {
      label: 'Clientes', icono: 'fa-users', perm: 'clientes.ver',
      desc: 'Registra clientes nuevos y revisa el directorio. Desde aquí puedes cobrar deudas y registrar abonos.',
      tips: ['Marca Mayorista o Especial para que el chofer cobre el precio correcto.', 'Asigna día y ruta para que aparezcan en Rutas.', 'El botón amarillo de mano registra un abono.'],
      mision: 'cliente',
    },
    pedidos: {
      label: 'Pedidos', icono: 'fa-clipboard-list', perm: 'pedidos.ver',
      desc: 'Es la preventa: registras lo que un cliente quiere y se asigna al chofer del día de entrega.',
      tips: ['Elige la fecha de entrega para que caiga en la ruta correcta.', 'Los pedidos recientes aparecen debajo del formulario.'],
      mision: 'pedido',
    },
    solicitudes: {
      label: 'Solicitudes', icono: 'fa-clipboard-check', perm: 'solicitudes.ver',
      desc: 'Son los pedidos de producto que hacen los choferes desde su app. Aquí los revisas, apruebas o rechazas.',
      tips: ['Aprueba solo lo que realmente vas a despachar.', 'Al despachar, el stock se carga a la camioneta de la solicitud.'],
      mision: 'solicitud',
    },
    rutas: {
      label: 'Rutas', icono: 'fa-route', perm: 'rutas.ver',
      desc: 'Muestra los clientes agrupados por día y ruta, con su ubicación para navegar.',
      tips: ['Filtra por día y ruta para organizar el recorrido.', 'Toca un cliente para abrir su ubicación en el mapa.'],
      mision: 'ruta',
    },
    fabrica: {
      label: 'Fábrica', icono: 'fa-industry', perm: 'inventario.ver',
      desc: 'Control interno de producción, inventario general, ajustes, envases llenos/vacíos y asientos contables.',
      tips: ['Registra producción cuando salga mercadería nueva.', 'Los ajustes manuales sirven para pérdidas o conteos.'],
      mision: 'produccion',
    },
    flota: {
      label: 'Flota', icono: 'fa-truck-fast', perm: 'flota.ver',
      desc: 'Es donde despachas camionetas: eliges chofer, nombras la ruta, cargas productos e inicias el recorrido.',
      tips: ['Cada camioneta debe llevar su stock inicial cargado.', 'Liquidar Semana cierra las rutas y calcula comisiones.'],
      mision: 'ruta',
    },
    mapa: {
      label: 'Mapa', icono: 'fa-satellite-dish', perm: 'flota.gps',
      desc: 'Ubicación GPS en tiempo real de las unidades que están en ruta.',
      tips: ['Toca el marcador de una unidad para ver su detalle.', 'Si una unidad no aparece, revisa que tenga la ruta abierta.'],
      mision: 'ruta',
    },
    entregas: {
      label: 'Entregas', icono: 'fa-clock-rotate-left', perm: 'ventas.ver',
      desc: 'Historial de entregas con fecha, métodos de pago, envases y exportación a PDF/Excel.',
      tips: ['Cambia las fechas para revisar días anteriores.', 'Usa Ajustar solo para excepciones autorizadas.'],
      mision: 'reporte',
    },
    prestamos: {
      label: 'Préstamos', icono: 'fa-hand-holding-droplet', perm: 'prestamos.ver',
      desc: 'Control de botellones y bebederos prestados, aprobaciones, devoluciones y contabilidad.',
      tips: ['Registra el préstamo apenas el equipo sale.', 'La pestaña Por aprobar concentra lo que pidió el chofer.'],
      mision: 'prestamo',
    },
    botellones: {
      label: 'Botellones', icono: 'fa-bottle-water', perm: 'botellones.ver',
      desc: 'Saldo de botellones vacíos, rechazados al recibir en fábrica/producción, devoluciones de rechazados y pendientes por rendir de cada chofer.',
      tips: ['Los vacíos de cada venta se registran solos.', 'Los rechazos se registran al recibir en fábrica, al cerrar ruta o en Botellones.', 'Usa Devolución de botellones rechazados para descontar los que el chofer ya devolvió y ver cuántos quedan pendientes.'],
      mision: null,
    },
    reportes: {
      label: 'Reportes', icono: 'fa-chart-bar', perm: 'dashboard.estadisticas',
      desc: 'Reportes históricos, ventas por camioneta/chofer, top de productos, cobranza y exportación.',
      tips: ['Elige el período y toca Consultar.', 'Puedes imprimir o descargar en PDF y Excel.'],
      mision: 'reporte',
    },
    finanzas: {
      label: 'Finanzas', icono: 'fa-wallet', perm: 'contabilidad.ver',
      desc: 'Efectivo en caja, ganancia neta, comisiones, precios del agua y movimientos de caja.',
      tips: ['Registra los egresos el mismo día para no perder el control.', 'La ganancia neta ya descuenta costos y comisiones.'],
      mision: 'gasto',
    },
    gastos: {
      label: 'Gastos', icono: 'fa-receipt', perm: 'caja.ver',
      desc: 'Gastos que registran los choferes y egresos manuales, filtrados por período y categoría.',
      tips: ['Los gastos en efectivo reducen el efectivo a rendir del chofer.', 'Para un egreso manual usa Finanzas → Movimiento de Caja.'],
      mision: 'gasto',
    },
    cajachica: {
      label: 'Caja Chica', icono: 'fa-coins', perm: 'caja_chica.ver',
      desc: 'Fondo de Bs. 50 por día y por camioneta para mantenimiento, repuestos, aceite, llantas y accesorios.',
      tips: ['Cada camioneta aporta Bs. 50 por día.', 'Registra el egreso con su categoría para llevar el control.'],
      mision: 'cajachica',
    },
  };

  // ---------------------------------------------------------------
  // Misiones guiadas (los id deben coincidir con la Edge Function)
  // ---------------------------------------------------------------
  const MISIONES = [
    {
      id: 'tour', titulo: 'Recorrido general', resumen: '2 minutos para conocer el panel', icono: 'fa-compass', color: '#0284c7',
      pantalla: 'inicio', perm: null, minutos: 2,
      pasos: [
        { pantalla: 'inicio', selector: '#screen-inicio .week-card', titulo: 'Tu semana en un vistazo', texto: 'Aquí ves cuánto vendiste en la semana y el balance de hoy. Las barras se actualizan solas; toca una para ver ese día.', pista: 'Es lo primero que conviene mirar cada mañana.' },
        { pantalla: 'productos', selector: '#screen-productos .section-header', titulo: 'El catálogo manda', texto: 'Todo lo que vendes vive en Productos: precios, mayorista, comisiones y stock. Si aquí está bien, el chofer cobra bien.', pista: 'Los precios mayoristas solo se aplican a clientes Mayorista.' },
        { pantalla: 'clientes', selector: '#screen-clientes .form-title', titulo: 'Tus clientes, ordenados', texto: 'Registra al cliente con su tipo, día y ruta. Así aparece en la ruta del chofer y puedes cobrarle sus deudas.', pista: 'El tipo de cliente define el precio que se le cobra.' },
        { pantalla: 'flota', selector: '#screen-flota .section-header', titulo: 'Despacha la camioneta', texto: 'Elige chofer, nombre de ruta y carga los productos. Al tocar Iniciar Ruta, el chofer ya puede vender desde su app.', pista: 'Revisa el stock antes de iniciar la ruta.' },
        { pantalla: 'reportes', selector: '#screen-reportes .section-header', titulo: 'Los números del negocio', texto: 'En Reportes consultas el histórico y las ventas por camioneta. Puedes exportar a PDF o Excel para compartir.', pista: 'Elige el período y toca Consultar.' },
        { pantalla: null, selector: '#aqgFab', titulo: 'Siempre contigo', texto: 'Toca este botón cuando quieras. Puedo abrir secciones, explicarte un botón o guiarte paso a paso en cualquier operación.', pista: 'También puedes hablar: toca el micrófono y pregunta.' },
      ],
    },
    {
      id: 'producto', titulo: 'Registrar un producto', resumen: 'Catálogo, precios y stock', icono: 'fa-box', color: '#0ea5e9',
      pantalla: 'productos', perm: 'productos.ver', minutos: 3,
      pasos: [
        { selector: '#screen-productos button[onclick="toggleNuevoProducto()"]', titulo: 'Abre el formulario', texto: 'Toca Nuevo Producto para desplegar el formulario. Lo encontrarás arriba del catálogo.', pista: 'Si estás en celular, el formulario se abre debajo del botón.', accion: 'click' },
        { selector: '#prod-nombre', titulo: 'Nombre del producto', texto: 'Escribe un nombre claro, por ejemplo Botellón 20L, y elige su categoría y unidad.', pista: 'El nombre aparecerá en el catálogo y en el despacho.' },
        { selector: '#prod-costo', titulo: 'Costo y precio', texto: 'Coloca cuánto te cuesta y a cuánto lo vendes. Ese precio normal lo paga un cliente Minorista.', pista: 'El costo se usa para calcular la ganancia.' },
        { selector: '#prod-precio-mayorista', titulo: 'Precio mayorista (opcional)', texto: 'Si vendes al por mayor, llena este precio y marca al cliente como Mayorista. Si lo dejas vacío, todos pagan el precio normal.', pista: 'También puedes poner una cantidad mínima para el precio mayorista.' },
        { selector: '#prod-stock', titulo: 'Stock y alerta', texto: 'Agrega el stock inicial y el mínimo. Cuando el stock llegue a ese mínimo, Inicio te avisará.', pista: 'Puedes ajustar el stock después desde Fábrica.' },
        { selector: '#form-producto button[type="submit"]', titulo: 'Guarda el producto', texto: 'Toca Guardar Producto. Ya aparecerá en el catálogo y en los selectores de despacho.', pista: 'Nada se guarda hasta que toques el botón.' },
      ],
    },
    {
      id: 'cliente', titulo: 'Registrar un cliente', resumen: 'Tipo, contacto, día y ruta', icono: 'fa-user-plus', color: '#0d9488',
      pantalla: 'clientes', perm: 'clientes.ver', minutos: 3,
      pasos: [
        { selector: '#screen-clientes .form-title', titulo: 'El formulario de cliente', texto: 'Estás en el formulario de Nuevo Cliente. Vamos a completarlo juntos, campo por campo; solo el nombre es obligatorio.', pista: 'Si ya existe, búscalo en el Directorio para no duplicarlo.' },
        { selector: '#cli-nombre', titulo: 'Nombre o razón social', texto: 'Escribe el nombre exacto de la tienda o persona. Así lo reconoces en el directorio y en la ruta.', pista: 'Ejemplo: Tienda Doña Rosa.' },
        { selector: '#cli-tipo-cliente', titulo: 'Tipo de cliente', texto: 'Elige Minorista, Mayorista o Especial. Esto define qué precio le cobra el chofer.', pista: 'Ante la duda, empieza como Minorista.' },
        { selector: '#cli-telefono', titulo: 'Teléfono y dirección', texto: 'Agrega un teléfono y una dirección útil. La dirección ayuda al chofer a llegar.', pista: 'La ubicación GPS es opcional.' },
        { selector: '#cli-dia', titulo: 'Día de visita y ruta', texto: 'Asigna el día y la ruta para que el cliente aparezca en el recorrido correspondiente.', pista: 'Puedes dejarlo sin día y asignarlo después.' },
        { selector: '#form-cliente button[type="submit"]', titulo: 'Guarda el cliente', texto: 'Toca Guardar Cliente. Aparecerá en el Directorio y en Rutas.', pista: 'Después puedes registrarle un abono si tiene deuda.' },
      ],
    },
    {
      id: 'pedido', titulo: 'Crear un pedido', resumen: 'Preventa para el siguiente reparto', icono: 'fa-clipboard-list', color: '#7c3aed',
      pantalla: 'pedidos', perm: 'pedidos.ver', minutos: 2,
      pasos: [
        { selector: '#form-pedido', titulo: 'Nuevo pedido', texto: 'Este es el formulario de preventa. Se asigna al chofer del día de entrega.', pista: 'Los pedidos recientes aparecen abajo.' },
        { selector: '#ped-cliente', titulo: 'Elige el cliente', texto: 'Selecciona el cliente que hace el pedido. Si no aparece, regístralo primero en Clientes.', pista: 'Puedes escribir para buscar en la lista.' },
        { selector: '#ped-producto', titulo: 'Producto y cantidad', texto: 'Elige el producto y escribe cuántas unidades quiere. Si necesita varios productos, crea un pedido por cada uno.', pista: 'La cantidad siempre es en unidades del producto.' },
        { selector: '#ped-fecha', titulo: 'Fecha de entrega', texto: 'Define para qué día es el pedido. Así sabrás en qué ruta del chofer debe ir.', pista: 'Si no pones fecha, queda para el día actual.' },
        { selector: '#form-pedido button[type="submit"]', titulo: 'Registra el pedido', texto: 'Toca Registrar Pedido. El pedido queda en la lista de Recientes.', pista: 'Puedes verlo después en Pedidos.' },
      ],
    },
    {
      id: 'ruta', titulo: 'Despachar la camioneta', resumen: 'Chofer, carga e inicio de ruta', icono: 'fa-truck-fast', color: '#0891b2',
      pantalla: 'flota', perm: 'flota.ver', minutos: 3,
      pasos: [
        { selector: '#screen-flota .section-header', titulo: 'Despachar unidad', texto: 'Este formulario abre la ruta de una camioneta. Cada apertura queda registrada con su fecha.', pista: 'Antes de abrir, confirma que el chofer está disponible.' },
        { selector: '#flota-chofer-select', titulo: 'Elige al chofer', texto: 'Selecciona quién manejará la camioneta en esta ruta.', pista: 'Si falta un chofer, regístralo más abajo en Registrar Chofer.' },
        { selector: '#flota-ruta', titulo: 'Nombre de la ruta', texto: 'Escribe una zona reconocible, por ejemplo Ruta Norte o Ruta Mercado. Es para identificar el recorrido.', pista: 'Usa siempre nombres similares para comparar reportes.' },
        { selector: '#flota-add-producto', titulo: 'Carga los productos', texto: 'Elige un producto, la cantidad y toca el botón +. Repite hasta cargar todo lo que lleva la camioneta.', pista: 'El stock que cargues aquí es el que el chofer puede vender.' },
        { selector: '#carrito-despacho', titulo: 'Revisa el carrito', texto: 'Comprueba que las cantidades estén bien antes de iniciar. Lo que no cargues, no lo podrá vender.', pista: 'Puedes quitar productos del carrito si te equivocaste.' },
        { selector: '#btn-submit-flota', titulo: 'Inicia la ruta', texto: 'Toca Iniciar Ruta. La camioneta aparece en Unidades en Ruta y el chofer puede vender desde su app.', pista: 'Al terminar, se liquida la ruta desde esta misma pantalla.' },
      ],
    },
    {
      id: 'produccion', titulo: 'Registrar producción', resumen: 'Ingresa mercadería al inventario', icono: 'fa-industry', color: '#475569',
      pantalla: 'fabrica', perm: 'inventario.ver', minutos: 2,
      pasos: [
        { selector: '#form-produccion', titulo: 'Registrar producción', texto: 'Aquí ingresas lo que salió de la planta para sumarlo al inventario.', pista: 'Si fue una pérdida o un conteo, usa Ajuste Manual.' },
        { selector: '#prod-produccion-select', titulo: 'Elige el producto', texto: 'Selecciona qué produjiste. Solo aparecen los productos activos.', pista: 'Si no aparece, créalo primero en Productos.' },
        { selector: '#prod-produccion-cantidad', titulo: 'Cantidad y costo', texto: 'Escribe cuántas unidades ingresan y, si quieres, el costo unitario de esa producción.', pista: 'El costo actualiza el valor del inventario.' },
        { selector: '#btn-submit-prod', titulo: 'Ingresa al inventario', texto: 'Toca Ingresar al Inventario. El stock sube automáticamente y queda el asiento contable.', pista: 'Puedes ver el stock actualizado en Inventario General.' },
      ],
    },
    {
      id: 'gasto', titulo: 'Registrar un gasto', resumen: 'Egreso de caja del día', icono: 'fa-receipt', color: '#dc2626',
      pantalla: 'finanzas', perm: 'contabilidad.ver', minutos: 2,
      pasos: [
        { selector: '#form-caja', titulo: 'Movimiento de caja', texto: 'Para un gasto manual usa Finanzas → Movimiento de Caja. Aquí se descuenta de la caja del día.', pista: 'Los gastos de los choferes se registran desde su app.' },
        { selector: '#caja-tipo', titulo: 'Elige Egreso', texto: 'Selecciona Gasto / Egreso (-). Si era un ingreso, elige Ingreso (+).', pista: 'Un egreso reduce el efectivo disponible.' },
        { selector: '#caja-monto', titulo: 'Monto y descripción', texto: 'Escribe el monto y una descripción clara, por ejemplo Pago de luz de diciembre.', pista: 'La descripción te ayuda a encontrarlo después.' },
        { selector: '#btn-submit-caja', titulo: 'Registra el movimiento', texto: 'Toca Registrar. El movimiento aparece en Últimos Movimientos y afecta la caja.', pista: 'Revisa que el monto y el tipo estén correctos antes de guardar.' },
      ],
    },
    {
      id: 'cobro', titulo: 'Cobrar una deuda', resumen: 'Registra un abono de cliente', icono: 'fa-hand-holding-dollar', color: '#d97706',
      pantalla: 'clientes', perm: 'clientes.ver', minutos: 2,
      pasos: [
        { selector: '#screen-clientes .section-header', titulo: 'Busca al cliente', texto: 'En Clientes, usa el buscador del Directorio por nombre o teléfono. Verás su saldo pendiente.', pista: 'Si no aparece, revisa que el nombre esté bien escrito.' },
        { selector: '#buscar-cliente', titulo: 'Filtra el directorio', texto: 'Escribe parte del nombre para encontrar rápido al cliente que va a pagar.', pista: 'No necesitas escribir el nombre completo.' },
        { selector: '#directorio-clientes', titulo: 'Abre el abono', texto: 'En la tarjeta del cliente con deuda, toca el botón amarillo de la mano con dinero. Se abre Registrar Abono.', pista: 'Si no ves el botón, el cliente no tiene saldo pendiente.' },
        { selector: '#abono-monto', titulo: 'Monto y método', texto: 'Escribe cuánto está pagando y elige Efectivo, QR o Transferencia. Luego confirma.', pista: 'El abono baja el saldo del cliente automáticamente.' },
      ],
    },
    {
      id: 'prestamo', titulo: 'Prestar un equipo', resumen: 'Botellones o bebederos a clientes', icono: 'fa-hand-holding-droplet', color: '#0f766e',
      pantalla: 'prestamos', perm: 'prestamos.ver', minutos: 3,
      pasos: [
        { selector: '.prestamos-hero', titulo: 'Control de préstamos', texto: 'Aquí se registra cada botellón o bebedero que sale en calidad de préstamo.', pista: 'El préstamo no genera venta ni comisión.' },
        { selector: 'button[onclick="abrirModalNuevoPrestamo()"]', titulo: 'Nuevo préstamo', texto: 'Toca Nuevo préstamo para abrir el formulario completo.', pista: 'También puedes crear un bebedero nuevo.', accion: 'click' },
        { selector: '#prestamo-cliente', titulo: 'Cliente y responsable', texto: 'Elige el cliente o escribe el responsable. Agrega su teléfono y una fecha de compromiso de devolución.', pista: 'La fecha te sirve para reclamar a tiempo.' },
        { selector: '#prestamo-items-draft', titulo: 'Agrega los equipos', texto: 'Selecciona los botellones o bebederos y toca Agregar. Revisa el total antes de guardar.', pista: 'Solo aparecen los equipos disponibles.' },
        { selector: '#btn-guardar-prestamo', titulo: 'Registra el préstamo', texto: 'Toca Registrar préstamo. Queda aprobado y bajo control.', pista: 'Para devolverlo, usa Registrar devolución en la tarjeta del préstamo.' },
      ],
    },
    {
      id: 'reporte', titulo: 'Ver reportes', resumen: 'Histórico, camionetas y exportación', icono: 'fa-chart-line', color: '#1d4ed8',
      pantalla: 'reportes', perm: 'dashboard.estadisticas', minutos: 2,
      pasos: [
        { selector: '#aqHistorical .aq-history-controls', titulo: 'Reportes históricos', texto: 'Elige el período y la fecha, y toca Consultar. Verás ventas, cobros y comisiones por día.', pista: 'El reporte diario de abajo es de la operación actual.' },
        { selector: '#aqPeriod', titulo: 'Elige el período', texto: 'Puedes ver un día, una semana, un mes o un año completo.', pista: 'La semana empieza el lunes.' },
        { selector: '#aqDate', titulo: 'Fecha de referencia', texto: 'Selecciona la fecha que quieres analizar. Luego toca Consultar.', pista: 'Cambiar la fecha no recarga solo: confirma con Consultar.' },
        { selector: '#aqLoadHistory', titulo: 'Consulta los datos', texto: 'Toca Consultar y espera el resumen. Después podrás imprimir o exportar.', pista: 'La tabla muestra el detalle día por día.' },
        { selector: '#aqHistoryPDF', titulo: 'Exporta o imprime', texto: 'Usa PDF, Excel o Imprimir para compartir el reporte con tu equipo o contador.', pista: 'Los botones se activan después de consultar.' },
      ],
    },
    {
      id: 'cajachica', titulo: 'Usar caja chica', resumen: 'Aportes y egresos por camioneta', icono: 'fa-coins', color: '#b45309',
      pantalla: 'cajachica', perm: 'caja_chica.ver', minutos: 2,
      pasos: [
        { selector: '#screen-cajachica .info-block', titulo: 'Movimiento de caja chica', texto: 'Cada camioneta aporta Bs. 50 por día. Aquí registras aportes y también lo que se gasta del fondo.', pista: 'El fondo cubre mantenimiento, aceite, repuestos y llantas.' },
        { selector: '#cc-flota', titulo: 'Elige la camioneta', texto: 'Selecciona a qué camioneta corresponde el movimiento.', pista: 'Cada camioneta tiene su propio saldo.' },
        { selector: '#cc-tipo', titulo: 'Aporte o egreso', texto: 'Elige Aporte para sumar al fondo o Egreso para descontar lo que se usó.', pista: 'El monto sugerido de aporte es Bs. 50.' },
        { selector: '#cc-monto', titulo: 'Monto y categoría', texto: 'Escribe el monto, elige la categoría y agrega una descripción breve.', pista: 'La categoría ayuda a ver en qué se gasta el fondo.' },
        { selector: '#form-caja-chica-admin button[type="submit"]', titulo: 'Guarda el movimiento', texto: 'Toca Guardar movimiento. El saldo de la camioneta se actualiza al instante.', pista: 'También tienes el atajo Aporte Bs. 50.' },
      ],
    },
    {
      id: 'solicitud', titulo: 'Aprobar solicitudes', resumen: 'Pedidos de producto de los choferes', icono: 'fa-clipboard-check', color: '#0369a1',
      pantalla: 'solicitudes', perm: 'solicitudes.ver', minutos: 2,
      pasos: [
        { selector: '#screen-solicitudes .info-block', titulo: 'Solicitudes pendientes', texto: 'Los choferes piden productos desde su app. Aquí ves el detalle y decides si se aprueba.', pista: 'Las despachadas hoy aparecen en el contador de arriba.' },
        { selector: '#solicitudes-tabs', titulo: 'Pendientes o todas', texto: 'Usa Pendientes para lo que falta revisar y Todas para el historial.', pista: 'El contador de Pendientes se actualiza solo.' },
        { selector: '#lista-solicitudes-admin', titulo: 'Revisa y aprueba', texto: 'Abre la solicitud, revisa cantidades y aprueba o rechaza. Al despachar, el stock se carga a la camioneta.', pista: 'Si no tienes stock suficiente, no la apruebes todavía.' },
      ],
    },
    {
      id: 'liquidar', titulo: 'Liquidar rutas', resumen: 'Cierra rutas y calcula comisiones', icono: 'fa-scale-balanced', color: '#92400e',
      pantalla: 'flota', perm: 'flota.ver', minutos: 2,
      pasos: [
        { selector: '#fleet-list', titulo: 'Rutas abiertas', texto: 'En Flota ves las unidades en ruta, su stock y cuánto llevan vendido.', pista: 'Las rutas de días anteriores aparecen como rezagadas.' },
        { selector: 'button[onclick="abrirLiquidacionSemanaModal()"]', titulo: 'Abre la liquidación', texto: 'Toca Liquidar Semana / Rezagadas para ver las rutas abiertas y los cortes por chofer.', pista: 'Aquí calculas efectivo a rendir, comisión y ventas.', accion: 'click' },
        { selector: '#liquidacionSemanaModal', titulo: 'Elige la pestaña', texto: 'Rutas abiertas muestra lo pendiente; Liquidación por chofer calcula la semana; Historial guarda los cortes.', pista: 'Revisa el efectivo a rendir antes de confirmar.' },
        { selector: '#liq-rezagadas-lista', titulo: 'Confirma el corte', texto: 'Cierra la ruta o registra el corte cuando el chofer haya rendido cuentas. Queda guardado en el historial.', pista: 'No cierres una ruta con ventas pendientes de registrar.' },
      ],
    },
    {
      id: 'usuarios', titulo: 'Administrar usuarios', resumen: 'Cuentas y permisos del panel', icono: 'fa-user-shield', color: '#4f46e5',
      pantalla: 'inicio', perm: null, soloPropietario: true, minutos: 2,
      pasos: [
        { selector: '#aqManage', titulo: 'Abre Administradores', texto: 'Solo el propietario puede crear cuentas y asignar permisos. El botón está en la barra superior del panel.', pista: 'Si no ves el botón, tu cuenta no es propietaria.' },
        { selector: '#aqTools', titulo: 'Gestiona las cuentas', texto: 'En Administradores puedes crear una cuenta nueva, elegir su perfil y marcar los módulos que puede usar. Para despacho, considera un perfil Despachador.', pista: 'Usa nombres de usuario cortos y sin espacios.' },
      ],
    },
  ];

  // Alias para reconocer pantallas por voz o texto
  const ALIAS_PANTALLA = {
    inicio: ['inicio', 'panel', 'tablero', 'dashboard', 'balance de hoy'],
    productos: ['productos', 'producto', 'catalogo', 'catálogo'],
    clientes: ['clientes', 'cliente', 'directorio'],
    pedidos: ['pedidos', 'pedido', 'preventa'],
    solicitudes: ['solicitudes', 'solicitud'],
    rutas: ['rutas', 'ruta', 'recorrido'],
    fabrica: ['fabrica', 'fábrica', 'produccion', 'producción'],
    flota: ['flota', 'camiones', 'camionetas', 'despacho'],
    mapa: ['mapa', 'gps', 'ubicacion', 'ubicación'],
    entregas: ['entregas', 'entrega', 'historial'],
    prestamos: ['prestamos', 'préstamos', 'prestamo', 'préstamo'],
    botellones: ['botellones', 'botellon', 'botellón', 'vacios', 'vacíos', 'envases', 'rechazados', 'rechazado'],
    reportes: ['reportes', 'reporte', 'estadisticas', 'estadísticas'],
    finanzas: ['finanzas', 'caja', 'ganancia', 'efectivo'],
    gastos: ['gastos', 'gasto', 'egresos'],
    cajachica: ['caja chica', 'cajachica', 'fondo'],
  };

  const CLAVES_MISION = {
    tour: /(tour|tutorial|recorrido|guia(me)?|guíame|ensename|enséñame|no se (usar|nada)|no sé (usar|nada)|como empiezo|cómo empiezo|familiariz|conocer (el|la) (panel|app)|primera vez)/,
    producto: /(registrar|crear|agregar|cargar|nuevo|nueva|como|debo|cambiar).{0,18}(producto|articulo|artículo)|producto nuevo/,
    cliente: /(registrar|crear|agregar|dar de alta|nuevo|nueva|como|debo).{0,18}(cliente)|cliente nuevo/,
    pedido: /(registrar|crear|agregar|nuevo|nueva|como|debo).{0,18}(pedido|preventa)|pedido nuevo/,
    ruta: /(despachar|abrir|iniciar|cerrar|como|debo).{0,18}(ruta|camioneta|camion|flota)|sacar (la )?camioneta|iniciar ruta/,
    produccion: /(registrar|crear|agregar|ingresar|como|debo).{0,18}(produccion|producción|lote)|sacar (de|del) (fabrica|fábrica)/,
    gasto: /(registrar|crear|agregar|pagar|como|debo).{0,18}(gasto|egreso|luz|sueldo|servicio)|movimiento de caja/,
    cobro: /(cobrar|abono|abonar|deuda|pago de cliente|registrar pago|como cobro)/,
    prestamo: /(prestamo|préstamo|prestar|bebedero|botellon(es)? prestado)/,
    reporte: /(reporte|estadistica|estadística|exportar|pdf|excel|ventas por camioneta|reportes)/,
    cajachica: /(caja chica|fondo de camioneta|aporte diario)/,
    solicitud: /(solicitud|aprobar pedido|pedido del chofer)/,
    liquidar: /(liquidar|liquidacion|liquidación|corte|cerrar ruta|rendir)/,
    usuarios: /(usuario|administrador|permiso|cuenta nueva|crear cuenta)/,
  };

  const INTENTOS_NAV = /^(abre|abrir|ir a|ir al|ir a la|ve a|ve al|ve a la|vamos a|vamos al|llévame|llevame|muestra|mostrar|pantalla|navega|donde esta|dónde está|donde queda|dónde queda|como llego|cómo llego|como voy|cómo voy)\b/;

  // ---------------------------------------------------------------
  // Estado
  // ---------------------------------------------------------------
  const S = {
    listo: false,
    abierto: false,
    iniciado: false,
    perfil: null,
    mision: null,
    misionUI: { target: null, final: false, timer: null },
    historial: [],
    ultimaRespuesta: '',
    ultimoUsuario: '',
    esperando: false,
    ultimaPantalla: null,
    escuchando: false,
    ia: { estado: 'desconocido', modelo: '', keySource: '', ultimaPrueba: 0, error: '' },
    voz: { sintesis: null, voz: null, rec: null, hablando: false, manosLibres: false, silenciado: false, gen: 0, timerReinicio: null, idioma: 'es-BO', pausaManual: false },
    controles: { timerPantalla: null },
  };

  // ---------------------------------------------------------------
  // Utilidades
  // ---------------------------------------------------------------
  const $ = (sel, raiz = document) => raiz.querySelector(sel);
  const $$ = (sel, raiz = document) => Array.from(raiz.querySelectorAll(sel));
  const el = id => document.getElementById(id);
  const existe = id => !!el(id);

  function normalizar(texto) {
    return String(texto || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[¿?¡!.,;:()"'“”]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function limpiarVoz(texto) {
    return String(texto || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[*_#`>]/g, ' ')
      .replace(/\[(.*?)\]\(.*?\)/g, '$1')
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function fechaBolivia(fecha = new Date()) {
    const partes = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/La_Paz', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(fecha);
    const mapa = Object.fromEntries(partes.filter(p => p.type !== 'literal').map(p => [p.type, p.value]));
    return `${mapa.year}-${mapa.month}-${mapa.day}`;
  }

  function dinero(valor) {
    if (typeof fmtBs === 'function') {
      try { return fmtBs(valor); } catch (_) { /* fallback */ }
    }
    return `Bs. ${Number(valor || 0).toFixed(2)}`;
  }

  function obtenerPerfilActual() {
    try { return typeof aqProfile !== 'undefined' ? aqProfile : null; } catch (_) { return null; }
  }

  function puede(permiso) {
    if (!permiso) return true;
    try { return typeof aqCan === 'function' ? !!aqCan(permiso) : true; } catch (_) { return false; }
  }

  function nombrePersona() {
    const perfil = obtenerPerfilActual();
    const nombre = String(perfil?.nombre || '').trim();
    if (!nombre) return '';
    return nombre.split(/\s+/)[0];
  }

  function clavePerfil() {
    const perfil = obtenerPerfilActual();
    const base = perfil?.usuario || perfil?.id || perfil?.nombre || perfil?.rol || 'invitado';
    return `${CLAVE_PERFIL}:${normalizar(base) || 'invitado'}`;
  }

  function perfilInicial() {
    return {
      version: 1,
      visitas: 0,
      pantallas: {},
      misiones: {},
      bienvenida: false,
      calloutVisto: false,
      enCurso: null,
      silenciado: false,
      manosLibres: false,
      ultimaVisita: null,
    };
  }

  function cargarPerfil() {
    const base = perfilInicial();
    try {
      const guardado = JSON.parse(localStorage.getItem(clavePerfil()) || 'null');
      if (guardado && typeof guardado === 'object') {
        return {
          ...base,
          ...guardado,
          pantallas: { ...(guardado.pantallas || {}) },
          misiones: { ...(guardado.misiones || {}) },
        };
      }
    } catch (_) { /* localStorage puede fallar */ }
    return base;
  }

  function guardarPerfil() {
    if (!S.perfil) return;
    try { localStorage.setItem(clavePerfil(), JSON.stringify(S.perfil)); } catch (_) { /* silencio */ }
  }

  function familiaridad() {
    const pantallas = Object.keys(S.perfil?.pantallas || {}).filter(id => PANTALLAS[id]);
    const misiones = Object.keys(S.perfil?.misiones || {}).filter(id => MISIONES.some(m => m.id === id));
    const puntosPantallas = Math.min(50, (pantallas.length / 8) * 50);
    const puntosMisiones = Math.min(50, (misiones.length / 4) * 50);
    return Math.round(Math.min(100, puntosPantallas + puntosMisiones));
  }

  function misionPorId(id) {
    return MISIONES.find(m => m.id === id) || null;
  }

  function puedeMision(mision) {
    if (!mision) return false;
    if (mision.soloPropietario && obtenerPerfilActual()?.rol !== 'propietario') return false;
    return puede(mision.perm);
  }

  function pantallaActual() {
    const activa = $('.screen.active');
    if (!activa) return 'inicio';
    return activa.id.replace('screen-', '') || 'inicio';
  }

  function scrollSeguro() {
    try { window.scrollTo({ top: window.scrollY, behavior: 'auto' }); } catch (_) { /* silencio */ }
  }

  function esperar(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  function elementoVisible(nodo) {
    if (!nodo || !(nodo instanceof Element)) return false;
    if (!nodo.isConnected) return false;
    const estilo = window.getComputedStyle(nodo);
    if (estilo.display === 'none' || estilo.visibility === 'hidden' || Number(estilo.opacity) === 0) return false;
    const rect = nodo.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  async function esperarElemento(selectores, timeout = 4000) {
    const lista = Array.isArray(selectores) ? selectores : [selectores];
    const inicio = Date.now();
    while (Date.now() - inicio < timeout) {
      for (const selector of lista) {
        if (!selector) continue;
        let encontrado = null;
        try { encontrado = document.querySelector(selector); } catch (_) { encontrado = null; }
        if (encontrado && elementoVisible(encontrado)) return encontrado;
      }
      await esperar(100);
    }
    return null;
  }

  function escaparSelector(valor) {
    return String(valor).replace(/["\\]/g, '\\$&');
  }

  // ---------------------------------------------------------------
  // Construcción de la interfaz
  // ---------------------------------------------------------------
  function crearUI() {
    if (existe('aqgPanel')) return;

    const fab = document.createElement('button');
    fab.id = 'aqgFab';
    fab.type = 'button';
    fab.hidden = true;
    fab.setAttribute('aria-label', 'Abrir a Jarvis, el asistente y guía de AquaPanel');
    fab.innerHTML = '<span class="aqg-fab-dot"></span><i class="fa-solid fa-headset aqg-orb-icon" aria-hidden="true"></i><span class="aqg-fab-label">Jarvis · Aqua Guía</span>';
    document.body.appendChild(fab);

    const panel = document.createElement('section');
    panel.id = 'aqgPanel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Jarvis, asistente y guía de AquaPanel');
    panel.setAttribute('aria-hidden', 'true');
    panel.innerHTML = `
      <div class="aqg-head">
        <div class="aqg-head-top">
          <div class="aqg-avatar" aria-hidden="true"><i class="fa-solid fa-water"></i></div>
          <div class="aqg-head-titles">
            <strong>Jarvis <span class="aqg-beta">Guía</span>
              <span class="aqg-wave" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span></span>
            </strong>
            <small id="aqgHeadSub">Tu guía en AquaPanel</small>
          </div>
          <div class="aqg-head-actions">
            <button type="button" class="aqg-icon-btn" id="aqgMute" title="Activar o silenciar la voz" aria-label="Activar o silenciar la voz"><i class="fa-solid fa-volume-high"></i></button>
            <button type="button" class="aqg-icon-btn" id="aqgSettings" title="Ajustes de Jarvis" aria-label="Abrir ajustes"><i class="fa-solid fa-sliders"></i></button>
            <button type="button" class="aqg-icon-btn" id="aqgClose" title="Cerrar" aria-label="Cerrar Jarvis"><i class="fa-solid fa-xmark"></i></button>
          </div>
        </div>
        <div class="aqg-head-bottom">
          <div class="aqg-estado" id="aqgEstado"><span class="aqg-estado-dot"></span><span id="aqgEstadoTxt">Conectando…</span></div>
          <div class="aqg-nivel" id="aqgNivel" title="Tu familiaridad con el panel">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle class="aqg-fondo" cx="12" cy="12" r="9"></circle><circle id="aqgNivelCircle" class="aqg-trazo" cx="12" cy="12" r="9" stroke-dasharray="56.55" stroke-dashoffset="56.55"></circle></svg>
            <span id="aqgNivelTxt">0%</span>
          </div>
        </div>
      </div>
      <div class="aqg-body">
        <div id="aqgLog" class="aqg-log" role="log" aria-live="polite" aria-relevant="additions"></div>
        <div class="aqg-quick">
          <div class="aqg-quick-title"><span>Misiones rápidas</span><button type="button" id="aqgVerMisiones">Ver todas</button></div>
          <div id="aqgQuickRow" class="aqg-quick-row"></div>
        </div>
        <div class="aqg-composer">
          <div class="aqg-status">
            <span id="aqgStatusTxt">Toca el micrófono o escribe.</span>
            <button type="button" class="aqg-ia-tag" id="aqgIaTag" title="Estado de la IA"><i class="fa-solid fa-circle" aria-hidden="true"></i> IA</button>
          </div>
          <div class="aqg-inputrow">
            <button type="button" class="aqg-mic" id="aqgMic" aria-label="Hablar con Jarvis" title="Hablar con Jarvis"><i class="fa-solid fa-microphone"></i></button>
            <input id="aqgInput" class="aqg-input" type="text" placeholder="Pregunta o pide que te guíe…" autocomplete="off" enterkeyhint="send" aria-label="Escribe tu pregunta">
            <button type="button" class="aqg-send" id="aqgSend" aria-label="Enviar mensaje" title="Enviar"><i class="fa-solid fa-paper-plane"></i></button>
          </div>
          <div class="aqg-composer-hint">Jarvis resalta el botón exacto. Nada se guarda sin que tú lo confirmes.</div>
        </div>
        <section id="aqgAjustes" aria-label="Ajustes de Jarvis">
          <div class="aqg-ajustes-head"><strong>Ajustes de Jarvis</strong><button type="button" id="aqgAjustesCerrar" aria-label="Cerrar ajustes"><i class="fa-solid fa-xmark"></i></button></div>
          <div class="aqg-fila"><div><strong>Voz</strong><small>Jarvis te habla mientras te guía.</small></div><button type="button" class="aqg-switch" id="aqgToggleVoz" aria-label="Activar o desactivar voz"></button></div>
          <div class="aqg-fila"><div><strong>Manos libres</strong><small>Después de cada respuesta vuelve a escuchar. Di «Jarvis» para activarlo.</small></div><button type="button" class="aqg-switch" id="aqgToggleManos" aria-label="Activar o desactivar manos libres"></button></div>
          <div class="aqg-fila"><div><strong>Inteligencia artificial</strong><small id="aqgIAInfo">Groq · función agua-ia</small></div><button type="button" class="aqg-mini-btn" id="aqgProbarIA">Probar</button></div>
          <div class="aqg-ajustes-acciones">
            <button type="button" id="aqgRepetirTour"><i class="fa-solid fa-compass"></i> Repetir recorrido</button>
            <button type="button" id="aqgTourClasico"><i class="fa-solid fa-graduation-cap"></i> Tour clásico</button>
            <button type="button" id="aqgResetProgreso" class="aqg-peligro"><i class="fa-solid fa-rotate-left"></i> Borrar progreso</button>
            <button type="button" id="aqgCerrarSesionGuia"><i class="fa-solid fa-xmark"></i> Cerrar Jarvis</button>
          </div>
          <div class="aqg-nota">La IA usa Groq a través de la función <code>agua-ia</code> de Supabase. La clave vive en el secreto <code>agua-ia</code> y nunca llega al navegador. Si la IA no responde, Jarvis sigue funcionando con la guía local.</div>
        </section>
      </div>
    `;
    document.body.appendChild(panel);

    const callout = document.createElement('div');
    callout.id = 'aqgCallout';
    callout.setAttribute('role', 'status');
    callout.innerHTML = `
      <div class="aqg-callout-head"><span class="aqg-callout-orb"><i class="fa-solid fa-water" aria-hidden="true"></i></span><strong id="aqgCalloutTitle">Jarvis · Aqua Guía</strong></div>
      <p id="aqgCalloutText">¿Quieres que te muestre cómo usar el panel? Te guío en 2 minutos.</p>
      <div class="aqg-callout-actions"><button type="button" class="aqg-callout-si" id="aqgCalloutSi">Sí, guíame</button><button type="button" class="aqg-callout-no" id="aqgCalloutNo">Ahora no</button></div>
    `;
    document.body.appendChild(callout);

    const spot = document.createElement('div');
    spot.id = 'aqgSpot';
    spot.setAttribute('role', 'dialog');
    spot.setAttribute('aria-label', 'Guía paso a paso');
    spot.innerHTML = `
      <div class="aqg-spot-bg" data-pos="top"></div>
      <div class="aqg-spot-bg" data-pos="bottom"></div>
      <div class="aqg-spot-bg" data-pos="left"></div>
      <div class="aqg-spot-bg" data-pos="right"></div>
      <div id="aqgSpotRing" class="aqg-spot-ring" hidden></div>
      <div id="aqgSpotBadge" class="aqg-spot-badge" hidden>1</div>
      <div id="aqgSpotPill" class="aqg-spot-pill"><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i><span id="aqgSpotPillTxt">Paso 1</span><button type="button" id="aqgSpotPillSalir" aria-label="Salir de la guía"><i class="fa-solid fa-xmark"></i></button></div>
      <div id="aqgSpotCard" class="aqg-spot-card"></div>
    `;
    document.body.appendChild(spot);

    const toast = document.createElement('div');
    toast.id = 'aqgToast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    document.body.appendChild(toast);
  }

  // ---------------------------------------------------------------
  // Voz
  // ---------------------------------------------------------------
  function cargarVoces() {
    if (!('speechSynthesis' in window)) return;
    const voces = window.speechSynthesis.getVoices() || [];
    if (!voces.length) return;
    let mejor = null;
    let puntaje = -1;
    for (const voz of voces) {
      let p = 0;
      const idioma = String(voz.lang || '').toLowerCase();
      const nombre = String(voz.name || '');
      if (idioma.startsWith('es-bo')) p += 8;
      else if (idioma.startsWith('es-419')) p += 6;
      else if (/es-(mx|us|ar|cl|co|pe)/.test(idioma)) p += 4;
      else if (idioma.startsWith('es')) p += 2;
      else continue;
      if (/sabina|helena|paulina|monica|mónica|laura/i.test(nombre)) p += 4;
      if (/google/i.test(nombre)) p += 3;
      if (/natural|neural/i.test(nombre)) p += 4;
      if (voz.localService) p += 1;
      if (p > puntaje) { puntaje = p; mejor = voz; }
    }
    S.voz.voz = mejor || voces.find(v => String(v.lang || '').startsWith('es')) || null;
  }

  function detenerHabla() {
    S.voz.gen++;
    S.voz.hablando = false;
    try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch (_) { /* silencio */ }
    actualizarUIvoz();
  }

  function hablar(texto, opciones = {}) {
    const limpio = limpiarVoz(texto);
    if (!limpio) { if (opciones.onEnd) opciones.onEnd(); return; }
    if (!('speechSynthesis' in window) || S.voz.silenciado) {
      if (opciones.onEnd) opciones.onEnd();
      reanudarEscuchaSiAplica();
      return;
    }
    const sintesis = window.speechSynthesis;
    if (S.escuchando) detenerEscucha(true);
    detenerHabla();
    const generacion = ++S.voz.gen;
    const trozos = [];
    const limite = opciones.breve ? 260 : 620;
    let acumulado = '';
    for (const frase of limpio.match(/[^.!?]+[.!?]*/g) || [limpio]) {
      if ((acumulado + ' ' + frase).trim().length > 190) {
        if (acumulado.trim()) trozos.push(acumulado.trim());
        acumulado = frase;
      } else {
        acumulado = `${acumulado} ${frase}`;
      }
      if (acumulado.length > limite) { trozos.push(acumulado.trim().slice(0, limite)); acumulado = ''; }
    }
    if (acumulado.trim()) trozos.push(acumulado.trim().slice(0, limite));
    if (!trozos.length) trozos.push(limpio.slice(0, limite));

    S.voz.hablando = true;
    actualizarUIvoz();
    let ultimo = null;
    trozos.forEach((trozo, indice) => {
      const utterance = new SpeechSynthesisUtterance(trozo);
      utterance.lang = S.voz.voz?.lang || 'es-BO';
      if (S.voz.voz) utterance.voice = S.voz.voz;
      utterance.rate = opciones.rate || 1.02;
      utterance.pitch = 1.03;
      utterance.volume = 1;
      if (indice === trozos.length - 1) {
        ultimo = utterance;
        utterance.onend = () => {
          if (generacion !== S.voz.gen) return;
          S.voz.hablando = false;
          actualizarUIvoz();
          if (opciones.onEnd) opciones.onEnd();
          reanudarEscuchaSiAplica();
        };
        utterance.onerror = () => {
          if (generacion !== S.voz.gen) return;
          S.voz.hablando = false;
          actualizarUIvoz();
          if (opciones.onEnd) opciones.onEnd();
          reanudarEscuchaSiAplica();
        };
      }
      sintesis.speak(utterance);
    });
    if (!ultimo) {
      S.voz.hablando = false;
      actualizarUIvoz();
    }
  }

  function actualizarUIvoz() {
    const panel = el('aqgPanel');
    if (panel) {
      panel.classList.toggle('aqg-listen', S.escuchando);
      panel.classList.toggle('aqg-speaking', S.voz.hablando);
    }
    const mic = el('aqgMic');
    if (mic) {
      mic.classList.toggle('aqg-escuchando', S.escuchando);
      mic.innerHTML = S.escuchando
        ? '<i class="fa-solid fa-stop"></i>'
        : '<i class="fa-solid fa-microphone"></i>';
    }
    const mute = el('aqgMute');
    if (mute) {
      mute.innerHTML = S.voz.silenciado
        ? '<i class="fa-solid fa-volume-xmark"></i>'
        : '<i class="fa-solid fa-volume-high"></i>';
      mute.classList.toggle('aqg-on', !S.voz.silenciado);
    }
  }

  function blip(subida = true) {
    if (S.voz.silenciado) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!blip.ctx) blip.ctx = new Ctx();
      const ctx = blip.ctx;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(subida ? 740 : 560, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(subida ? 980 : 420, ctx.currentTime + 0.09);
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.05, ctx.currentTime + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.12);
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.14);
    } catch (_) { /* audio no disponible */ }
  }

  function reconocimientoDisponible() {
    return !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  function crearReconocimiento() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return null;
    const rec = new SR();
    rec.lang = S.voz.idioma || 'es-BO';
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.continuous = false;
    return rec;
  }

  function detenerEscucha(silencioso = true) {
    S.escuchando = false;
    clearTimeout(S.voz.timerReinicio);
    try { if (S.voz.rec) S.voz.rec.stop(); } catch (_) { /* ya estaba detenido */ }
    actualizarUIvoz();
    if (!silencioso) estado('Listo.', 'ok');
  }

  function reanudarEscuchaSiAplica() {
    if (!S.voz.manosLibres || S.voz.silenciado || S.esperando || S.voz.pausaManual) return;
    if (!S.abierto && !S.mision) return;
    clearTimeout(S.voz.timerReinicio);
    S.voz.timerReinicio = setTimeout(() => {
      if (!S.escuchando && !S.voz.hablando && (S.abierto || S.mision) && !S.voz.pausaManual) iniciarEscucha(true);
    }, 500);
  }

  function iniciarEscucha(automatico = false) {
    if (!reconocimientoDisponible()) {
      estado('Este navegador no permite micrófono. Escribe tu pregunta abajo.', 'local');
      return;
    }
    if (S.escuchando) { detenerEscucha(); return; }
    detenerHabla();
    if (!S.voz.rec) S.voz.rec = crearReconocimiento();
    if (!S.voz.rec) return;
    const rec = S.voz.rec;
    rec.continuous = !!S.voz.manosLibres;
    rec.interimResults = true;
    rec.lang = S.voz.idioma || 'es-BO';

    let transcripcionFinal = '';
    rec.onstart = () => {
      S.escuchando = true;
      actualizarUIvoz();
      blip(true);
      estado(S.voz.manosLibres ? 'Manos libres: te escucho…' : 'Escuchando… habla ahora.', 'ok');
    };
    rec.onresult = (evento) => {
      let interino = '';
      for (let i = evento.resultIndex; i < evento.results.length; i += 1) {
        const resultado = evento.results[i];
        const texto = resultado[0]?.transcript || '';
        if (resultado.isFinal) transcripcionFinal += ` ${texto}`;
        else interino += texto;
      }
      if (interino) estado(`Te escucho: «${interino.trim().slice(0, 70)}»`, 'ok');
      if (transcripcionFinal.trim()) {
        const dicho = transcripcionFinal.trim();
        detenerEscucha();
        procesar(dicho);
      }
    };
    rec.onerror = (evento) => {
      S.escuchando = false;
      actualizarUIvoz();
      const error = evento?.error || '';
      if (error === 'not-allowed' || error === 'service-not-allowed') {
        estado('Permite el micrófono en el navegador para hablar conmigo.', 'error');
        const mic = el('aqgMic');
        if (mic) { mic.disabled = true; mic.title = 'Micrófono bloqueado por el navegador'; }
      } else if (error === 'no-speech') {
        estado('No escuché nada. Intenta otra vez o escribe.', 'local');
      } else if (error === 'language-not-supported' || error === 'language-unavailable') {
        if (S.voz.idioma !== 'es-ES') {
          S.voz.idioma = 'es-ES';
          estado('Tu navegador no tiene español de Bolivia; probando español general…', 'local');
          setTimeout(() => iniciarEscucha(automatico), 180);
        } else {
          estado('Tu navegador no soporta dictado en español. Puedes escribir tu pregunta.', 'error');
        }
      } else if (error !== 'aborted') {
        estado(`No pude escuchar (${error}). Intenta otra vez o escribe.`, 'error');
      }
    };
    rec.onend = () => {
      S.escuchando = false;
      actualizarUIvoz();
      if (!S.esperando) {
        if (S.voz.manosLibres) reanudarEscuchaSiAplica();
        else if (!automatico) estado('Listo. Toca el micrófono cuando quieras hablar.', 'ok');
      }
    };
    try {
      rec.start();
    } catch (_) {
      S.escuchando = false;
      actualizarUIvoz();
    }
  }

  function alternarManosLibres() {
    S.voz.manosLibres = !S.voz.manosLibres;
    if (S.perfil) { S.perfil.manosLibres = S.voz.manosLibres; guardarPerfil(); }
    const boton = el('aqgToggleManos');
    if (boton) boton.classList.toggle('aqg-on', S.voz.manosLibres);
    if (S.voz.manosLibres) {
      if (!reconocimientoDisponible()) {
        S.voz.manosLibres = false;
        toast('Este navegador no permite manos libres. Puedes escribir.');
        if (boton) boton.classList.remove('aqg-on');
        return;
      }
      S.voz.pausaManual = false;
      iniciarEscucha(true);
      estado('Manos libres activado. Puedes decir «Jarvis» y tu pregunta.', 'ok');
    } else {
      detenerEscucha(true);
      estado('Manos libres desactivado.', 'local');
    }
  }

  // ---------------------------------------------------------------
  // Estado visual, chat y utilidades de interfaz
  // ---------------------------------------------------------------
  let toastTimer = null;

  function estado(texto, tipo = 'ok') {
    const nodo = el('aqgStatusTxt');
    if (!nodo) return;
    nodo.textContent = texto;
    nodo.style.color = tipo === 'error' ? '#b91c1c' : tipo === 'local' ? '#b45309' : '#64748b';
  }

  function toast(texto, ms = 3400) {
    const nodo = el('aqgToast');
    if (!nodo) return;
    nodo.textContent = texto;
    nodo.classList.add('aqg-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => nodo.classList.remove('aqg-on'), ms);
  }

  function pintarIA() {
    const mapa = {
      desconocido: ['Conectando…', 'Conectando con la IA…'],
      probando: ['Probando IA…', 'Probando la conexión con Groq…'],
      ok: ['IA Groq en línea', 'La IA está conectada y respondiendo.'],
      sinClave: ['Guía local · IA sin clave', 'La función responde, pero falta el secreto agua-ia en Supabase.'],
      local: ['Guía local', 'La IA no está disponible; Jarvis usa la guía local.'],
    };
    const [texto, titulo] = mapa[S.ia.estado] || mapa.desconocido;
    const caja = el('aqgEstado');
    if (caja) {
      caja.classList.toggle('aqg-local', S.ia.estado === 'sinClave' || S.ia.estado === 'local');
      caja.classList.toggle('aqg-offline', S.ia.estado === 'local' && !!S.ia.error);
      caja.title = S.ia.error ? `${titulo} (${S.ia.error})` : titulo;
    }
    const txt = el('aqgEstadoTxt');
    if (txt) txt.textContent = texto;
    const tag = el('aqgIaTag');
    if (tag) {
      tag.classList.toggle('aqg-local', S.ia.estado !== 'ok');
      tag.title = S.ia.error ? `IA: ${S.ia.estado} (${S.ia.error})` : titulo;
    }
    const info = el('aqgIAInfo');
    if (info) {
      const modelo = S.ia.modelo || 'modelo por defecto';
      const clave = S.ia.keySource ? ` · secreto ${S.ia.keySource}` : '';
      info.textContent = S.ia.estado === 'ok'
        ? `Groq · ${modelo}${clave}`
        : S.ia.estado === 'sinClave'
          ? 'Sin clave: revisa el secreto agua-ia'
          : S.ia.error
            ? `Guía local (${S.ia.error})`
            : 'Groq · función agua-ia';
    }
  }

  function pintarNivel() {
    const porcentaje = familiaridad();
    const circulo = el('aqgNivelCircle');
    if (circulo) circulo.style.strokeDashoffset = String(56.55 * (1 - porcentaje / 100));
    const txt = el('aqgNivelTxt');
    if (txt) txt.textContent = `${porcentaje}%`;
    const caja = el('aqgNivel');
    if (caja) {
      const misiones = Object.keys(S.perfil?.misiones || {}).length;
      const pantallas = Object.keys(S.perfil?.pantallas || {}).length;
      caja.title = `Familiaridad ${porcentaje}% · ${misiones} misión(es) completada(s) · ${pantallas} sección(es) visitada(s)`;
    }
  }

  function actualizarSub() {
    const sub = el('aqgHeadSub');
    if (!sub) return;
    const meta = PANTALLAS[pantallaActual()];
    sub.textContent = meta ? `En ${meta.label} · te guío paso a paso` : 'Tu guía en AquaPanel';
  }

  function registrarPantalla(id) {
    if (!S.perfil || !PANTALLAS[id]) return;
    const nueva = !S.perfil.pantallas[id];
    S.perfil.pantallas[id] = true;
    S.ultimaPantalla = id;
    guardarPerfil();
    if (nueva) pintarNivel();
    actualizarSub();
    actualizarRapidas();
  }

  function pintarBurbuja(contenedor, texto) {
    const lineas = String(texto || '').split('\n');
    for (const original of lineas) {
      const linea = original.replace(/\s+$/, '');
      const quemada = document.createElement('div');
      if (/^\s*[•\-]\s+/.test(linea)) {
        quemada.className = 'aqg-bullet';
        pintarEnLinea(quemada, linea.replace(/^\s*[•\-]\s+/, ''));
      } else if (!linea.trim()) {
        quemada.style.height = '5px';
      } else {
        pintarEnLinea(quemada, linea);
      }
      contenedor.appendChild(quemada);
    }
  }

  function pintarEnLinea(contenedor, linea) {
    const partes = String(linea).split(/(\*\*[^*]+\*\*)/g);
    for (const parte of partes) {
      if (!parte) continue;
      if (/^\*\*[^*]+\*\*$/.test(parte)) {
        const fuerte = document.createElement('strong');
        fuerte.textContent = parte.slice(2, -2);
        contenedor.appendChild(fuerte);
      } else {
        contenedor.appendChild(document.createTextNode(parte));
      }
    }
  }

  function agregarMensaje(texto, quien = 'bot', opciones = {}) {
    const log = el('aqgLog');
    if (!log) return null;
    const mensaje = document.createElement('div');
    mensaje.className = `aqg-msg aqg-${quien}`;
    if (quien === 'bot') {
      const avatar = document.createElement('span');
      avatar.className = 'aqg-mini-avatar';
      avatar.setAttribute('aria-hidden', 'true');
      avatar.innerHTML = '<i class="fa-solid fa-water"></i>';
      mensaje.appendChild(avatar);
    }
    const burbuja = document.createElement('div');
    burbuja.className = 'aqg-burbuja';
    pintarBurbuja(burbuja, texto);
    mensaje.appendChild(burbuja);

    const acciones = [];
    if (Array.isArray(opciones.acciones)) {
      for (const accion of opciones.acciones) {
        if (!accion) continue;
        const normal = typeof accion === 'string' ? { label: accion, texto: accion } : accion;
        if (!normal.label) continue;
        const boton = document.createElement('button');
        boton.type = 'button';
        boton.className = `aqg-mini-btn${normal.primary ? ' aqg-primary' : ''}`;
        boton.textContent = normal.label;
        boton.addEventListener('click', () => {
          if (typeof normal.onClick === 'function') { normal.onClick(); return; }
          if (normal.mision) { iniciarMision(normal.mision); return; }
          if (normal.texto) { procesar(normal.texto); return; }
        });
        acciones.push(boton);
      }
    }
    if (acciones.length) {
      const caja = document.createElement('div');
      caja.className = 'aqg-msg-tools';
      acciones.forEach(boton => caja.appendChild(boton));
      burbuja.appendChild(caja);
    }
    log.appendChild(mensaje);
    while (log.children.length > MAX_LOG) log.removeChild(log.firstChild);
    mensaje.scrollIntoView({ block: 'nearest' });
    log.scrollTop = log.scrollHeight;

    if (quien === 'user') {
      S.historial.push({ role: 'user', content: String(texto) });
      S.ultimoUsuario = String(texto);
    } else if (quien === 'bot') {
      S.historial.push({ role: 'assistant', content: String(texto) });
      S.ultimaRespuesta = String(texto);
    }
    if (quien === 'user' || quien === 'bot') {
      S.historial = S.historial.slice(-MAX_LOG);
    }
    return mensaje;
  }

  function mostrarEscribiendo() {
    const log = el('aqgLog');
    if (!log) return null;
    const mensaje = document.createElement('div');
    mensaje.className = 'aqg-msg aqg-bot aqg-escribiendo';
    mensaje.innerHTML = '<span class="aqg-mini-avatar" aria-hidden="true"><i class="fa-solid fa-water"></i></span><div class="aqg-burbuja"><span class="aqg-typing" aria-label="Pensando"><i></i><i></i><i></i></span></div>';
    log.appendChild(mensaje);
    log.scrollTop = log.scrollHeight;
    return mensaje;
  }

  function responder(texto, opciones = {}) {
    agregarMensaje(texto, 'bot', { acciones: opciones.acciones });
    if (opciones.hablar !== false) {
      hablar(opciones.voz || texto, { breve: opciones.breve !== false });
    }
    return texto;
  }

  function sugerenciasBotones(lista) {
    return (Array.isArray(lista) ? lista : [])
      .filter(Boolean)
      .slice(0, 3)
      .map(texto => ({ label: String(texto).slice(0, 48), texto: String(texto) }));
  }

  // ---------------------------------------------------------------
  // Panel: abrir, cerrar, bienvenida, misiones rápidas
  // ---------------------------------------------------------------
  function bloquearScroll(bloquear) {
    try {
      if (window.innerWidth < 768) document.body.classList.toggle('aqg-bloqueo', bloquear);
    } catch (_) { /* silencio */ }
  }

  function abrirPanel(modo = 'chat') {
    crearUI();
    const panel = el('aqgPanel');
    if (!panel) return;
    if (!S.perfil) S.perfil = cargarPerfil();
    S.abierto = true;
    S.ultimaActividad = Date.now();
    S.voz.pausaManual = false;
    panel.classList.add('aqg-open');
    panel.setAttribute('aria-hidden', 'false');
    el('aqgFab')?.classList.remove('aqg-tiene-novedad');
    el('aqgCallout')?.classList.remove('aqg-on');
    if (modo === 'ajustes') toggleAjustes(true);
    else toggleAjustes(false);
    actualizarSub();
    pintarNivel();
    actualizarRapidas();
    pintarIA();
    bloquearScroll(true);
    if (!el('aqgLog')?.children.length) mostrarBienvenida();
    if (S.ia.estado === 'desconocido') verificarIA();
    if (!reconocimientoDisponible()) {
      const mic = el('aqgMic');
      if (mic) { mic.disabled = true; mic.title = 'Tu navegador no permite micrófono; escribe tu pregunta'; }
    }
    if (!('ontouchstart' in window) && window.innerWidth >= 768) {
      setTimeout(() => el('aqgInput')?.focus(), 320);
    }
    if (S.perfil?.enCurso) {
      const m = misionPorId(S.perfil.enCurso.id);
      if (m) {
        setTimeout(() => {
          if (!S.abierto || S.mision) return;
          const yaMostrado = $$('#aqgLog .aqg-msg').some(nodo => String(nodo.textContent || '').includes('Quedamos en el paso'));
          if (yaMostrado) return;
          agregarMensaje(`Quedamos en el paso ${Number(S.perfil.enCurso.paso) + 1} de «${m.titulo}». ¿Continuamos?`, 'bot', {
            acciones: [
              { label: 'Continuar guía', primary: true, onClick: continuarMision },
              { label: 'Empezar de nuevo', onClick: () => iniciarMision(m.id, { paso: 0 }) },
            ],
          });
        }, 500);
      }
    }
  }

  function cerrarPanel(opciones = {}) {
    const panel = el('aqgPanel');
    if (!panel) return;
    S.abierto = false;
    panel.classList.remove('aqg-open');
    panel.setAttribute('aria-hidden', 'true');
    toggleAjustes(false);
    if (!opciones.mantieneVoz) detenerHabla();
    detenerEscucha();
    bloquearScroll(false);
    el('aqgFab')?.focus?.({ preventScroll: true });
  }

  function toggleAjustes(abrir) {
    const caja = el('aqgAjustes');
    if (!caja) return;
    caja.classList.toggle('aqg-open', abrir === undefined ? !caja.classList.contains('aqg-open') : !!abrir);
    const botonVoz = el('aqgToggleVoz');
    if (botonVoz) botonVoz.classList.toggle('aqg-on', !S.voz.silenciado);
    const botonManos = el('aqgToggleManos');
    if (botonManos) botonManos.classList.toggle('aqg-on', !!S.voz.manosLibres);
    const info = el('aqgIAInfo');
    if (info) {
      info.textContent = S.ia.estado === 'ok'
        ? `Groq · ${S.ia.modelo || 'modelo por defecto'}${S.ia.keySource ? ` · secreto ${S.ia.keySource}` : ''}`
        : S.ia.estado === 'sinClave'
          ? 'Falta el secreto agua-ia en Supabase'
          : S.ia.error ? `Guía local (${S.ia.error})` : 'Groq · función agua-ia';
    }
  }

  function mostrarBienvenida() {
    const nombre = nombrePersona();
    const saludo = nombre ? `Hola, ${nombre}` : 'Hola';
    agregarMensaje(`${saludo} 👋 Soy Jarvis, tu guía en AquaPanel. Estoy aquí para que te familiarices sin miedo: puedo abrirte las secciones, explicarte qué hace cada botón y acompañarte paso a paso en cualquier operación.\n\n¿Con qué empezamos?`, 'bot', {
      acciones: [
        { label: 'Recorrido de 2 min', primary: true, mision: 'tour' },
        { label: 'Registrar un cliente', mision: 'cliente' },
        { label: 'Despachar una ruta', mision: 'ruta' },
        { label: '¿Qué puedo hacer aquí?', texto: '¿Qué puedo hacer aquí?' },
      ],
    });
    const meta = PANTALLAS[pantallaActual()];
    if (meta) {
      agregarMensaje(`Ahora estás en **${meta.label}**. ${meta.desc}`, 'bot', {
        acciones: meta.mision && puedeMision(misionPorId(meta.mision)) ? [{ label: `Guíame en ${meta.label}`, mision: meta.mision }] : [],
      });
    }
    if (!S.voz.silenciado) setTimeout(() => hablar(`${saludo}. Soy Jarvis, tu guía. ¿Con qué empezamos?`, { breve: true }), 300);
  }

  function actualizarRapidas() {
    const fila = el('aqgQuickRow');
    if (!fila) return;
    const pref = PANTALLAS[pantallaActual()]?.mision;
    const orden = [pref, 'tour', 'cliente', 'ruta', 'producto', 'cobro', 'prestamo', 'reporte', 'produccion', 'gasto', 'cajachica', 'solicitud', 'liquidar', 'usuarios']
      .filter(Boolean);
    const elegidas = [];
    for (const id of orden) {
      const m = misionPorId(id);
      if (!m || !puedeMision(m) || elegidas.some(x => x.id === id)) continue;
      elegidas.push(m);
      if (elegidas.length >= 6) break;
    }
    fila.innerHTML = '';
    for (const m of elegidas) {
      const boton = document.createElement('button');
      boton.type = 'button';
      boton.className = 'aqg-quick-card';
      boton.dataset.mision = m.id;
      boton.innerHTML = `<span class="aqg-qicon" style="background:${m.color}1a;color:${m.color}"><i class="fa-solid ${m.icono}" aria-hidden="true"></i></span><strong>${m.titulo}</strong><small>${m.resumen}</small>`;
      boton.addEventListener('click', () => iniciarMision(m.id));
      fila.appendChild(boton);
    }
  }

  function mostrarTodasMisiones() {
    toggleAjustes(false);
    const disponibles = MISIONES.filter(puedeMision);
    agregarMensaje('Estas son todas las guías. Toca una y te llevo paso a paso, resaltando el botón exacto en tu pantalla:', 'bot', {
      acciones: disponibles.map(m => ({ label: m.titulo, mision: m.id })),
    });
    hablar('Toca la guía que quieras. Te voy a mostrar dónde tocar.', { breve: true });
  }

  // ---------------------------------------------------------------
  // IA: health, ping, chat
  // ---------------------------------------------------------------
  function invokeIA(cuerpo) {
    const cliente = typeof supabaseClient !== 'undefined' ? supabaseClient : null;
    if (!cliente?.functions?.invoke) throw new Error('Supabase no está disponible');
    const limite = new Promise((_, rechazar) => setTimeout(() => rechazar(new Error('Tiempo de espera de la IA')), 24000));
    return Promise.race([cliente.functions.invoke(FUNCION_IA, { body: cuerpo }), limite])
      .then(respuesta => {
        const error = respuesta?.error;
        if (error) {
          const status = error?.context?.status || error?.status || 0;
          const detalles = new Error(status ? `HTTP ${status}` : (error.message || 'Error de IA'));
          detalles.status = status;
          throw detalles;
        }
        return respuesta?.data || null;
      });
  }

  async function verificarIA(forzar = false) {
    if (S.ia.promesa) return S.ia.promesa;
    const reciente = Date.now() - S.ia.ultimaPrueba < 600000;
    if (!forzar && S.ia.estado === 'ok' && reciente) return S.ia.estado;
    S.ia.promesa = (async () => {
      S.ia.estado = 'probando';
      pintarIA();
      try {
        const datos = await invokeIA({ action: 'health' });
        S.ia.ultimaPrueba = Date.now();
        S.ia.modelo = datos?.model || '';
        S.ia.keySource = datos?.keySource || '';
        S.ia.error = '';
        if (datos?.success && datos?.keyConfigured) S.ia.estado = 'ok';
        else if (datos?.success) S.ia.estado = 'sinClave';
        else S.ia.estado = 'local';
      } catch (error) {
        S.ia.ultimaPrueba = Date.now();
        S.ia.estado = 'local';
        S.ia.error = error?.status === 404 ? 'función no desplegada' : (error?.message || 'sin conexión');
      } finally {
        S.ia.promesa = null;
        pintarIA();
      }
      return S.ia.estado;
    })();
    return S.ia.promesa;
  }

  async function probarIA() {
    toast('Probando la IA de Groq…', 6000);
    toggleAjustes(false);
    S.ia.estado = 'probando';
    pintarIA();
    try {
      let datos = await invokeIA({ action: 'ping' });
      let viaChat = false;
      // Algunos modelos de razonamiento no devuelven texto en una prueba
      // ultracorta. Si el ping viene vacío, probamos el camino real de chat.
      if (!datos?.success && ['GROQ_EMPTY', 'TIMEOUT', 'GROQ_ERROR'].includes(datos?.code)) {
        try {
          const chat = await invokeIA({
            action: 'chat',
            message: 'Responde solo: OK',
            context: contextoIA(),
          });
          if (chat?.success) {
            datos = {
              ...chat,
              ok: true,
              success: true,
              sample: 'OK',
              model: chat.model || datos.model,
              latencyMs: chat.latencyMs,
              pingFallback: true,
            };
            viaChat = true;
          }
        } catch (_) { /* se conserva el error original */ }
      }
      S.ia.ultimaPrueba = Date.now();
      S.ia.error = datos?.success ? '' : (datos?.code || 'sin respuesta');
      S.ia.modelo = datos?.model || S.ia.modelo;
      S.ia.estado = datos?.success ? 'ok' : datos?.code === 'NO_KEY' ? 'sinClave' : 'local';
      pintarIA();
      if (datos?.success) {
        const mensaje = `IA conectada: ${datos.model} · ${datos.latencyMs} ms · respuesta «${datos.sample}»${viaChat ? ' (verificada con chat)' : ''}`;
        toast(mensaje, 7000);
        console.info('[Jarvis]', mensaje, datos);
      } else {
        const mensaje = `IA sin respuesta: ${datos?.code || 'desconocida'}${datos?.reply ? ` · ${datos.reply}` : ''}`;
        toast(mensaje, 7000);
        console.warn('[Jarvis]', mensaje, datos);
      }
      return datos;
    } catch (error) {
      S.ia.estado = 'local';
      S.ia.error = error?.status === 404 ? 'función no desplegada' : (error?.message || 'sin conexión');
      S.ia.ultimaPrueba = Date.now();
      pintarIA();
      toast(`No se pudo probar la IA: ${S.ia.error}`, 7000);
      console.error('[Jarvis] Error probando IA:', error);
      return { success: false, code: S.ia.error };
    }
  }

  function contextoIA() {
    const perfil = obtenerPerfilActual();
    return {
      screen: pantallaActual(),
      rol: perfil?.rol || '',
      nombre: nombrePersona(),
      familiaridad: familiaridad(),
      misionesCompletadas: Object.keys(S.perfil?.misiones || {}),
    };
  }

  async function consultarIA(mensaje, historialPrevio) {
    if (S.esperando) return null;
    if ((S.ia.estado === 'local' || S.ia.estado === 'sinClave') && Date.now() - S.ia.ultimaPrueba < 300000) return null;
    S.esperando = true;
    const escribiendo = mostrarEscribiendo();
    estado('Pensando…', 'ok');
    try {
      const datos = await invokeIA({
        action: 'chat',
        message: mensaje,
        history: Array.isArray(historialPrevio) ? historialPrevio.slice(-MAX_HISTORIAL_IA) : [],
        context: contextoIA(),
      });
      escribiendo?.remove();
      if (datos?.success) {
        S.ia.estado = 'ok';
        S.ia.ultimaPrueba = Date.now();
        S.ia.modelo = datos.model || S.ia.modelo;
        S.ia.keySource = datos.keySource || S.ia.keySource;
        S.ia.error = '';
        pintarIA();
        manejarRespuestaIA(datos);
        return datos;
      }
      S.ia.ultimaPrueba = Date.now();
      S.ia.estado = datos?.code === 'NO_KEY' ? 'sinClave' : 'local';
      S.ia.error = datos?.code || 'sin respuesta';
      pintarIA();
      estado('La IA no respondió; uso la guía local.', 'local');
      return null;
    } catch (error) {
      escribiendo?.remove();
      S.ia.ultimaPrueba = Date.now();
      S.ia.estado = 'local';
      S.ia.error = error?.status === 404 ? 'función no desplegada' : (error?.message || 'sin conexión');
      pintarIA();
      estado('IA no disponible; sigo con la guía local.', 'local');
      return null;
    } finally {
      S.esperando = false;
      escribiendo?.remove();
      if (S.voz.manosLibres && (S.abierto || S.mision)) reanudarEscuchaSiAplica();
    }
  }

  function manejarRespuestaIA(datos) {
    const reply = String(datos?.reply || '').trim() || 'Estoy aquí para guiarte. ¿Quieres que empecemos con el recorrido?';
    const mision = datos?.missionId ? misionPorId(datos.missionId) : null;
    const misionOk = mision && puedeMision(mision);
    const sugerencias = sugerenciasBotones(datos?.suggestions);
    const acciones = [];
    if (misionOk) acciones.push({ label: 'Empezar guía', primary: true, mision: mision.id });
    if (datos?.screen && PANTALLAS[datos.screen] && puede(PANTALLAS[datos.screen].perm)) {
      acciones.push({ label: `Llévame a ${PANTALLAS[datos.screen].label}`, onClick: () => irAPantalla(datos.screen) });
    }
    for (const sugerencia of sugerencias) acciones.push(sugerencia);
    agregarMensaje(reply, 'bot', { acciones });
    estado('Listo.', 'ok');

    let inicioProgramado = false;
    const iniciarDiferido = () => {
      if (inicioProgramado || !misionOk) return;
      inicioProgramado = true;
      setTimeout(() => {
        if (!S.mision && misionOk) iniciarMision(mision.id);
      }, 260);
    };

    hablar(reply, { breve: true, onEnd: datos?.intent === 'guia' && misionOk ? iniciarDiferido : null });

    if (!misionOk && datos?.screen && PANTALLAS[datos.screen] && puede(PANTALLAS[datos.screen].perm)) {
      setTimeout(() => {
        cerrarPanel({ mantieneVoz: true });
        irAPantalla(datos.screen);
      }, 500);
    }
  }

  // ---------------------------------------------------------------
  // Consultas de datos reales (sin IA, sin inventar)
  // ---------------------------------------------------------------
  function clienteSupabase() {
    try { return typeof supabaseClient !== 'undefined' ? supabaseClient : null; } catch (_) { return null; }
  }

  function respuestaDato(texto, voz) {
    return { texto, voz: voz || texto.replace(/\n/g, ' ').slice(0, 240) };
  }

  async function datosVentas(q) {
    if (!(puede('ventas.ver') || puede('dashboard.ver') || puede('dashboard.estadisticas') || puede('dashboard.ingresos'))) {
      return respuestaDato('Tu cuenta no tiene permiso para consultar ventas. Pídele permiso al propietario.', 'No tienes permiso para consultar ventas.');
    }
    const sb = clienteSupabase();
    if (!sb) return respuestaDato('No pude conectar con el panel en este momento.', 'No pude conectar con el panel.');
    const esSemanaPasada = /semana pasada|semana anterior/.test(q);
    const esSemana = esSemanaPasada || /\bsemana\b|semanal/.test(q);
    const base = new Date(`${fechaBolivia()}T04:00:00Z`);
    const desde = new Date(base);
    const hasta = new Date(base);
    let periodo = 'hoy';
    if (esSemana) {
      const dow = (base.getUTCDay() + 6) % 7;
      desde.setUTCDate(desde.getUTCDate() - dow - (esSemanaPasada ? 7 : 0));
      hasta.setTime(desde.getTime());
      hasta.setUTCDate(hasta.getUTCDate() + 7);
      periodo = esSemanaPasada ? 'la semana pasada' : 'esta semana';
    } else {
      hasta.setUTCDate(hasta.getUTCDate() + 1);
    }

    const [entregasRes, flotasRes, choferesRes] = await Promise.all([
      sb.from('entregas')
        .select('flota_id,total,metodo_pago,estado,comision_total,vacios_devueltos')
        .gte('created_at', desde.toISOString())
        .lt('created_at', hasta.toISOString())
        .limit(5000),
      sb.from('flota').select('id,nombre,chofer_id'),
      sb.from('choferes').select('id,nombre,placa'),
    ]);
    if (entregasRes.error) throw entregasRes.error;

    const flotaMap = new Map((flotasRes.data || []).map(f => [f.id, f]));
    const choferMap = new Map((choferesRes.data || []).map(c => [c.id, c]));
    const choferBuscado = (choferesRes.data || []).find(c => {
      const nombre = normalizar(c.nombre || '');
      if (!nombre || nombre.length < 3) return false;
      if (q.includes(nombre)) return true;
      return nombre.split(' ').filter(p => p.length >= 4).some(parte => q.includes(parte));
    });

    let total = 0;
    let cantidad = 0;
    let efectivo = 0;
    let qr = 0;
    let transferencia = 0;
    let credito = 0;
    const ranking = new Map();

    for (const entrega of entregasRes.data || []) {
      if ((entrega.estado || 'Entregado') !== 'Entregado') continue;
      const flota = flotaMap.get(entrega.flota_id);
      const choferId = flota?.chofer_id || null;
      if (choferBuscado && choferId !== choferBuscado.id) continue;
      const monto = Number(entrega.total || 0);
      total += monto;
      cantidad += 1;
      if (entrega.metodo_pago === 'Efectivo') efectivo += monto;
      else if (entrega.metodo_pago === 'QR') qr += monto;
      else if (entrega.metodo_pago === 'Transferencia') transferencia += monto;
      else if (entrega.metodo_pago === 'Crédito') credito += monto;
      const chofer = choferId ? choferMap.get(choferId) : null;
      const nombre = chofer?.nombre || flota?.nombre || 'Sin asignar';
      const actual = ranking.get(nombre) || { total: 0, cantidad: 0 };
      actual.total += monto;
      actual.cantidad += 1;
      ranking.set(nombre, actual);
    }

    const orden = [...ranking.entries()].sort((a, b) => b[1].total - a[1].total);
    const top = orden.slice(0, 4);

    if (choferBuscado) {
      if (!cantidad) {
        return respuestaDato(`${choferBuscado.nombre} no registra ventas en ${periodo}.`, `${choferBuscado.nombre} no registra ventas en ${periodo}.`);
      }
      return respuestaDato(
        `${choferBuscado.nombre} vendió ${dinero(total)} en ${periodo} (${cantidad} entregas).\n• Efectivo: ${dinero(efectivo)}\n• QR: ${dinero(qr)}\n• Transferencia: ${dinero(transferencia)}\n• Crédito: ${dinero(credito)}`,
        `${choferBuscado.nombre} vendió ${dinero(total)} en ${periodo}, en ${cantidad} entregas.`
      );
    }

    if (!cantidad) {
      return respuestaDato(`No hay ventas registradas en ${periodo}.`, `No hay ventas registradas en ${periodo}.`);
    }

    const detalle = [
      `En ${periodo} van ${dinero(total)} en ${cantidad} entregas.`,
      `• Efectivo: ${dinero(efectivo)}`,
      `• QR: ${dinero(qr)}`,
      `• Transferencia: ${dinero(transferencia)}`,
      `• Crédito: ${dinero(credito)}`,
    ];
    if (top.length) {
      detalle.push('', 'Por camioneta / chofer:');
      for (const [nombre, datos] of top) detalle.push(`• ${nombre}: ${dinero(datos.total)} (${datos.cantidad} entregas)`);
    }
    const voz = top.length
      ? `En ${periodo} van ${dinero(total)} en ${cantidad} entregas. La que más vendió fue ${top[0][0]} con ${dinero(top[0][1].total)}.`
      : `En ${periodo} van ${dinero(total)} en ${cantidad} entregas.`;
    return respuestaDato(detalle.join('\n'), voz);
  }

  async function datosRutas() {
    if (!(puede('flota.ver') || puede('flota.gps'))) {
      return respuestaDato('Tu cuenta no tiene permiso para ver la flota.', 'No tienes permiso para ver la flota.');
    }
    const sb = clienteSupabase();
    if (!sb) return respuestaDato('No pude conectar con el panel.', 'No pude conectar con el panel.');
    let resultado = await sb.from('flota')
      .select('id,nombre,stock_actual,created_at,choferes(nombre)')
      .eq('estado', 'ruta')
      .order('created_at', { ascending: true });
    if (resultado.error) {
      resultado = await sb.from('flota')
        .select('id,nombre,stock_actual,created_at')
        .eq('estado', 'ruta')
        .order('created_at', { ascending: true });
    }
    if (resultado.error) throw resultado.error;
    const rutas = resultado.data || [];
    if (!rutas.length) {
      return respuestaDato('No hay ninguna ruta abierta en este momento.', 'No hay rutas abiertas en este momento.');
    }
    const hoy = fechaBolivia();
    const rezagadas = rutas.filter(f => fechaBolivia(new Date(f.created_at)) < hoy);
    const lineas = rutas.slice(0, 7).map(f => {
      const dia = fechaBolivia(new Date(f.created_at));
      const chofer = f.choferes?.nombre || 'Sin chofer';
      return `• ${f.nombre} (${chofer}): ${Number(f.stock_actual || 0)} unid.${dia < hoy ? ` · abierta desde ${dia}` : ''}`;
    });
    return respuestaDato(
      `Hay ${rutas.length} ruta(s) abierta(s)${rezagadas.length ? `, ${rezagadas.length} de días anteriores` : ''}:\n${lineas.join('\n')}`,
      `Hay ${rutas.length} rutas abiertas${rezagadas.length ? ` y ${rezagadas.length} vienen de días anteriores` : ''}.`
    );
  }

  async function datosStock() {
    if (!(puede('inventario.ver') || puede('productos.ver'))) {
      return respuestaDato('Tu cuenta no tiene permiso para consultar inventario.', 'No tienes permiso para consultar inventario.');
    }
    const sb = clienteSupabase();
    if (!sb) return respuestaDato('No pude conectar con el panel.', 'No pude conectar con el panel.');
    const [productosRes, fabricaRes] = await Promise.all([
      sb.from('productos').select('nombre,stock_actual,stock_minimo').eq('activo', true),
      sb.from('inventario_fabrica').select('stock_llenos,stock_vacios').eq('id', 1).maybeSingle(),
    ]);
    if (productosRes.error) throw productosRes.error;
    const bajos = (productosRes.data || []).filter(p => Number(p.stock_actual || 0) <= Number(p.stock_minimo ?? 5));
    const fabrica = fabricaRes?.data;
    const lineas = [];
    if (fabrica) lineas.push(`Fábrica: ${Number(fabrica.stock_llenos || 0)} llenos y ${Number(fabrica.stock_vacios || 0)} vacíos.`);
    if (bajos.length) {
      lineas.push(`Hay ${bajos.length} producto(s) con stock bajo:`);
      for (const p of bajos.slice(0, 8)) lineas.push(`• ${p.nombre}: ${Number(p.stock_actual || 0)} (mínimo ${Number(p.stock_minimo ?? 5)})`);
    } else {
      lineas.push('Todos los productos tienen stock suficiente.');
    }
    return respuestaDato(lineas.join('\n'), lineas[0] + (bajos.length ? ` Hay ${bajos.length} productos con stock bajo.` : ' No hay productos con stock bajo.'));
  }

  async function datosDeudas() {
    if (!(puede('clientes.ver') || puede('clientes.deudas'))) {
      return respuestaDato('Tu cuenta no tiene permiso para ver deudas de clientes.', 'No tienes permiso para ver deudas de clientes.');
    }
    const sb = clienteSupabase();
    if (!sb) return respuestaDato('No pude conectar con el panel.', 'No pude conectar con el panel.');
    const { data, error } = await sb.from('clientes')
      .select('nombre,saldo_pendiente,saldo_envases_prestados')
      .or('saldo_pendiente.gt.0,saldo_envases_prestados.gt.0')
      .order('saldo_pendiente', { ascending: false })
      .limit(8);
    if (error) throw error;
    if (!data?.length) return respuestaDato('No hay clientes con saldos ni envases pendientes.', 'No hay clientes con saldos pendientes.');
    const lineas = data.map(c => `• ${c.nombre}: ${dinero(c.saldo_pendiente || 0)} y ${Number(c.saldo_envases_prestados || 0)} envases`);
    const total = data.reduce((suma, c) => suma + Number(c.saldo_pendiente || 0), 0);
    return respuestaDato(
      `Clientes con saldo pendiente (${data.length} principales):\n${lineas.join('\n')}`,
      `Hay ${data.length} clientes con deuda. El saldo principal suma ${dinero(total)}; el mayor es ${data[0].nombre}.`
    );
  }

  async function datosSolicitudes() {
    if (!puede('solicitudes.ver')) {
      return respuestaDato('Tu cuenta no tiene permiso para ver solicitudes.', 'No tienes permiso para ver solicitudes.');
    }
    const sb = clienteSupabase();
    if (!sb) return respuestaDato('No pude conectar con el panel.', 'No pude conectar con el panel.');
    let resultado = await sb.from('v_solicitudes_producto')
      .select('numero,chofer_nombre,flota_nombre,total_unidades')
      .eq('estado', 'Pendiente');
    if (resultado.error) {
      resultado = await sb.from('solicitudes_producto')
        .select('id,numero,estado')
        .eq('estado', 'Pendiente')
        .limit(50);
    }
    if (resultado.error) throw resultado.error;
    const solicitudes = resultado.data || [];
    if (!solicitudes.length) return respuestaDato('No hay solicitudes de producto pendientes.', 'No hay solicitudes pendientes.');
    const lineas = solicitudes.slice(0, 6).map(s => {
      const quien = s.chofer_nombre || s.flota_nombre || 'Chofer';
      const unidades = s.total_unidades != null ? ` (${s.total_unidades} ud.)` : '';
      return `• ${quien}${unidades}`;
    });
    return respuestaDato(`Tienes ${solicitudes.length} solicitud(es) pendiente(s):\n${lineas.join('\n')}`, `Tienes ${solicitudes.length} solicitudes pendientes.`);
  }

  async function datosClientes() {
    if (!puede('clientes.ver')) return respuestaDato('Tu cuenta no tiene permiso para ver clientes.', 'No tienes permiso para ver clientes.');
    const sb = clienteSupabase();
    if (!sb) return respuestaDato('No pude conectar con el panel.', 'No pude conectar con el panel.');
    const { count, error } = await sb.from('clientes').select('id', { count: 'exact', head: true });
    if (error) throw error;
    return respuestaDato(`Tienes ${Number(count || 0)} clientes registrados.`, `Tienes ${Number(count || 0)} clientes registrados.`);
  }

  async function resolverDato(texto) {
    const q = normalizar(texto);
    if (!q) return null;
    try {
      if (/(ruta|camion|camioneta|flota).*(abierta|activa|curso|rezagada)|quien esta en ruta|estado de (las )?rutas|rutas abiertas|como esta(n)? (la )?flota/.test(q)) {
        return await datosRutas();
      }
      if (/(deudor|moroso|quien debe|quienes deben|deben|saldo pendiente|envases prestados|credito)/.test(q)
        && !/venta/.test(q)
        && !/(como|cobrar|abonar|registrar|guia|guiame)/.test(q)) {
        return await datosDeudas();
      }
      if (/(stock bajo|falta stock|cuanto stock|stock|inventario|envases|llenos|vacios|que falta|productos? faltan)/.test(q)
        && !/(registrar|ingresar|ajustar|produccion|prestar)/.test(q)) {
        return await datosStock();
      }
      if (/(solicitud(es)?|pedidos? del chofer)/.test(q) && !/(aprobar|revisar|como|gestionar)/.test(q)) {
        return await datosSolicitudes();
      }
      if (/(ventas?|vendi(o|do|ste|mos)?|resumen|balance|ingresos|efectivo|ranking)/.test(q)) {
        return await datosVentas(q);
      }
      if (/(cuantos|numero|total de) clientes/.test(q)) {
        return await datosClientes();
      }
      return null;
    } catch (error) {
      console.warn('[Jarvis] No se pudo consultar el dato:', error);
      return respuestaDato('No pude consultar ese dato en este momento. Revisa tu conexión e intenta otra vez.', 'No pude consultar ese dato en este momento.');
    }
  }

  // ---------------------------------------------------------------
  // Detección de intenciones
  // ---------------------------------------------------------------
  function detectarPantalla(q) {
    if (!q) return null;
    if (/caja chica|cajachica/.test(q)) return 'cajachica';
    for (const [id, alias] of Object.entries(ALIAS_PANTALLA)) {
      if (id === 'cajachica') continue;
      for (const palabra of alias) {
        if (new RegExp(`(^|\\s)${palabra.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`).test(q)) return id;
      }
    }
    return null;
  }

  function esNavegacion(q) {
    if (INTENTOS_NAV.test(q)) return true;
    if (/^(donde|dónde|que hay en|qué hay en)/.test(q)) return true;
    if (q.split(/\s+/).length <= 2 && detectarPantalla(q)) return true;
    return false;
  }

  function detectarMision(q) {
    if (!q) return null;
    if (/(no se (usar|nada)|no sé (usar|nada)|primera vez|familiariz|tour|tutorial|recorrido|como empiezo|cómo empiezo)/.test(q)) return 'tour';
    const intencion = /(como|como hago|quiero|necesito|ayudame|ayúdame|guia|guiame|guíame|ensename|enséñame|registrar|crear|agregar|dar de alta|despachar|abrir|iniciar|cerrar|cobrar|prestar|liquidar|aprobar|exportar|hacer|usar|gestionar|administrar|ver)/.test(q);
    if (!intencion) return null;
    const orden = ['cajachica', 'prestamo', 'cobro', 'gasto', 'produccion', 'liquidar', 'solicitud', 'usuarios', 'reporte', 'pedido', 'ruta', 'cliente', 'producto'];
    for (const id of orden) {
      if (CLAVES_MISION[id]?.test(q)) return id;
    }
    return null;
  }

  function accionesDeMision(mision) {
    if (!mision) return [];
    return [
      { label: 'Empezar guía', primary: true, mision: mision.id },
      { label: 'Ver todas', onClick: mostrarTodasMisiones },
    ];
  }

  function ayudaGeneral() {
    return responder(
      'Puedo hacer tres cosas:\n• Abrirte una sección y explicarte qué hace.\n• Consultar datos reales: ventas, stock, deudas, rutas y solicitudes.\n• Guiarte paso a paso, resaltando el botón exacto, en cualquier operación.\n\nPrueba diciendo: «Recorrido», «Registrar un cliente», «Ventas de hoy» o «Abre reportes».',
      {
        voz: 'Puedo abrirte secciones, consultar datos reales o guiarte paso a paso. ¿Qué quieres hacer?',
        acciones: [
          { label: 'Hacer el recorrido', primary: true, mision: 'tour' },
          { label: 'Registrar un cliente', mision: 'cliente' },
          { label: 'Ventas de hoy', texto: 'Ventas de hoy' },
          { label: 'Ver todas las guías', onClick: mostrarTodasMisiones },
        ],
      }
    );
  }

  function infoPantalla() {
    const id = pantallaActual();
    const meta = PANTALLAS[id];
    if (!meta) return ayudaGeneral();
    const m = meta.mision && puedeMision(misionPorId(meta.mision)) ? misionPorId(meta.mision) : null;
    const tips = meta.tips.map(t => `• ${t}`).join('\n');
    return responder(`Estás en **${meta.label}**. ${meta.desc}\n\nTips:\n${tips}`, {
      voz: `Estás en ${meta.label}. ${meta.desc} ${m ? `Si quieres, te guío paso a paso.` : ''}`,
      acciones: [
        ...(m ? [{ label: `Guíame en ${meta.label}`, primary: true, mision: m.id }] : []),
        { label: 'Ver todas las guías', onClick: mostrarTodasMisiones },
        { label: 'Hacer el recorrido', mision: 'tour' },
      ],
    });
  }

  function progreso() {
    const porcentaje = familiaridad();
    const misiones = Object.keys(S.perfil?.misiones || {}).map(id => misionPorId(id)?.titulo).filter(Boolean);
    const pantallas = Object.keys(S.perfil?.pantallas || {}).map(id => PANTALLAS[id]?.label).filter(Boolean);
    const lineas = [
      `Tu familiaridad con AquaPanel es **${porcentaje}%**.`,
      pantallas.length ? `Secciones que ya visitaste: ${pantallas.join(', ')}.` : 'Todavía no registré secciones visitadas.',
      misiones.length ? `Guías completadas: ${misiones.join(', ')}.` : 'Aún no completaste ninguna guía.',
    ];
    if (S.perfil?.enCurso) {
      const m = misionPorId(S.perfil.enCurso.id);
      if (m) lineas.push(`Tienes una guía pausada: «${m.titulo}», paso ${Number(S.perfil.enCurso.paso) + 1}.`);
    }
    const acciones = [
      ...(S.perfil?.enCurso ? [{ label: 'Continuar guía', primary: true, onClick: continuarMision }] : [{ label: 'Hacer el recorrido', primary: true, mision: 'tour' }]),
      { label: 'Ver todas las guías', onClick: mostrarTodasMisiones },
    ];
    return responder(lineas.join('\n'), {
      voz: `Tu familiaridad es ${porcentaje} por ciento. ${misiones.length ? `Completaste ${misiones.length} guías.` : 'Todavía no completaste guías.'}`,
      acciones,
    });
  }

  function saludo() {
    const nombre = nombrePersona();
    return responder(`¡Hola${nombre ? `, ${nombre}` : ''}! Estoy listo para acompañarte. ¿Quieres que empecemos con un recorrido o tienes una pregunta puntual?`, {
      voz: `Hola${nombre ? `, ${nombre}` : ''}. Estoy listo para acompañarte. ¿Empezamos con el recorrido?`,
      acciones: [
        { label: 'Recorrido de 2 min', primary: true, mision: 'tour' },
        { label: '¿Qué puedo hacer aquí?', texto: '¿Qué puedo hacer aquí?' },
        { label: 'Ventas de hoy', texto: 'Ventas de hoy' },
      ],
    });
  }

  function fallbackLocal(q) {
    const meta = PANTALLAS[pantallaActual()];
    const m = meta?.mision && puedeMision(misionPorId(meta.mision)) ? misionPorId(meta.mision) : null;
    const acciones = [
      ...(m ? [{ label: `Guíame en ${meta.label}`, primary: true, mision: m.id }] : [{ label: 'Hacer el recorrido', primary: true, mision: 'tour' }]),
      { label: 'Ver todas las guías', onClick: mostrarTodasMisiones },
      { label: '¿Qué puedes hacer?', texto: '¿Qué puedes hacer?' },
    ];
    return responder('No estoy seguro de haber entendido, pero puedo ayudarte con esto. También puedes escribir «ayuda» para ver todo lo que sé hacer.', {
      voz: 'No estoy seguro de haber entendido. Puedo guiarte paso a paso. ¿Quieres que empecemos?',
      acciones,
    });
  }

  // ---------------------------------------------------------------
  // Procesamiento principal
  // ---------------------------------------------------------------
  async function procesar(texto, opciones = {}) {
    try {
      await procesarInterno(texto, opciones);
    } catch (error) {
      console.error('[Jarvis] Error procesando:', error);
      agregarMensaje('Ups, algo se me cruzó. Intenta de nuevo o toca «Ver todas las guías».', 'bot', {
        acciones: [{ label: 'Ver todas las guías', onClick: mostrarTodasMisiones }],
      });
      hablar('Ups, algo se me cruzó. Intenta de nuevo.', { breve: true });
    }
  }

  async function procesarInterno(texto, opciones = {}) {
    if (S.esperando) { toast('Espera un momento, estoy pensando…'); return; }
    const original = String(texto || '').trim();
    if (!original) return;
    S.ultimaActividad = Date.now();

    let q = normalizar(original);
    q = q.replace(/^(oye |hey |hola )?(jarvis|jervis|aqua|agua|guia|guía)\b[, ]*/, '').trim();
    if (!q) {
      if (S.voz.manosLibres) { estado('Te escucho…'); return; }
      q = normalizar(original);
    }

    // --- Controles durante una guía activa ---
    if (S.mision && !S.misionUI.final) {
      const pasoActual = Number(S.mision.paso) + 1;
      if (/^(siguiente|continuar|listo|hecho|ya esta|ya quedo|ok|dale|avanza)$/.test(q)) { avanzarPaso(); return; }
      if (/^(atras|anterior|volver|regresa)$/.test(q)) { retrocederPaso(); return; }
      if (/^(salir|para|detente|alto|cancela|cierra|abortar|terminar)$/.test(q)) { salirMision(true); return; }
      if (/^(repite|repetir|otra vez|que dijiste)$/.test(q)) { hablar(S.ultimaRespuesta || 'Estamos en la guía.', { breve: true }); return; }
      if (/^(silencio|callate|cállate|sin voz|mute)$/.test(q)) { silenciarVoz(true); return; }
      if (/^(activa la voz|habla|con voz|desmutea|desilencia)$/.test(q)) { silenciarVoz(false); return; }

      // Preguntas puntuales sin salir de la guía
      if (/(que|qué|como|cómo|donde|dónde|cuanto|cuánto|quien|quién|por que|por qué)/.test(q)) {
        const pantalla = detectarPantalla(q);
        if (pantalla && esNavegacion(q)) {
          await responder(`Estamos en el paso ${pasoActual}. Primero terminemos esta guía; luego puedo llevarte a ${PANTALLAS[pantalla].label}.`, { voz: `Estamos en el paso ${pasoActual}. Primero terminemos esta guía.`, acciones: [{ label: 'Salir de la guía', onClick: () => salirMision(true) }] });
          return;
        }
        const dato = await resolverDato(q);
        if (dato) {
          agregarMensaje(original, 'user');
          responder(`Mientras seguimos: ${dato.texto}`, { voz: `Mientras seguimos: ${dato.voz}`, breve: true });
          return;
        }
      }
      const meta = PANTALLAS[pantallaActual()];
      const totalPasos = misionPorId(S.mision.id)?.pasos.length || pasoActual;
      hablar(`Estamos en el paso ${pasoActual} de ${totalPasos}. ${meta ? `Sigues en ${meta.label}. ` : ''}Di «siguiente» para continuar o «salir» para cerrar la guía.`, { breve: true });
      estado(`Paso ${pasoActual}. Di «siguiente» o toca el botón.`);
      return;
    }

    // --- Controles globales ---
    if (/^(silencio|callate|cállate|sin voz|mute)$/.test(q)) { silenciarVoz(true); return; }
    if (/^(activa la voz|habla|con voz|desmutea|desilencia)$/.test(q)) { silenciarVoz(false); return; }
    if (/^(repite|repetir|otra vez|que dijiste)$/.test(q)) {
      if (S.ultimaRespuesta) { hablar(S.ultimaRespuesta, { breve: true }); toast('Repitiendo la última respuesta.'); }
      else toast('Todavía no tengo una respuesta para repetir.');
      return;
    }
    if (/^(para|detente|alto|cancela|salir|cierra|cierra el asistente|close)$/.test(q)) {
      if (S.mision) salirMision(false); else cerrarPanel();
      return;
    }

    const historialPrevio = S.historial.slice(-MAX_HISTORIAL_IA);
    if (!opciones.silencioso) agregarMensaje(original, 'user');
    estado('Pensando…', 'ok');

    // --- Navegación explícita ---
    const pantalla = detectarPantalla(q);
    if (esNavegacion(q) && pantalla) {
      const meta = PANTALLAS[pantalla];
      if (!puede(meta.perm)) {
        responder(`Tu cuenta no tiene permiso para abrir ${meta.label}.`, { voz: `Tu cuenta no tiene permiso para abrir ${meta.label}.` });
        return;
      }
      responder(`Abriendo **${meta.label}**. ${meta.desc}`, {
        voz: `Abriendo ${meta.label}. ${meta.desc}`,
        acciones: [
          ...(meta.mision && puedeMision(misionPorId(meta.mision)) ? [{ label: `Guíame en ${meta.label}`, primary: true, mision: meta.mision }] : []),
          { label: '¿Qué puedo hacer aquí?', texto: '¿Qué puedo hacer aquí?' },
        ],
      });
      await irAPantalla(pantalla);
      setTimeout(() => {
        if (S.abierto && !S.mision) cerrarPanel({ mantieneVoz: true });
      }, 900);
      return;
    }
    if (esNavegacion(q) && !pantalla) {
      responder('¿A qué sección quieres ir? Puedo abrir Inicio, Productos, Clientes, Pedidos, Solicitudes, Rutas, Fábrica, Flota, Mapa, Entregas, Préstamos, Botellones, Reportes, Finanzas, Gastos o Caja Chica.', {
        voz: '¿A qué sección quieres ir?',
        acciones: [
          { label: 'Inicio', texto: 'Abre inicio' },
          { label: 'Clientes', texto: 'Abre clientes' },
          { label: 'Flota', texto: 'Abre flota' },
          { label: 'Reportes', texto: 'Abre reportes' },
        ],
      });
      return;
    }

    // --- Datos reales ---
    const dato = await resolverDato(original);
    if (dato) {
      responder(dato.texto, {
        voz: dato.voz,
        breve: true,
        acciones: [
          { label: 'Ver todas las guías', onClick: mostrarTodasMisiones },
          { label: '¿Qué puedo hacer aquí?', texto: '¿Qué puedo hacer aquí?' },
        ],
      });
      return;
    }

    // --- Guías paso a paso ---
    const misionId = detectarMision(q);
    if (misionId) {
      const mision = misionPorId(misionId);
      if (mision && !puedeMision(mision)) {
        responder(`Tu cuenta no tiene permiso para «${mision.titulo}».`, { voz: 'Tu cuenta no tiene permiso para esa guía.' });
        return;
      }
      if (mision) {
        responder(`Perfecto. Te guío para **${mision.titulo.toLowerCase()}**. Voy a resaltar el botón exacto y decirte qué tocar.`, {
          voz: `Perfecto. Te guío para ${mision.titulo.toLowerCase()}.`,
          acciones: [{ label: 'Empezar ahora', primary: true, mision: mision.id }, { label: 'Después', onClick: () => toast('Cuando quieras, toca Jarvis.') }],
        });
        setTimeout(() => iniciarMision(mision.id), 450);
        return;
      }
    }

    // --- Preguntas sobre la pantalla / ayuda / progreso ---
    if (/(que (puedo|hay) (hacer|aqui|aquí)|para que sirve|qué es esto|que es esto|explicame|explícame|no entiendo|donde estoy|dónde estoy)/.test(q)) {
      infoPantalla();
      return;
    }
    if (/(como voy|progreso|familiaridad|cuanto (me falta|aprendi|aprendí)|mi avance)/.test(q)) {
      progreso();
      return;
    }
    if (/^(ayuda|ayudame|ayúdame|que puedes hacer|qué puedes hacer|que sabes hacer|qué sabes hacer|opciones|menu|menú|comandos)$/.test(q) || /que puedes hacer/.test(q)) {
      ayudaGeneral();
      return;
    }
    if (/^(hola|buenas|buen dia|buen día|buenas tardes|buenas noches|hey|que tal|qué tal|saludos)$/.test(q)) {
      saludo();
      return;
    }
    if (/^(gracias|muchas gracias|genial|perfecto|excelente|buenisimo|buenísimo)$/.test(q)) {
      responder('¡Con gusto! Aquí estoy cuando me necesites.', { voz: '¡Con gusto! Aquí estoy cuando me necesites.', acciones: [{ label: 'Ver todas las guías', onClick: mostrarTodasMisiones }] });
      return;
    }

    // --- IA ---
    const datosIA = await consultarIA(original, historialPrevio);
    if (!datosIA) fallbackLocal(q);
  }

  // ---------------------------------------------------------------
  // Guía con spotlight
  // ---------------------------------------------------------------
  const clamp = (valor, minimo, maximo) => Math.max(minimo, Math.min(maximo, valor));

  function escaparHTML(valor) {
    return String(valor == null ? '' : valor).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function silenciarVoz(silenciado) {
    S.voz.silenciado = !!silenciado;
    if (S.perfil) { S.perfil.silenciado = S.voz.silenciado; guardarPerfil(); }
    if (S.voz.silenciado) detenerHabla();
    else hablar('Voz activada.', { breve: true });
    actualizarUIvoz();
    const boton = el('aqgToggleVoz');
    if (boton) boton.classList.toggle('aqg-on', !S.voz.silenciado);
    toast(S.voz.silenciado ? 'Voz silenciada. Puedes seguir leyendo en el chat.' : 'Voz activada.');
  }

  async function irAPantalla(screen) {
    const meta = PANTALLAS[screen];
    if (!meta) return false;
    if (!puede(meta.perm)) {
      toast(`Tu cuenta no tiene permiso para ${meta.label}.`);
      return false;
    }
    if (pantallaActual() === screen) {
      registrarPantalla(screen);
      return true;
    }
    if (typeof switchScreen !== 'function') {
      toast('No pude navegar en este momento.');
      return false;
    }
    const navs = $$('.nav-item').filter(n => (n.getAttribute('onclick') || '').includes(`'${screen}'`));
    let nav = navs.find(elementoVisible);
    if (!nav) {
      const sidebar = el('sidebar');
      if (sidebar?.classList.contains('collapsed')) {
        sidebar.classList.remove('collapsed');
        try { localStorage.setItem('sidebarCollapsed', '0'); } catch (_) { /* silencio */ }
        await esperar(180);
        nav = navs.find(elementoVisible);
      }
    }
    try {
      await switchScreen(screen, nav || navs[0] || null);
    } catch (error) {
      console.warn('[Jarvis] No se pudo cambiar de pantalla:', error);
      toast('No pude abrir esa sección. Intenta tocarla directamente.');
      return false;
    }
    const activa = await esperarElemento(`#screen-${screen}.active`, 5000);
    if (!activa) {
      toast('La sección está cargando. Intenta de nuevo en un momento.');
      return false;
    }
    registrarPantalla(screen);
    return true;
  }

  function actualizarPildora(mision, indice, total) {
    const txt = el('aqgSpotPillTxt');
    if (txt) txt.innerHTML = `${escaparHTML(mision.titulo)} <span class="aqg-pill-progress">· ${indice + 1}/${total}</span>`;
  }

  function marcarPista(texto) {
    const nodo = el('aqgSpotHintTxt');
    if (nodo) nodo.textContent = texto;
  }

  function renderPaso(mision, paso, indice) {
    const card = el('aqgSpotCard');
    if (!card) return;
    const total = mision.pasos.length;
    const barras = Array.from({ length: total }, (_, i) => {
      const clase = i < indice ? 'aqg-hecho' : i === indice ? 'aqg-actual' : '';
      return `<i class="${clase}"></i>`;
    }).join('');
    const ultimo = indice === total - 1;
    card.style.maxHeight = 'min(58vh, 430px)';
    card.innerHTML = `
      <div class="aqg-paso-barra" aria-hidden="true">${barras}</div>
      <div class="aqg-kicker"><span>Paso ${indice + 1} de ${total}</span><span class="aqg-paso-de">${escaparHTML(mision.titulo)}</span></div>
      <h4><i class="fa-solid ${mision.icono}" aria-hidden="true"></i> ${escaparHTML(paso.titulo)}</h4>
      <p>${escaparHTML(paso.texto)}</p>
      <div class="aqg-hint"><i class="fa-solid fa-location-dot" aria-hidden="true"></i><span id="aqgSpotHintTxt">${escaparHTML(paso.pista || 'Toca el elemento resaltado.')}</span></div>
      <div class="aqg-actions">
        <button type="button" class="aqg-btn-atras" id="aqgPasoAtras" ${indice === 0 ? 'disabled' : ''} aria-label="Paso anterior"><i class="fa-solid fa-arrow-left"></i></button>
        ${paso.accion === 'click' ? '<button type="button" class="aqg-btn-hacer" id="aqgPasoHacer"><i class="fa-solid fa-hand-pointer" aria-hidden="true"></i> Hacerlo por mí</button>' : ''}
        <button type="button" class="aqg-btn-siguiente" id="aqgPasoSiguiente">${ultimo ? 'Terminar' : 'Siguiente'} <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></button>
        <button type="button" class="aqg-btn-salir" id="aqgPasoSalir">Salir</button>
      </div>
    `;
    const atras = el('aqgPasoAtras');
    if (atras && indice > 0) atras.addEventListener('click', retrocederPaso);
    const hacer = el('aqgPasoHacer');
    if (hacer) hacer.addEventListener('click', hacerloPorMi);
    el('aqgPasoSiguiente')?.addEventListener('click', () => {
      if (ultimo) finalizarMision();
      else avanzarPaso();
    });
    el('aqgPasoSalir')?.addEventListener('click', () => salirMision(true));
  }

  function mostrarSpot() {
    const spot = el('aqgSpot');
    if (!spot) return;
    spot.classList.add('aqg-on');
    spot.classList.remove('aqg-en-modal');
    el('aqgCallout')?.classList.remove('aqg-on');
    el('aqgFab')?.classList.remove('aqg-tiene-novedad');
    const ring = el('aqgSpotRing');
    const badge = el('aqgSpotBadge');
    if (ring) ring.hidden = true;
    if (badge) badge.hidden = true;
    $$('#aqgSpot .aqg-spot-bg').forEach(bg => {
      bg.style.top = '0px';
      bg.style.left = '0px';
      bg.style.width = '0px';
      bg.style.height = '0px';
    });
  }

  async function iniciarMision(id, opciones = {}) {
    crearUI();
    const mision = misionPorId(id);
    if (!mision) return;
    if (!puedeMision(mision)) {
      toast('Tu cuenta no tiene permiso para esa guía.');
      return;
    }
    if (!S.perfil) S.perfil = cargarPerfil();
    const overlayTutorial = el('tutorial-overlay');
    if (overlayTutorial && overlayTutorial.style.display === 'block' && typeof cerrarTutorial === 'function') {
      try { cerrarTutorial(); } catch (_) { /* silencio */ }
    }
    detenerHabla();
    detenerEscucha();
    S.voz.pausaManual = false;
    S.mision = { id, paso: Math.max(0, Math.min(Number(opciones.paso) || 0, mision.pasos.length - 1)) };
    S.misionUI = { target: null, final: false, timer: null, misionId: id };
    S.perfil.enCurso = { id, paso: S.mision.paso, fecha: new Date().toISOString() };
    guardarPerfil();
    if (S.abierto) cerrarPanel();
    mostrarSpot();
    if (!S.voz.manosLibres) estado('Guía activa. Toca Siguiente o di «siguiente».');
    await mostrarPaso(S.mision.paso);
    S.ultimaActividad = Date.now();
  }

  async function mostrarPaso(indice) {
    const m = S.mision;
    if (!m) return;
    const mision = misionPorId(m.id);
    if (!mision) return;
    const total = mision.pasos.length;
    if (indice < 0) indice = 0;
    if (indice >= total) { finalizarMision(); return; }
    m.paso = indice;
    S.misionUI.final = false;
    S.misionUI.target = null;
    const paso = mision.pasos[indice];
    if (S.perfil) {
      S.perfil.enCurso = { id: m.id, paso: indice, fecha: new Date().toISOString() };
      guardarPerfil();
    }
    mostrarSpot();
    actualizarPildora(mision, indice, total);
    renderPaso(mision, paso, indice);
    posicionarSpot(null);
    estado(`Guía: ${mision.titulo} · paso ${indice + 1}/${total}`);

    const tienePantallaPropia = Object.prototype.hasOwnProperty.call(paso, 'pantalla');
    const pantallaDestino = tienePantallaPropia ? paso.pantalla : mision.pantalla;
    if (pantallaDestino && !puede(PANTALLAS[pantallaDestino]?.perm)) {
      // El recorrido general puede incluir secciones que esta cuenta no ve.
      // Las saltamos en lugar de dejar a la persona atascada.
      if (indice + 1 < total) {
        await mostrarPaso(indice + 1);
      } else {
        finalizarMision();
      }
      return;
    }
    if (pantallaDestino && pantallaActual() !== pantallaDestino) {
      const abierta = await irAPantalla(pantallaDestino);
      if (!abierta) marcarPista('No pude abrir esa sección. Si tu cuenta no tiene permiso, puedes salir de la guía.');
    }

    const target = await esperarElemento(paso.selector, pantallaDestino ? 4500 : 3000);
    if (target) {
      S.misionUI.target = target;
      try { target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' }); } catch (_) { /* silencio */ }
      await esperar(430);
      if (!S.mision || S.mision.paso !== indice) return;
      posicionarSpot(target);
      clearTimeout(S.misionUI.timer);
      S.misionUI.timer = setTimeout(() => {
        if (S.mision && S.mision.paso === indice) posicionarSpot(target);
      }, 900);
    } else {
      posicionarSpot(null);
      marcarPista('No encontré ese elemento en tu pantalla. Puede que tu cuenta no tenga permiso o falte cargar; toca «Siguiente» para continuar.');
    }
    hablar(`${paso.titulo}. ${paso.texto}`, { breve: true });
  }

  function setRect(nodo, top, left, width, height) {
    if (!nodo) return;
    nodo.style.top = `${Math.max(0, Math.round(top))}px`;
    nodo.style.left = `${Math.max(0, Math.round(left))}px`;
    nodo.style.width = `${Math.max(0, Math.round(width))}px`;
    nodo.style.height = `${Math.max(0, Math.round(height))}px`;
  }

  function posicionarSpot(target) {
    const spot = el('aqgSpot');
    const card = el('aqgSpotCard');
    if (!spot?.classList.contains('aqg-on') || !card) return;
    if (S.misionUI.final) { posicionarFinal(); return; }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const fondos = $$('#aqgSpot .aqg-spot-bg');
    const porPos = {};
    for (const fondo of fondos) porPos[fondo.dataset.pos] = fondo;
    const ring = el('aqgSpotRing');
    const badge = el('aqgSpotBadge');
    const ancho = Math.min(400, vw - 22);
    card.style.width = `${ancho}px`;
    card.style.right = 'auto';

    const modalAbierto = (nodo) => {
      const modal = nodo?.closest?.('.modal-overlay');
      return !!modal && window.getComputedStyle(modal).display !== 'none';
    };
    const enModal = !!(target && modalAbierto(target));
    spot.classList.toggle('aqg-en-modal', enModal);

    if (!target) {
      if (ring) ring.hidden = true;
      if (badge) badge.hidden = true;
      setRect(porPos.top, 0, 0, vw, vh);
      setRect(porPos.bottom, 0, 0, 0, 0);
      setRect(porPos.left, 0, 0, 0, 0);
      setRect(porPos.right, 0, 0, 0, 0);
      const alto = Math.min(card.offsetHeight || 240, vh * 0.58);
      card.style.left = `${Math.round((vw - ancho) / 2)}px`;
      card.style.top = `${Math.round(Math.max(60, Math.min(vh * 0.18, vh - alto - 18)))}px`;
      card.style.bottom = 'auto';
      return;
    }
    const rect = target.getBoundingClientRect();
    if (!rect.width || !rect.height) {
      posicionarSpot(null);
      return;
    }
    const margen = 6;
    const ringLeft = clamp(rect.left - margen, 2, vw - 10);
    const ringTop = clamp(rect.top - margen, 2, vh - 10);
    const ringRight = clamp(rect.right + margen, 2, vw - 2);
    const ringBottomOriginal = clamp(rect.bottom + margen, 2, vh - 2);
    const ringW = Math.max(4, ringRight - ringLeft);
    // Si el elemento es más alto que la pantalla (un formulario largo),
    // resaltamos una banda superior y dejamos la tarjeta dentro del viewport.
    const ringH = Math.max(4, Math.min(ringBottomOriginal - ringTop, vh * 0.52));
    const ringBottom = ringTop + ringH;

    if (ring) {
      ring.hidden = false;
      ring.style.left = `${ringLeft}px`;
      ring.style.top = `${ringTop}px`;
      ring.style.width = `${ringW}px`;
      ring.style.height = `${ringH}px`;
      const radio = window.getComputedStyle(target).borderRadius;
      if (radio && radio !== '0px') ring.style.borderRadius = radio;
    }
    if (badge) {
      badge.hidden = false;
      badge.textContent = String((S.mision?.paso || 0) + 1);
      badge.style.left = `${clamp(ringLeft - 8, 4, vw - 30)}px`;
      badge.style.top = `${clamp(ringTop - 15, 4, vh - 30)}px`;
    }

    if (enModal) {
      // Dentro de un modal dejamos que el propio modal de la app sea el fondo:
      // así la persona ve y usa el formulario completo, y Jarvis solo resalta.
      setRect(porPos.top, 0, 0, 0, 0);
      setRect(porPos.bottom, 0, 0, 0, 0);
      setRect(porPos.left, 0, 0, 0, 0);
      setRect(porPos.right, 0, 0, 0, 0);
    } else {
      setRect(porPos.top, 0, 0, vw, ringTop);
      setRect(porPos.bottom, ringBottom, 0, vw, vh - ringBottom);
      setRect(porPos.left, ringTop, 0, ringLeft, ringH);
      setRect(porPos.right, ringTop, ringRight, vw - ringRight, ringH);
    }

    const alto = Math.min(card.offsetHeight || 230, vh * 0.58);
    const abajo = vh - ringBottom - 18;
    const arriba = ringTop - 18 - 54;
    let top;
    if (abajo >= alto + 10) top = ringBottom + 12;
    else if (arriba >= alto + 10) top = ringTop - alto - 12;
    else if (ringTop > vh * 0.52) top = 58;
    else top = vh - alto - 16;
    top = clamp(top, 54, Math.max(54, vh - alto - 12));
    const left = clamp(ringLeft + ringW / 2 - ancho / 2, 11, Math.max(11, vw - ancho - 11));
    card.style.top = `${Math.round(top)}px`;
    card.style.left = `${Math.round(left)}px`;
    card.style.bottom = 'auto';
  }

  function posicionarFinal() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    el('aqgSpot')?.classList.remove('aqg-en-modal');
    const card = el('aqgSpotCard');
    if (!card) return;
    const ancho = Math.min(400, vw - 22);
    card.style.width = `${ancho}px`;
    card.style.right = 'auto';
    const alto = Math.min(card.offsetHeight || 300, vh * 0.72);
    card.style.left = `${Math.round((vw - ancho) / 2)}px`;
    card.style.top = `${Math.round(Math.max(56, (vh - alto) / 2 - 10))}px`;
    card.style.bottom = 'auto';
    const ring = el('aqgSpotRing');
    const badge = el('aqgSpotBadge');
    if (ring) ring.hidden = true;
    if (badge) badge.hidden = true;
    const fondos = $$('#aqgSpot .aqg-spot-bg');
    const porPos = {};
    for (const fondo of fondos) porPos[fondo.dataset.pos] = fondo;
    setRect(porPos.top, 0, 0, vw, vh);
    setRect(porPos.bottom, 0, 0, 0, 0);
    setRect(porPos.left, 0, 0, 0, 0);
    setRect(porPos.right, 0, 0, 0, 0);
  }

  function lanzarConfeti(card) {
    if (!card) return;
    const colores = ['#fbbf24', '#38bdf8', '#34d399', '#f472b6', '#a78bfa', '#fb923c'];
    for (let i = 0; i < 16; i += 1) {
      const pieza = document.createElement('span');
      pieza.className = 'aqg-confetti';
      pieza.style.left = `${20 + Math.random() * 60}%`;
      pieza.style.top = `${20 + Math.random() * 20}%`;
      pieza.style.background = colores[i % colores.length];
      pieza.style.setProperty('--aqg-x', `${(Math.random() - 0.5) * 220}px`);
      pieza.style.setProperty('--aqg-y', `${80 + Math.random() * 140}px`);
      pieza.style.setProperty('--aqg-r', `${Math.random() * 720 - 360}deg`);
      pieza.style.animationDelay = `${Math.random() * 0.25}s`;
      card.appendChild(pieza);
      setTimeout(() => pieza.remove(), 1900);
    }
  }

  function finalizarMision() {
    const id = S.mision?.id || S.misionUI.misionId;
    const mision = misionPorId(id);
    if (!mision) { cerrarSpot(); return; }
    if (S.perfil) {
      const previa = S.perfil.misiones[id] || { veces: 0 };
      S.perfil.misiones[id] = { fecha: new Date().toISOString(), veces: Number(previa.veces || 0) + 1 };
      S.perfil.enCurso = null;
      guardarPerfil();
    }
    S.misionUI.final = true;
    S.misionUI.misionId = id;
    S.mision = null;
    el('aqgSpot')?.classList.add('aqg-on');
    const pill = el('aqgSpotPillTxt');
    if (pill) pill.innerHTML = `Guía completada <span class="aqg-pill-progress">· ${escaparHTML(mision.titulo)}</span>`;
    const card = el('aqgSpotCard');
    if (!card) return;
    card.innerHTML = `
      <div class="aqg-final">
        <div class="aqg-medalla" aria-hidden="true"><i class="fa-solid fa-check"></i></div>
        <div class="aqg-kicker" style="justify-content:center;"><span>¡Misión cumplida!</span></div>
        <h4>${escaparHTML(mision.titulo)}</h4>
        <p>Ya conoces el camino. Puedes repetir la guía o elegir otra operación. Tu familiaridad subió a <strong>${familiaridad()}%</strong>.</p>
        <div class="aqg-actions">
          <button type="button" class="aqg-btn-siguiente" id="aqgFinalOtra">Ver otras guías <i class="fa-solid fa-arrow-right"></i></button>
          <button type="button" class="aqg-btn-hacer" id="aqgFinalRepetir"><i class="fa-solid fa-rotate"></i> Repetir</button>
          <button type="button" class="aqg-btn-salir" id="aqgFinalCerrar">Cerrar</button>
        </div>
      </div>
    `;
    lanzarConfeti(card);
    posicionarFinal();
    el('aqgFinalOtra')?.addEventListener('click', () => {
      cerrarSpot();
      abrirPanel();
      setTimeout(mostrarTodasMisiones, 380);
    });
    el('aqgFinalRepetir')?.addEventListener('click', () => {
      cerrarSpot();
      setTimeout(() => iniciarMision(id), 180);
    });
    el('aqgFinalCerrar')?.addEventListener('click', () => {
      cerrarSpot();
      toast('¡Bien hecho! Toca Jarvis cuando quieras seguir.');
    });
    agregarMensaje(`✅ Completaste la guía **${mision.titulo}**. Tu familiaridad con AquaPanel subió a ${familiaridad()}%.`, 'bot', {
      acciones: [
        { label: 'Ver otras guías', primary: true, onClick: mostrarTodasMisiones },
        { label: 'Repetir esta guía', mision: id },
      ],
    });
    pintarNivel();
    actualizarRapidas();
    hablar(`¡Listo! Completaste ${mision.titulo}. Tu familiaridad subió a ${familiaridad()} por ciento.`, { breve: true });
  }

  function cerrarSpot() {
    const spot = el('aqgSpot');
    spot?.classList.remove('aqg-on', 'aqg-en-modal');
    const card = el('aqgSpotCard');
    if (card) card.innerHTML = '';
    const ring = el('aqgSpotRing');
    const badge = el('aqgSpotBadge');
    if (ring) ring.hidden = true;
    if (badge) badge.hidden = true;
    $$('#aqgSpot .aqg-spot-bg').forEach(bg => {
      bg.style.width = '0px';
      bg.style.height = '0px';
    });
    clearTimeout(S.misionUI.timer);
    S.mision = null;
    S.misionUI = { target: null, final: false, timer: null, misionId: null };
    detenerHabla();
    detenerEscucha();
    estado('Listo. Toca el micrófono o escribe.');
  }

  function salirMision(abrirAlCerrar = false) {
    const id = S.mision?.id || S.misionUI.misionId;
    const mision = misionPorId(id);
    if (S.misionUI.final) {
      cerrarSpot();
      return;
    }
    if (S.mision && mision && S.perfil) {
      S.perfil.enCurso = { id, paso: S.mision.paso, fecha: new Date().toISOString() };
      guardarPerfil();
    }
    const pausada = mision && S.mision ? `Pausamos «${mision.titulo}» en el paso ${S.mision.paso + 1}.` : 'Guía cerrada.';
    cerrarSpot();
    toast(`${pausada} Toca Jarvis para continuar.`);
    if (abrirAlCerrar) setTimeout(() => abrirPanel(), 260);
  }

  function avanzarPaso() {
    if (!S.mision) return;
    const mision = misionPorId(S.mision.id);
    if (!mision) return;
    if (S.mision.paso + 1 >= mision.pasos.length) finalizarMision();
    else mostrarPaso(S.mision.paso + 1);
  }

  function retrocederPaso() {
    if (!S.mision || S.mision.paso <= 0) return;
    mostrarPaso(S.mision.paso - 1);
  }

  function hacerloPorMi() {
    const target = S.misionUI.target;
    if (!target) { toast('No encontré el elemento para hacerlo por ti.'); return; }
    try { target.click(); } catch (error) {
      console.warn('[Jarvis] No se pudo hacer clic:', error);
      toast('No pude tocar ese elemento. Hazlo tú y toca Siguiente.');
      return;
    }
    setTimeout(() => { if (S.mision) avanzarPaso(); }, 700);
  }

  function continuarMision() {
    const enCurso = S.perfil?.enCurso;
    const mision = misionPorId(enCurso?.id);
    if (!mision) {
      S.perfil.enCurso = null;
      guardarPerfil();
      toast('No hay una guía pausada.');
      return;
    }
    iniciarMision(mision.id, { paso: Number(enCurso.paso) || 0 });
  }

  // ---------------------------------------------------------------
  // Onboarding y llamada proactiva
  // ---------------------------------------------------------------
  let calloutTimer = null;

  function mostrarCallout(tipo = 'bienvenida') {
    if (S.abierto || S.mision || el('aqgSpot')?.classList.contains('aqg-on')) return;
    const caja = el('aqgCallout');
    if (!caja) return;
    S.calloutTipo = tipo;
    if (S.perfil) { S.perfil.calloutVisto = true; guardarPerfil(); }
    const titulo = el('aqgCalloutTitle');
    const texto = el('aqgCalloutText');
    const si = el('aqgCalloutSi');
    const no = el('aqgCalloutNo');
    if (tipo === 'reanudar') {
      const enCurso = S.perfil?.enCurso;
      const mision = misionPorId(enCurso?.id);
      if (!mision) { return; }
      if (titulo) titulo.textContent = 'Seguimos donde quedamos';
      if (texto) texto.textContent = `Quedamos en el paso ${Number(enCurso.paso) + 1} de «${mision.titulo}». ¿Continuamos?`;
      if (si) si.textContent = 'Continuar';
      if (no) no.textContent = 'Luego';
    } else {
      if (titulo) titulo.textContent = 'Jarvis · Aqua Guía';
      if (texto) texto.textContent = '¿Quieres que te muestre cómo usar el panel? Te guío en 2 minutos y te marco dónde tocar.';
      if (si) si.textContent = 'Sí, guíame';
      if (no) no.textContent = 'Ahora no';
    }
    caja.classList.add('aqg-on');
    clearTimeout(calloutTimer);
    calloutTimer = setTimeout(() => caja.classList.remove('aqg-on'), 24000);
  }

  function ocultarCallout() {
    el('aqgCallout')?.classList.remove('aqg-on');
    clearTimeout(calloutTimer);
  }

  // ---------------------------------------------------------------
  // Arranque del asistente
  // ---------------------------------------------------------------
  function aqJarvisStart() {
    crearUI();
    const perfil = obtenerPerfilActual();
    const gate = el('aqGate');
    const forzado = typeof aqEnforced !== 'undefined' ? !!aqEnforced : false;
    const permitido = !!perfil?.activo
      && (perfil.rol === 'propietario' || forzado)
      && (!gate || gate.style.display === 'none');
    const fab = el('aqgFab');
    if (!permitido) {
      if (fab) fab.hidden = true;
      cerrarPanel();
      cerrarSpot();
      return;
    }
    if (fab) fab.hidden = false;
    if (S.iniciado) {
      pintarNivel();
      actualizarSub();
      actualizarRapidas();
      pintarIA();
      return;
    }
    S.iniciado = true;
    S.perfil = cargarPerfil();
    S.voz.silenciado = !!S.perfil.silenciado;
    S.voz.manosLibres = !!S.perfil.manosLibres;
    actualizarUIvoz();
    el('aqgToggleVoz')?.classList.toggle('aqg-on', !S.voz.silenciado);
    el('aqgToggleManos')?.classList.toggle('aqg-on', S.voz.manosLibres);
    S.historial = [];
    el('aqgLog').innerHTML = '';
    S.perfil.visitas = Number(S.perfil.visitas || 0) + 1;
    S.perfil.ultimaVisita = new Date().toISOString();
    guardarPerfil();
    S.ultimaPantalla = pantallaActual();
    registrarPantalla(S.ultimaPantalla);
    pintarNivel();
    actualizarSub();
    actualizarRapidas();
    pintarIA();
    S.ultimaActividad = Date.now();

    if (S.controles.timerPantalla) clearInterval(S.controles.timerPantalla);
    S.controles.timerPantalla = setInterval(() => {
      if (!S.iniciado || !S.perfil) return;
      const actual = pantallaActual();
      if (actual !== S.ultimaPantalla) registrarPantalla(actual);
    }, 2200);

    setTimeout(() => verificarIA(), 1400);

    const vioTutorialViejo = (() => {
      try { return localStorage.getItem('aquavita_admin_tutorial_v3') === 'seen'; } catch (_) { return false; }
    })();

    if (S.perfil.enCurso && misionPorId(S.perfil.enCurso.id)) {
      fab?.classList.add('aqg-tiene-novedad');
      if (!S.perfil.calloutVisto) setTimeout(() => mostrarCallout('reanudar'), 3200);
    } else if (!S.perfil.bienvenida && !vioTutorialViejo) {
      setTimeout(() => mostrarCallout('bienvenida'), 2800);
    } else if (vioTutorialViejo && !S.perfil.bienvenida) {
      S.perfil.bienvenida = true;
      S.perfil.calloutVisto = true;
      guardarPerfil();
    }
  }

  function ocultarAsistente() {
    const fab = el('aqgFab');
    if (fab) fab.hidden = true;
    cerrarPanel();
    cerrarSpot();
    ocultarCallout();
    if (S.controles.timerPantalla) clearInterval(S.controles.timerPantalla);
    S.controles.timerPantalla = null;
    S.iniciado = false;
    S.perfil = null;
    S.historial = [];
  }

  // ---------------------------------------------------------------
  // Eventos de la interfaz
  // ---------------------------------------------------------------
  function enviarTexto() {
    const input = el('aqgInput');
    const texto = String(input?.value || '').trim();
    if (input) input.value = '';
    if (!texto) return;
    procesar(texto);
  }

  function enlazarUI() {
    el('aqgFab')?.addEventListener('click', () => {
      if (S.abierto) cerrarPanel();
      else abrirPanel();
    });
    el('aqgClose')?.addEventListener('click', cerrarPanel);
    el('aqgMute')?.addEventListener('click', () => silenciarVoz(!S.voz.silenciado));
    el('aqgSettings')?.addEventListener('click', () => toggleAjustes());
    el('aqgAjustesCerrar')?.addEventListener('click', () => toggleAjustes(false));
    el('aqgToggleVoz')?.addEventListener('click', () => silenciarVoz(!S.voz.silenciado));
    el('aqgToggleManos')?.addEventListener('click', alternarManosLibres);
    el('aqgProbarIA')?.addEventListener('click', probarIA);
    el('aqgIaTag')?.addEventListener('click', () => {
      toggleAjustes(true);
      verificarIA(true).catch(() => {});
    });

    el('aqgRepetirTour')?.addEventListener('click', () => {
      toggleAjustes(false);
      cerrarPanel();
      setTimeout(() => iniciarMision('tour'), 220);
    });
    el('aqgTourClasico')?.addEventListener('click', () => {
      toggleAjustes(false);
      cerrarPanel();
      if (typeof iniciarTutorial === 'function') {
        setTimeout(() => {
          try { iniciarTutorial(true); } catch (error) { console.warn('[Jarvis] Tutorial clásico:', error); }
        }, 220);
      } else {
        toast('El tutorial clásico no está disponible.');
      }
    });
    el('aqgResetProgreso')?.addEventListener('click', () => {
      if (!window.confirm('¿Borrar tu progreso de familiaridad y las guías completadas?')) return;
      try { localStorage.removeItem(clavePerfil()); } catch (_) { /* silencio */ }
      S.perfil = perfilInicial();
      guardarPerfil();
      S.historial = [];
      const log = el('aqgLog');
      if (log) log.innerHTML = '';
      pintarNivel();
      actualizarRapidas();
      mostrarBienvenida();
      toast('Progreso borrado. Empezamos de nuevo.');
    });
    el('aqgCerrarSesionGuia')?.addEventListener('click', () => {
      toggleAjustes(false);
      cerrarPanel();
    });
    el('aqgVerMisiones')?.addEventListener('click', mostrarTodasMisiones);
    el('aqgSend')?.addEventListener('click', enviarTexto);
    el('aqgInput')?.addEventListener('keydown', evento => {
      if (evento.key === 'Enter') { evento.preventDefault(); enviarTexto(); }
    });
    el('aqgMic')?.addEventListener('click', () => {
      if (!reconocimientoDisponible()) {
        toast('Tu navegador no permite micrófono. Escribe tu pregunta abajo.');
        el('aqgInput')?.focus();
        return;
      }
      if (S.escuchando) {
        S.voz.pausaManual = true;
        detenerEscucha();
      } else {
        S.voz.pausaManual = false;
        iniciarEscucha();
      }
    });
    el('aqgSpotPillSalir')?.addEventListener('click', () => salirMision(true));

    el('aqgCalloutSi')?.addEventListener('click', () => {
      const tipo = S.calloutTipo;
      ocultarCallout();
      if (tipo === 'reanudar') {
        continuarMision();
      } else {
        if (S.perfil) { S.perfil.bienvenida = true; S.perfil.calloutVisto = true; guardarPerfil(); }
        iniciarMision('tour');
      }
    });
    el('aqgCalloutNo')?.addEventListener('click', () => {
      const tipo = S.calloutTipo;
      ocultarCallout();
      if (tipo === 'reanudar') {
        if (S.perfil) { S.perfil.enCurso = null; guardarPerfil(); }
        toast('Guía pausada descartada. Toca Jarvis cuando quieras.');
      } else {
        if (S.perfil) { S.perfil.bienvenida = true; S.perfil.calloutVisto = true; guardarPerfil(); }
        toast('Cuando quieras, toca Jarvis y te guío.');
      }
    });

    document.addEventListener('click', evento => {
      if (evento.target.closest('.nav-item')) {
        setTimeout(() => {
          if (S.iniciado) registrarPantalla(pantallaActual());
        }, 180);
      }
    }, true);

    document.addEventListener('keydown', evento => {
      if (evento.key === 'Escape') {
        if (el('aqgSpot')?.classList.contains('aqg-on')) {
          if (S.misionUI.final) cerrarSpot();
          else salirMision(true);
        } else if (el('aqgAjustes')?.classList.contains('aqg-open')) {
          toggleAjustes(false);
        } else if (S.abierto) {
          cerrarPanel();
        }
      }
      if (evento.altKey && (evento.key === 'j' || evento.key === 'J')) {
        evento.preventDefault();
        if (S.abierto) cerrarPanel(); else abrirPanel();
      }
    });

    let rafReposicion = null;
    const reposicionar = () => {
      if (!S.mision || S.misionUI.final) return;
      if (rafReposicion) return;
      rafReposicion = requestAnimationFrame(() => {
        rafReposicion = null;
        posicionarSpot(S.misionUI.target);
      });
    };
    window.addEventListener('resize', reposicionar);
    window.addEventListener('scroll', reposicionar, { passive: true, capture: true });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) detenerHabla();
      else if (S.voz.manosLibres && (S.abierto || S.mision)) reanudarEscuchaSiAplica();
    });

    window.addEventListener('beforeunload', () => {
      if (S.perfil) guardarPerfil();
    });

    const sb = clienteSupabase();
    if (sb?.auth?.onAuthStateChange) {
      try {
        sb.auth.onAuthStateChange(evento => {
          if (evento === 'SIGNED_OUT') ocultarAsistente();
          else if (evento === 'SIGNED_IN') setTimeout(() => aqJarvisStart(), 500);
        });
      } catch (_) { /* silencio */ }
    }
  }

  function init() {
    if (S.listo) return;
    S.listo = true;
    crearUI();
    enlazarUI();
    cargarVoces();
    if ('speechSynthesis' in window) {
      try { window.speechSynthesis.addEventListener('voiceschanged', cargarVoces); } catch (_) {
        window.speechSynthesis.onvoiceschanged = cargarVoces;
      }
    }
    S.ultimaActividad = Date.now();
    if (obtenerPerfilActual()) aqJarvisStart();
    console.info(`[Jarvis] Aqua Guía ${VERSION} listo. Función IA: ${FUNCION_IA}.`);
  }

  // ---------------------------------------------------------------
  // API pública (compatibilidad con el Jarvis anterior)
  // ---------------------------------------------------------------
  window.aqJarvisStart = aqJarvisStart;
  window.aqJarvisPreguntar = texto => {
    abrirPanel();
    setTimeout(() => procesar(texto), 280);
  };
  window.aqJarvisEnviarWhatsApp = () => {
    if (!S.ultimaRespuesta) { toast('Todavía no hay una respuesta para compartir.'); return; }
    window.open(`https://wa.me/?text=${encodeURIComponent(`Jarvis · Aqua Vita\n\n${S.ultimaRespuesta}`)}`, '_blank');
  };
  window.aqGuiaAbrir = modo => {
    if (!S.iniciado) {
      toast('Inicia sesión para usar a Jarvis.');
      return;
    }
    if (modo === 'tour' || modo === 'recorrido') { iniciarMision('tour'); return; }
    abrirPanel(modo === 'ajustes' ? 'ajustes' : 'chat');
  };
  window.aqGuiaMision = iniciarMision;
  window.aqGuiaProbarIA = probarIA;
  window.aqGuiaBienvenida = () => {
    if (!S.iniciado) return;
    abrirPanel();
    if (!el('aqgLog')?.children.length) mostrarBienvenida();
  };
  window.aqGuiaDiagnostico = async () => {
    try {
      const salud = await invokeIA({ action: 'health' });
      const ping = await invokeIA({ action: 'ping' });
      console.info('[Jarvis] Diagnóstico agua-ia', { salud, ping });
      console.table({
        funcion: FUNCION_IA,
        clave: salud?.keyConfigured ? `sí (${salud.keySource})` : 'no',
        modelo: ping?.model || salud?.model || '—',
        ping: ping?.success ? `OK · ${ping.latencyMs} ms` : `falló (${ping?.code || 'sin respuesta'})`,
      });
      return { salud, ping };
    } catch (error) {
      console.error('[Jarvis] Diagnóstico falló:', error);
      return { success: false, error: error?.message || String(error) };
    }
  };
  window.__aqGuia = {
    version: VERSION,
    estado: S,
    PANTALLAS,
    MISIONES,
    iniciarMision,
    procesar,
    resolverDato,
    familiaridad,
    irAPantalla,
    probarIA,
    posicionarSpot,
    abrirPanel,
    cerrarPanel,
    continuarMision,
  };

  if (document.body) init();
  else document.addEventListener('DOMContentLoaded', init, { once: true });
})();
