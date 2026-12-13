// Pruebas de la Edge Function agua-ia sin Supabase, sin Deno y sin gastar IA.
// Ejecuta: node --test scripts/test-agua-ia.mjs
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { handler, VERSION } from '../supabase/functions/agua-ia/handler.ts';

const URL_FN = 'https://proyecto.supabase.co/functions/v1/agua-ia';
let servidorGroq;
let ultimaPeticionGroq = null;
let respuestaGroq = null;

function jsonGroq(contenido) {
  return { choices: [{ message: { content: contenido } }] };
}

before(async () => {
  servidorGroq = http.createServer((req, res) => {
    let cuerpo = '';
    req.on('data', chunk => { cuerpo += chunk; });
    req.on('end', () => {
      try { ultimaPeticionGroq = JSON.parse(cuerpo); } catch { ultimaPeticionGroq = { raw: cuerpo }; }
      const config = respuestaGroq || { status: 200, body: jsonGroq('{"reply":"OK","intent":"charla","missionId":null,"screen":null,"suggestions":[]}') };
      res.writeHead(config.status, { 'Content-Type': 'application/json' });
      res.end(typeof config.body === 'string' ? config.body : JSON.stringify(config.body));
    });
  });
  await new Promise(resolve => servidorGroq.listen(0, '127.0.0.1', resolve));
  const { port } = servidorGroq.address();
  process.env.GROQ_API_URL = `http://127.0.0.1:${port}/openai/v1/chat/completions`;
});

after(async () => {
  delete process.env['agua-ia'];
  delete process.env.AGUA_IA;
  delete process.env.GROQ_API_KEY;
  delete process.env.GROQ;
  delete process.env.GROQ_API_URL;
  delete process.env.AQG_RATE_LIMIT;
  await new Promise(resolve => servidorGroq.close(resolve));
});

beforeEach(() => {
  respuestaGroq = null;
  ultimaPeticionGroq = null;
  delete process.env['agua-ia'];
  delete process.env.AGUA_IA;
  delete process.env.GROQ_API_KEY;
  delete process.env.GROQ;
  delete process.env.AQG_RATE_LIMIT;
});

function peticion(cuerpo, opciones = {}) {
  return new Request(URL_FN, {
    method: opciones.method || 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-forwarded-for': opciones.ip || `10.0.0.${Math.floor(Math.random() * 200) + 1}`,
      Origin: 'https://apppasteleriavzla.github.io',
      ...(opciones.headers || {}),
    },
    body: opciones.method === 'GET' ? undefined : JSON.stringify(cuerpo),
  });
}

async function leer(res) {
  return { status: res.status, data: await res.json(), headers: res.headers };
}

test('GET health responde sin clave y no filtra secretos', async () => {
  const { status, data } = await leer(await handler(peticion(null, { method: 'GET' })));
  assert.equal(status, 200);
  assert.equal(data.success, true);
  assert.equal(data.keyConfigured, false);
  assert.equal(data.version, VERSION);
  assert.equal(data.model, 'openai/gpt-oss-120b');
  assert.ok(data.screens >= 14);
  assert.ok(data.missions >= 14);
  assert.equal(JSON.stringify(data).includes('test-key'), false);
});

test('OPTIONS responde 204 con CORS', async () => {
  const res = await handler(peticion(null, { method: 'OPTIONS' }));
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('access-control-allow-origin'), 'https://apppasteleriavzla.github.io');
});

test('chat sin clave devuelve NO_KEY y sugerencias locales', async () => {
  const { status, data } = await leer(await handler(peticion({ action: 'chat', message: 'hola' })));
  assert.equal(status, 200);
  assert.equal(data.success, false);
  assert.equal(data.code, 'NO_KEY');
  assert.ok(data.suggestions.length >= 1);
});

test('rechaza JSON inválido y mensajes vacíos', async () => {
  const crudo = new Request(URL_FN, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{mal' });
  const malo = await leer(await handler(crudo));
  assert.equal(malo.status, 400);
  assert.equal(malo.data.code, 'BAD_JSON');

  process.env['agua-ia'] = 'test-key';
  const vacio = await leer(await handler(peticion({ action: 'chat', message: '   ' })));
  assert.equal(vacio.status, 400);
  assert.equal(vacio.data.code, 'EMPTY_MESSAGE');
});

test('chat real (mock Groq) devuelve guía estructurada y usa el secreto agua-ia', async () => {
  process.env['agua-ia'] = 'test-key-agua-ia';
  respuestaGroq = {
    status: 200,
    body: jsonGroq(JSON.stringify({
      reply: 'Claro, te guío para registrar a tu cliente.',
      intent: 'guia',
      missionId: 'cliente',
      screen: 'clientes',
      suggestions: ['Empezar ahora', 'Ver el recorrido'],
    })),
  };

  const { status, data } = await leer(await handler(peticion({
    action: 'chat',
    message: 'quiero registrar un cliente',
    context: { screen: 'inicio', rol: 'propietario', nombre: 'Salomé', familiaridad: 20 },
    history: [{ role: 'user', content: 'hola' }, { role: 'assistant', content: 'Hola' }],
  })));

  assert.equal(status, 200);
  assert.equal(data.success, true);
  assert.equal(data.missionId, 'cliente');
  assert.equal(data.screen, 'clientes');
  assert.equal(data.intent, 'guia');
  assert.equal(data.keySource, 'agua-ia');
  assert.ok(data.latencyMs >= 0);
  assert.ok(ultimaPeticionGroq);
  assert.equal(ultimaPeticionGroq.model, 'openai/gpt-oss-120b');
  assert.ok(ultimaPeticionGroq.messages[0].content.includes('CATÁLOGO DE MISIONES'));
  assert.ok(ultimaPeticionGroq.messages.at(-1).content.includes('registrar un cliente'));
  assert.equal(ultimaPeticionGroq.response_format.type, 'json_object');
});

test('acepta JSON con bloque markdown y filtra misión/pantalla inventadas', async () => {
  process.env.AGUA_IA = 'test-key';
  respuestaGroq = {
    status: 200,
    body: jsonGroq('```json\n{"reply":"Te llevo.","intent":"guia","missionId":"hackear","screen":"inventada","suggestions":["Uno","Dos","Tres","Cuatro"]}\n```'),
  };
  const { data } = await leer(await handler(peticion({ action: 'chat', message: 'llévame' })));
  assert.equal(data.success, true);
  assert.equal(data.missionId, null);
  assert.equal(data.screen, null);
  assert.equal(data.suggestions.length, 3);
});

test('si Groq devuelve texto plano lo usa como respuesta sin romper', async () => {
  process.env.GROQ = 'test-key';
  respuestaGroq = { status: 200, body: jsonGroq('Estoy aquí para ayudarte con AquaPanel.') };
  const { data } = await leer(await handler(peticion({ action: 'chat', message: 'ayuda' })));
  assert.equal(data.success, true);
  assert.match(data.reply, /AquaPanel/);
  assert.equal(data.intent, 'charla');
});

test('ping llama a Groq de verdad y reporta latencia', async () => {
  process.env['agua-ia'] = 'test-key';
  respuestaGroq = { status: 200, body: jsonGroq('OK') };
  const { data } = await leer(await handler(peticion({ action: 'ping' })));
  assert.equal(data.success, true);
  assert.equal(data.ok, true);
  assert.equal(data.sample, 'OK');
  assert.ok(typeof data.latencyMs === 'number');
});

test('un error de Groq devuelve fallback utilizable (HTTP 200)', async () => {
  process.env['agua-ia'] = 'test-key';
  respuestaGroq = { status: 500, body: '{"error":{"message":"boom"}}' };
  const { status, data } = await leer(await handler(peticion({ action: 'chat', message: 'hola' })));
  assert.equal(status, 200);
  assert.equal(data.success, false);
  assert.ok(data.code);
  assert.ok(data.reply.length > 10);
});

test('una clave inválida devuelve AUTH sin filtrar detalles', async () => {
  process.env['agua-ia'] = 'clave-mala';
  respuestaGroq = { status: 401, body: '{"error":{"message":"Invalid API Key test-key"}}' };
  const { data } = await leer(await handler(peticion({ action: 'chat', message: 'hola' })));
  assert.equal(data.success, false);
  assert.equal(data.code, 'AUTH');
  assert.equal(JSON.stringify(data).includes('clave-mala'), false);
});

test('aplica límite por IP', async () => {
  process.env['agua-ia'] = 'test-key';
  process.env.AQG_RATE_LIMIT = '2';
  respuestaGroq = { status: 200, body: jsonGroq('{"reply":"ok","intent":"charla","missionId":null,"screen":null,"suggestions":[]}') };
  const ip = '203.0.113.77';
  const uno = await leer(await handler(peticion({ action: 'chat', message: 'uno' }, { ip })));
  const dos = await leer(await handler(peticion({ action: 'chat', message: 'dos' }, { ip })));
  const tres = await leer(await handler(peticion({ action: 'chat', message: 'tres' }, { ip })));
  assert.equal(uno.data.success, true);
  assert.equal(dos.data.success, true);
  assert.equal(tres.status, 429);
  assert.equal(tres.data.code, 'RATE_LIMIT');
});
