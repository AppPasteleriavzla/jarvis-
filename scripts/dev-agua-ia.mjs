// Servidor local para probar la Edge Function agua-ia sin Docker ni Supabase.
// Uso:
//   $env:AGUA_IA = "gsk_...";  node scripts/dev-agua-ia.mjs
//   (o) node --env-file=.env.local scripts/dev-agua-ia.mjs
// Luego:
//   curl http://127.0.0.1:8787/functions/v1/agua-ia
//   curl -X POST http://127.0.0.1:8787/functions/v1/agua-ia -H "Content-Type: application/json" -d "{\"action\":\"ping\"}"
import http from 'node:http';
import { handler, VERSION } from '../supabase/functions/agua-ia/handler.ts';

const PUERTO = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';

const servidor = http.createServer(async (req, res) => {
  const trozos = [];
  for await (const trozo of req) trozos.push(trozo);
  const cuerpo = Buffer.concat(trozos);
  const headers = new Headers();
  for (const [clave, valor] of Object.entries(req.headers)) {
    if (Array.isArray(valor)) valor.forEach(v => headers.append(clave, v));
    else if (valor != null) headers.set(clave, String(valor));
  }
  let peticion;
  try {
    peticion = new Request(`http://${HOST}:${PUERTO}${req.url}`, {
      method: req.method,
      headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : cuerpo,
    });
  } catch (error) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: false, error: String(error?.message || error) }));
    return;
  }

  const inicio = Date.now();
  try {
    const respuesta = await handler(peticion);
    res.writeHead(respuesta.status, Object.fromEntries(respuesta.headers.entries()));
    res.end(await respuesta.text());
  } catch (error) {
    console.error('[dev-agua-ia]', error);
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: false, error: String(error?.message || error) }));
  }
  console.log(`${req.method} ${req.url} -> ${res.statusCode} (${Date.now() - inicio}ms)`);
});

servidor.listen(PUERTO, HOST, () => {
  console.log(`agua-ia ${VERSION} local en http://${HOST}:${PUERTO}/functions/v1/agua-ia`);
  console.log(`Clave detectada: ${process.env['agua-ia'] || process.env.AGUA_IA || process.env.GROQ_API_KEY || process.env.GROQ ? 'sí' : 'NO (health/chat responderán sin IA)'}`);
});
