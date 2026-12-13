// Pruebas funcionales de Jarvis · Aqua Guía con JSDOM.
// No usa navegador real: simula el DOM, Supabase y la navegación de AquaPanel.
// Ejecuta: node scripts/test-agua-guia.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const jsdomDir = process.env.JSDOM_DIR || path.join(process.env.TEMP || '/tmp', 'aqg-jsdom', 'node_modules', 'jsdom');
const { JSDOM } = require(jsdomDir);

const codigo = fs.readFileSync(path.join(raiz, 'agua-guia.js'), 'utf8');
const pantallas = ['inicio', 'productos', 'clientes', 'pedidos', 'solicitudes', 'rutas', 'fabrica', 'flota', 'mapa', 'entregas', 'prestamos', 'reportes', 'finanzas', 'gastos', 'cajachica'];
const nav = pantallas.map(id => `<div class="nav-item" onclick="switchScreen('${id}', this)"><i class="fa-solid fa-circle"></i><span>${id}</span></div>`).join('');
const screens = pantallas.map((id, i) => `<div id="screen-${id}" class="screen ${i === 0 ? 'active' : ''}"><div class="contenido-${id}"></div></div>`).join('');

const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"></head><body>
<div id="aqGate" style="display:none"></div>
<header id="aqHeader">
  <button id="aqManage" type="button">Administradores</button>
  <div id="aqTools"></div>
</header>
<aside id="sidebar"><div class="sidebar-nav">${nav}</div></aside>
<main>
  ${screens}
  <div id="screen-inicio" class="screen active">
    <div class="week-card">Semana</div>
    <div class="kpi-grid">KPIs</div>
  </div>
  <div id="screen-productos" class="screen">
    <div class="productos-catalogo-card">Catálogo</div>
    <button type="button" onclick="toggleNuevoProducto()">Nuevo Producto</button>
    <form id="form-producto"><input id="prod-nombre"><input id="prod-costo"><input id="prod-precio"><input id="prod-precio-mayorista"><input id="prod-stock"><button type="submit">Guardar Producto</button></form>
  </div>
  <div id="screen-clientes" class="screen">
    <div class="section-header"><h2>Clientes</h2></div>
    <div class="form-title">Registrar Nuevo Cliente</div>
    <form id="form-cliente">
      <input id="cli-nombre"><select id="cli-tipo-cliente"></select><input id="cli-telefono"><textarea id="cli-direccion"></textarea><select id="cli-dia"></select><select id="cli-ruta"></select>
      <button type="submit">Guardar Cliente</button>
    </form>
    <input id="buscar-cliente"><div id="directorio-clientes"><button type="button" onclick="abrirModalAbono('x')">Abonar</button></div>
  </div>
  <div id="screen-pedidos" class="screen"><form id="form-pedido"><select id="ped-cliente"></select><select id="ped-producto"></select><input id="ped-cantidad"><input id="ped-fecha"><button type="submit">Registrar Pedido</button></form></div>
  <div id="screen-flota" class="screen"><form id="form-flota"><select id="flota-chofer-select"></select><input id="flota-ruta"><select id="flota-add-producto"></select><input id="flota-add-cantidad"></div><div id="carrito-despacho"></div><button id="btn-submit-flota">Iniciar Ruta</button></form><button type="button" onclick="abrirLiquidacionSemanaModal()">Liquidar Semana</button><div id="fleet-list"></div></div>
  <div id="screen-fabrica" class="screen"><form id="form-produccion"><select id="prod-produccion-select"></select><input id="prod-produccion-cantidad"><button id="btn-submit-prod" type="submit">Ingresar</button></form></div>
  <div id="screen-reportes" class="screen"><section id="aqHistorical"><select id="aqPeriod"></select><input id="aqDate"><button id="aqLoadHistory">Consultar</button><button id="aqHistoryPDF" disabled>PDF</button></section></div>
  <div id="screen-finanzas" class="screen"><form id="form-caja"><select id="caja-tipo"></select><input id="caja-monto"><input id="caja-desc"><button id="btn-submit-caja" type="submit">Registrar</button></form></div>
  <div id="screen-prestamos" class="screen"><div class="prestamos-hero">Equipos en poder de clientes</div><button type="button" onclick="abrirModalNuevoPrestamo()">Nuevo préstamo</button><div id="prestamoModal" class="modal-overlay" style="display:none"><form id="form-prestamo"><select id="prestamo-cliente"></select><button id="btn-guardar-prestamo" type="submit">Guardar</button></form></div></div>
  <div id="screen-cajachica" class="screen"><form id="form-caja-chica-admin"><select id="cc-flota"></select><select id="cc-tipo"></select><input id="cc-monto"><button type="submit">Guardar movimiento</button></form></div>
  <div id="screen-solicitudes" class="screen"><div id="lista-solicitudes-admin"></div></div>
</main>
<nav class="bottom-nav">${nav}</nav>
<div id="tutorial-overlay" style="display:none"></div>
</body></html>`;

const dom = new JSDOM(html, { url: 'https://aquapanel.test/', runScripts: 'outside-only', pretendToBeVisual: true });
const win = dom.window;
const doc = win.document;
const esperar = ms => new Promise(resolve => setTimeout(resolve, ms));
const pendientes = [];

// ---------- Utilidades de prueba ----------
win.confirm = () => true;
win.alert = () => {};
win.open = () => ({});
win.scrollTo = () => {};
win.Element.prototype.scrollIntoView = function () {};
win.Element.prototype.getBoundingClientRect = function () {
  let nodo = this;
  while (nodo && nodo.nodeType === 1) {
    if (nodo.hidden) return { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0 };
    const estilo = String(nodo.getAttribute('style') || '');
    if (/display\s*:\s*none/i.test(estilo)) return { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0 };
    nodo = nodo.parentElement;
  }
  return { width: 120, height: 40, top: 180, left: 100, right: 220, bottom: 220, x: 100, y: 180, toJSON() { return {}; } };
};

const llamadasIA = [];
let modoChat = 'ok';
const datosPorTabla = {
  productos: [{ nombre: 'Botellón 20L', stock_actual: 2, stock_minimo: 5 }],
  inventario_fabrica: { stock_llenos: 150, stock_vacios: 40 },
  clientes: [{ nombre: 'Tienda Doña Rosa', saldo_pendiente: 120, saldo_envases_prestados: 3 }],
  flota: [{ id: 1, nombre: 'Ruta Norte', stock_actual: 40, created_at: new Date().toISOString(), choferes: { nombre: 'Juan Pérez' } }],
};

function constructorTabla(tabla) {
  const resultado = { data: datosPorTabla[tabla] ?? [], error: null };
  const promesa = Promise.resolve(resultado);
  const api = {
    select() { return api; },
    eq() { return api; },
    in() { return api; },
    gte() { return api; },
    lt() { return api; },
    or() { return api; },
    order() { return api; },
    limit() { return api; },
    maybeSingle() { return Promise.resolve(resultado); },
    then(resolve, reject) { return promesa.then(resolve, reject); },
    catch(reject) { return promesa.catch(reject); },
  };
  return api;
}

const clienteSupabaseMock = {
  functions: {
    invoke: async (nombre, opciones) => {
      const cuerpo = opciones?.body || {};
      llamadasIA.push({ nombre, cuerpo });
      if (cuerpo.action === 'health') {
        return { data: { success: true, ok: true, keyConfigured: true, model: 'openai/gpt-oss-120b', keySource: 'agua-ia' } };
      }
      if (cuerpo.action === 'ping') {
        return { data: { success: true, ok: true, model: 'openai/gpt-oss-120b', latencyMs: 42, sample: 'OK' } };
      }
      if (modoChat === 'fail') {
        return { data: { success: false, code: 'AI_ERROR', reply: 'La IA no responde.' } };
      }
      return { data: { success: true, reply: 'Te acompaño con gusto.', intent: 'charla', missionId: null, screen: null, suggestions: ['Ver el recorrido'] } };
    },
  },
  from: tabla => constructorTabla(tabla),
  auth: {
    onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; },
  },
};

win.supabaseClient = clienteSupabaseMock;
win.aqProfile = null;
win.aqEnforced = true;
win.aqScreens = Object.fromEntries(pantallas.map(id => [id, `perm.${id}`]));
win.aqCan = () => true;
win.fmtBs = valor => `Bs. ${Number(valor || 0).toFixed(2)}`;
win.aq = id => doc.getElementById(id);
win.abrirModalAbono = () => {};
win.toggleNuevoProducto = () => { doc.getElementById('prod-nombre').value = ''; };
win.abrirModalNuevoPrestamo = () => { doc.getElementById('prestamoModal').style.display = 'flex'; };
doc.querySelector('button[onclick="abrirModalNuevoPrestamo()"]')?.addEventListener('click', () => {
  doc.getElementById('prestamoModal').style.display = 'flex';
});
win.abrirLiquidacionSemanaModal = () => {};
win.switchScreen = async (nombre, nodoNav) => {
  doc.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  doc.getElementById(`screen-${nombre}`)?.classList.add('active');
  doc.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  if (nodoNav) nodoNav.classList.add('active');
  pendientes.push(nombre);
  return true;
};
win.iniciarTutorial = () => {};
win.cerrarTutorial = () => { doc.getElementById('tutorial-overlay').style.display = 'none'; };

// ---------- Cargar el módulo ----------
win.eval(codigo);
assert.ok(doc.getElementById('aqgFab'), 'El botón de Jarvis debe crearse');
assert.equal(doc.getElementById('aqgFab').hidden, true, 'El botón debe estar oculto sin sesión');
assert.ok(doc.getElementById('aqgPanel'), 'El panel debe crearse');
assert.ok(doc.getElementById('aqgSpot'), 'El spotlight debe crearse');

console.log('✔ Módulo cargado y UI creada sin sesión');

// ---------- Pruebas ----------
async function main() {
  win.aqProfile = { activo: true, rol: 'propietario', nombre: 'Salomé', usuario: 'salome' };
  win.aqJarvisStart();
  assert.equal(doc.getElementById('aqgFab').hidden, false, 'El botón debe mostrarse con sesión');
  assert.ok(doc.querySelectorAll('.aqg-quick-card').length >= 3, 'Debe haber misiones rápidas');
  console.log('✔ Login: FAB visible y misiones rápidas');

  doc.getElementById('aqgFab').click();
  await esperar(120);
  assert.ok(doc.getElementById('aqgPanel').classList.contains('aqg-open'), 'El panel debe abrirse');
  assert.ok(doc.getElementById('aqgLog').textContent.includes('Soy Jarvis'), 'Debe mostrar bienvenida');
  await esperar(1600);
  assert.equal(win.__aqGuia.estado.ia.estado, 'ok', 'La IA debe quedar conectada con el mock');
  console.log('✔ Panel abierto, bienvenida e IA conectada');

  // Misión guiada de cliente
  win.__aqGuia.cerrarPanel();
  await win.__aqGuia.iniciarMision('cliente');
  assert.ok(doc.getElementById('aqgSpot').classList.contains('aqg-on'), 'El spotlight debe abrirse');
  assert.ok(doc.getElementById('aqgSpotCard').textContent.includes('formulario de cliente'), 'Debe mostrar el primer paso');
  assert.ok(pendientes.includes('clientes'), 'Debe navegar a clientes');
  assert.equal(doc.getElementById('aqgSpotRing').hidden, false, 'Debe resaltar el elemento');

  for (let i = 0; i < 6; i += 1) {
    doc.getElementById('aqgPasoSiguiente')?.click();
    await esperar(620);
  }
  assert.ok(doc.getElementById('aqgSpotCard').textContent.includes('Misión cumplida'), 'Debe mostrar el final de la misión');
  assert.ok(win.__aqGuia.estado.perfil.misiones.cliente, 'La misión debe quedar guardada');
  console.log('✔ Misión "Registrar un cliente" completada con spotlight y progreso');

  // Salir de una misión y guardar el paso
  doc.getElementById('aqgFinalCerrar')?.click();
  await esperar(50);
  await win.__aqGuia.iniciarMision('ruta', { paso: 2 });
  doc.getElementById('aqgPasoSalir')?.click();
  await esperar(420);
  assert.ok(win.__aqGuia.estado.perfil.enCurso, 'Debe guardar la guía pausada');
  assert.ok(doc.getElementById('aqgPanel').classList.contains('aqg-open'), 'Debe abrir el panel al salir');
  console.log('✔ Salir de una guía guarda el paso y abre el panel');

  // Navegación por voz/texto
  pendientes.length = 0;
  await win.__aqGuia.procesar('abre reportes');
  await esperar(1200);
  assert.ok(pendientes.includes('reportes'), 'Debe navegar a reportes');
  assert.equal(doc.getElementById('screen-reportes').classList.contains('active'), true, 'Reportes debe quedar activo');
  console.log('✔ Intención de navegación "abre reportes"');

  // Datos reales (sin IA)
  await win.__aqGuia.procesar('stock bajo');
  await esperar(500);
  assert.ok(doc.getElementById('aqgLog').textContent.includes('Botellón 20L'), 'Debe responder con datos de stock');
  assert.ok(!llamadasIA.some(c => c.cuerpo.action === 'chat' && c.cuerpo.message === 'stock bajo'), 'No debe consultar la IA para datos reales');
  console.log('✔ Consulta de datos reales "stock bajo" sin IA');

  // Fallback cuando la IA falla
  modoChat = 'fail';
  win.__aqGuia.estado.ia.estado = 'ok';
  win.__aqGuia.estado.ia.ultimaPrueba = 0;
  await win.__aqGuia.procesar('cuéntame algo interesante');
  await esperar(700);
  assert.ok(doc.getElementById('aqgLog').textContent.includes('No estoy seguro'), 'Debe caer en la guía local');
  console.log('✔ Fallback local cuando la IA no responde');

  // Spotlight dentro de un modal (préstamo)
  await win.__aqGuia.iniciarMision('prestamo');
  doc.getElementById('aqgPasoSiguiente')?.click();
  await esperar(650);
  doc.getElementById('aqgPasoHacer')?.click();
  await esperar(1200);
  assert.ok(doc.getElementById('aqgSpot').classList.contains('aqg-en-modal'), 'El paso en modal debe marcar aqg-en-modal');
  assert.equal(doc.getElementById('aqgSpotRing').hidden, false, 'El campo del modal debe quedar resaltado');
  doc.getElementById('aqgPasoSalir')?.click();
  await esperar(400);
  console.log('✔ Spotlight dentro de un modal de la app');

  // Probar IA
  modoChat = 'ok';
  const ping = await win.__aqGuia.probarIA();
  assert.equal(ping.success, true, 'El ping de IA debe funcionar con el mock');
  assert.equal(win.__aqGuia.estado.ia.estado, 'ok', 'La IA debe quedar en línea');
  console.log('✔ Diagnóstico/ping de IA');

  // Reset de progreso
  doc.getElementById('aqgSettings').click();
  doc.getElementById('aqgResetProgreso').click();
  await esperar(80);
  assert.equal(win.__aqGuia.estado.perfil.misiones.cliente, undefined, 'El reset debe borrar misiones');
  console.log('✔ Borrar progreso');

  console.log('\nTodas las pruebas de Aqua Guía pasaron.');
  win.close();
}

main().catch(error => {
  console.error('\nFALLO:', error);
  win.close();
  process.exitCode = 1;
});
