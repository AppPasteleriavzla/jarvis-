// Genera una versión de un solo archivo de la Edge Function para pegarla
// directamente en el editor del dashboard de Supabase.
// Ejecuta: node scripts/build-agua-ia.mjs
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const origen = path.join(raiz, 'supabase', 'functions', 'agua-ia', 'handler.ts');
const destino = path.join(raiz, 'docs', 'agua-ia-single.ts');

const handler = fs.readFileSync(origen, 'utf8');
const sinExport = handler.replace(/^export\s+/gm, '');
if (sinExport.includes('export ')) {
  throw new Error('La versión de un solo archivo todavía contiene exportaciones; revisa handler.ts.');
}

const single = `/**
 * AGUA IA · versión de un solo archivo para el dashboard de Supabase.
 * ----------------------------------------------------------------
 * 1) Dashboard de Supabase → Edge Functions → Deploy a new function.
 * 2) Nombre: agua-ia
 * 3) Pega TODO este archivo y pulsa Deploy.
 * 4) En Edge Functions → Secrets, crea el secreto \`agua-ia\` con la API key de Groq.
 *
 * La clave NUNCA se escribe en este archivo ni se envía al navegador.
 * Generado automáticamente desde supabase/functions/agua-ia/handler.ts.
 */

${sinExport}

Deno.serve(handler);
`;

fs.mkdirSync(path.dirname(destino), { recursive: true });
fs.writeFileSync(destino, single, 'utf8');

// Prueba de sintaxis/carga con Node 24 (sin llamar a Groq).
globalThis.Deno = {
  serve() { /* stub para la prueba */ },
  env: { get() { return undefined; } },
};
await import(`${pathToFileURL(destino).href}?v=${Date.now()}`);

const lineas = single.split('\n').length;
console.log(`✔ Generado ${path.relative(raiz, destino)} (${lineas} líneas, ${(single.length / 1024).toFixed(1)} KB)`);
console.log('  Listo para pegar en Supabase → Edge Functions → agua-ia.');
