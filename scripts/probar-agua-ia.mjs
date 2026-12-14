// Prueba la Edge Function agua-ia ya desplegada en Supabase.
// Uso:
//   node scripts/probar-agua-ia.mjs
//   node scripts/probar-agua-ia.mjs https://<ref>.supabase.co/functions/v1/agua-ia
//   $env:SUPABASE_ANON_KEY="eyJ..."; node scripts/probar-agua-ia.mjs
//
// No imprime la anon key ni la clave de Groq.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const url = (process.argv[2] || process.env.AGUA_IA_URL || 'https://wzixsohxprcobfsmiksf.supabase.co/functions/v1/agua-ia').replace(/\/+$/, '');

function leerAnonKey() {
  if (process.env.SUPABASE_ANON_KEY) return process.env.SUPABASE_ANON_KEY.trim();
  try {
    const html = fs.readFileSync(path.join(raiz, 'index.html'), 'utf8');
    const match = /const supabaseKey\s*=\s*'([^']+)'/.exec(html);
    if (match) return match[1];
  } catch (_) { /* silencio */ }
  return '';
}

const anonKey = leerAnonKey();
if (!anonKey) {
  console.error('No se encontró la anon key. Pásala en SUPABASE_ANON_KEY.');
  process.exit(1);
}

async function pedir(cuerpo) {
  const inicio = Date.now();
  let respuesta;
  try {
    respuesta = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
      },
      body: JSON.stringify(cuerpo),
    });
  } catch (error) {
    console.error(`✖ No se pudo conectar con ${url}`);
    console.error(`  ${error.message}`);
    process.exit(1);
  }
  const texto = await respuesta.text();
  let datos = null;
  try { datos = JSON.parse(texto); } catch (_) { datos = { raw: texto.slice(0, 400) }; }
  return { estado: respuesta.status, datos, ms: Date.now() - inicio };
}

function imprimir(titulo, resultado) {
  console.log(`\n=== ${titulo} ===`);
  console.log(`HTTP ${resultado.estado} · ${resultado.ms} ms`);
  console.log(JSON.stringify(resultado.datos, null, 2));
}

console.log(`Probando: ${url}`);

let salud = await pedir({ action: 'health' });
imprimir('Salud', salud);
if (salud.estado === 404 || salud.datos?.code === 'NOT_FOUND') {
  console.warn('\nLa función todavía no aparece. Puede estar propagándose el deploy; reintentando…');
  for (let intento = 0; intento < 4; intento += 1) {
    await new Promise(resolve => setTimeout(resolve, 3000));
    const reintento = await pedir({ action: 'health' });
    imprimir(`Reintento ${intento + 1}`, reintento);
    salud = reintento;
    if (reintento.estado !== 404) break;
  }
}
if (salud.datos?.code && !salud.datos?.success) {
  console.error('\nLa función respondió con error. Revisa el deploy y los logs de Supabase.');
  process.exit(1);
}
if (salud.datos?.keyConfigured === false) {
  console.warn('\n⚠ La función está desplegada pero no detecta la clave de Groq.');
  console.warn('  Configura el secreto "agua-ia" (o AGUA_IA) en Supabase → Edge Functions → Secrets.');
}

const ping = await pedir({ action: 'ping' });
imprimir('Ping a Groq', ping);
const pingOk = !!ping.datos?.success;
if (!pingOk && !['GROQ_EMPTY', 'TIMEOUT', 'GROQ_ERROR'].includes(ping.datos?.code)) {
  console.error('\n✖ Groq no respondió. Revisa el secreto agua-ia y el modelo configurado.');
  process.exit(1);
}
if (!pingOk) {
  console.warn('\n⚠ El ping corto no devolvió texto (algunos modelos de razonamiento lo consumen).');
  console.warn('  Se validará con el chat real antes de concluir.');
}

const chat = await pedir({
  action: 'chat',
  message: 'Quiero registrar un cliente nuevo, ¿me guías?',
  context: { screen: 'inicio', rol: 'propietario', nombre: 'Prueba', familiaridad: 10 },
});
imprimir('Guía de prueba', chat);

if (!chat.datos?.success) {
  console.error('\n✖ El chat de la IA no respondió correctamente.');
  process.exit(1);
}
if (!chat.datos?.reply) {
  console.error('\n✖ La respuesta no trae texto.');
  process.exit(1);
}

console.log('\n✔ agua-ia está desplegada y Groq respondió correctamente.');
console.log(`  Modelo: ${ping.datos?.model || chat.datos.model || '—'}`);
console.log(`  Ping: ${pingOk ? 'OK' : 'sin texto en prueba corta (el chat sí respondió)'}`);
console.log(`  Guía: misión ${chat.datos.missionId || '—'} · pantalla ${chat.datos.screen || '—'}`);
