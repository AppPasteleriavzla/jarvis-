// agua-ia · punto de entrada para Supabase Edge Functions (Deno).
// La lógica y las pruebas viven en handler.ts para poder ejecutarlas
// también con Node 24 (`node --test`) sin Docker ni Deno local.
import { handler } from './handler.ts';

Deno.serve(handler);
