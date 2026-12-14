// Verificación de integración entre index.html, agua-guia.js y la Edge Function.
// Ejecuta: node scripts/verificar-integracion.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { PANTALLAS as PANTALLAS_SERVIDOR, MISIONES as MISIONES_SERVIDOR } from '../supabase/functions/agua-ia/handler.ts';

const require = createRequire(import.meta.url);
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const archivoHtml = process.env.AQG_HTML
  ? path.resolve(process.env.AQG_HTML)
  : path.join(raiz, 'index.html');
const carpetaHtml = path.dirname(archivoHtml);
const archivoJs = fs.existsSync(path.join(carpetaHtml, 'agua-guia.js'))
  ? path.join(carpetaHtml, 'agua-guia.js')
  : path.join(raiz, 'agua-guia.js');
const jsdomDir = process.env.JSDOM_DIR || path.join(process.env.TEMP || '/tmp', 'aqg-jsdom', 'node_modules', 'jsdom');
const { JSDOM } = require(jsdomDir);

const html = fs.readFileSync(archivoHtml, 'utf8');
const codigo = fs.readFileSync(archivoJs, 'utf8');
const dom = new JSDOM(html, { url: 'https://aquapanel.test/', runScripts: 'outside-only', pretendToBeVisual: true });
const win = dom.window;
const doc = win.document;

win.supabaseClient = {
  functions: { invoke: async () => ({ data: { success: true, keyConfigured: false } }) },
  from: () => ({}),
  auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
};
win.aqProfile = null;
win.aqEnforced = true;
win.aqCan = () => true;
win.aqScreens = {};
win.switchScreen = async () => true;
win.fmtBs = valor => `Bs. ${Number(valor || 0).toFixed(2)}`;
win.iniciarTutorial = () => {};
win.cerrarTutorial = () => {};
win.Element.prototype.scrollIntoView = function () {};
win.Element.prototype.getBoundingClientRect = function () {
  return { width: 100, height: 30, top: 100, left: 100, right: 200, bottom: 130, x: 100, y: 100, toJSON() { return {}; } };
};
win.eval(codigo);
const guia = win.__aqGuia;
assert.ok(guia, 'agua-guia.js debe exponer __aqGuia');

const errores = [];
const avisos = [];

// 1. Referencias de archivos
for (const archivo of ['agua-guia.css', 'agua-guia.js']) {
  if (!fs.existsSync(path.join(carpetaHtml, archivo))) errores.push(`Falta el archivo ${archivo} junto a ${path.basename(archivoHtml)}`);
  if (!html.includes(archivo)) errores.push(`${path.basename(archivoHtml)} no referencia ${archivo}`);
}

// 2. Restos del Jarvis anterior
for (const resto of ['aqJarvisFab', 'aqJarvisModal', 'aqJarvisVoice', 'aqJarvisStyle']) {
  if (html.includes(resto)) errores.push(`Quedó un resto del asistente anterior: ${resto}`);
}

// 3. Misiones y pantallas sincronizadas con la Edge Function
const idsServidor = new Set(MISIONES_SERVIDOR.map(m => m.id));
const idsCliente = new Set(guia.MISIONES.map(m => m.id));
for (const id of idsServidor) if (!idsCliente.has(id)) errores.push(`La misión ${id} existe en el servidor pero no en la web`);
for (const id of idsCliente) if (!idsServidor.has(id)) errores.push(`La misión ${id} existe en la web pero no en el servidor`);

const pantallasServidor = new Set(Object.keys(PANTALLAS_SERVIDOR));
const pantallasCliente = new Set(Object.keys(guia.PANTALLAS));
for (const id of pantallasServidor) if (!pantallasCliente.has(id)) errores.push(`La pantalla ${id} falta en la web`);
for (const id of pantallasCliente) if (!pantallasServidor.has(id)) errores.push(`La pantalla ${id} falta en el servidor`);

// 4. Las pantallas del catálogo deben existir como nav-item / screen
const pantallasNav = new Set();
for (const nodo of doc.querySelectorAll('.nav-item[onclick]')) {
  const match = /switchScreen\('([^']+)'/.exec(nodo.getAttribute('onclick') || '');
  if (match) pantallasNav.add(match[1]);
}
for (const id of pantallasCliente) {
  if (!pantallasNav.has(id)) errores.push(`La pantalla ${id} no tiene un nav-item navegable`);
  if (!doc.getElementById(`screen-${id}`)) errores.push(`Falta #screen-${id} en index.html`);
}
for (const id of pantallasNav) {
  if (!pantallasCliente.has(id)) errores.push(`El nav-item ${id} no está en el catálogo de la guía`);
}

// 5. Todos los selectores de las misiones deben existir en el HTML
for (const mision of guia.MISIONES) {
  for (const [indice, paso] of mision.pasos.entries()) {
    const selectores = Array.isArray(paso.selector) ? paso.selector : [paso.selector];
    for (const selector of selectores) {
      if (!selector) { errores.push(`Misión ${mision.id}, paso ${indice + 1}: selector vacío`); continue; }
      try {
        if (!doc.querySelector(selector)) errores.push(`Misión ${mision.id}, paso ${indice + 1}: no existe "${selector}"`);
      } catch (error) {
        errores.push(`Misión ${mision.id}, paso ${indice + 1}: selector inválido "${selector}" (${error.message})`);
      }
    }
  }
}

// 6. Permisos de pantalla usados por la guía
for (const [id, meta] of Object.entries(guia.PANTALLAS)) {
  if (!meta.perm) avisos.push(`La pantalla ${id} no tiene permiso definido`);
}

if (avisos.length) avisos.forEach(a => console.warn('⚠', a));
if (errores.length) {
  console.error(`\nSe encontraron ${errores.length} problema(s):`);
  errores.forEach(e => console.error(' -', e));
  win.close();
  process.exit(1);
}
console.log(`✔ Integración OK: ${idsCliente.size} misiones y ${pantallasCliente.size} pantallas sincronizadas.`);
console.log('✔ Todos los selectores de las misiones existen en index.html.');
win.close();
