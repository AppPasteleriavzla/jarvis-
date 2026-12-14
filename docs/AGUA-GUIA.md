# Jarvis · Aqua Guía

Asistente de voz y navegación guiada para **AquaPanel / Aqua Vita**.

La idea es simple: una persona nueva entra al panel, toca el botón de Jarvis y
puede decir «llévame a clientes», «cómo registro un producto» o «ventas de hoy».
Jarvis responde, abre la sección y **resalta el botón exacto** mientras explica
el paso. Cuando termina, guarda el progreso y baja el nivel de asistencia.

---

## Estado actual de esta entrega

| Pieza | Estado |
|---|---|
| Edge Function `agua-ia` (código, CORS, validación, rate limit) | ✅ Lista en `supabase/functions/agua-ia/` |
| Versión de un solo archivo para pegar en el dashboard | ✅ `docs/agua-ia-single.ts` |
| Pruebas de la Edge Function con Groq simulado | ✅ 11/11 |
| Pruebas del frontend con JSDOM | ✅ 10 verificaciones |
| Selectores de las 14 misiones contra `index.html` | ✅ Todos existen |
| Clave real de Groq probada desde GitHub Actions | ✅ Respondió `OK` con `openai/gpt-oss-120b` (run `49057300723`) |
| Función desplegada en Supabase | ✅ Desplegada; `health` responde HTTP 200 |
| Secreto `agua-ia` probado desde la función desplegada | ✅ `keyConfigured: true`, `keySource: agua-ia` |
| Chat real con Groq | ✅ Respondió con `missionId: cliente` y `screen: clientes` (≈1,4 s) |
| Ping ultracorto | ⚠️ `gpt-oss-120b` puede consumir el `max_tokens` de 40 y devolver vacío; la web y el script ahora validan con chat, y el código nuevo usa 256 tokens |

> La función **ya está desplegada** y el secreto **`agua-ia` está configurado**.
> La prueba real de `health` y `chat` pasó. El único detalle es que el `ping`
> ultracorto podía volver vacío con `gpt-oss-120b`; el frontend y
> `scripts/probar-agua-ia.mjs` ahora validan con el chat real (que sí responde),
> y la versión nueva del handler usa 256 tokens para el ping. No hace falta
> redeploy para que la guía funcione; si quieres el ping limpio, vuelve a
> desplegar `docs/agua-ia-single.ts`.

---

## Cómo se usa

1. Inicia sesión en AquaPanel.
2. Toca el **orbe flotante** de Jarvis (abajo a la derecha) o el botón del
   **audífono** en la cabecera.
3. Puedes:
   - **Hablar**: toca el micrófono y di tu pregunta.
   - **Escribir**: usa el campo de texto.
   - **Tocar una misión rápida**: «Registrar un cliente», «Despachar una camioneta», etc.
   - **Activar manos libres**: en Ajustes. Después de cada respuesta vuelve a
     escuchar; puedes decir «Jarvis» antes de la pregunta.
4. Si pides una operación, Jarvis abre la sección y muestra una tarjeta con el
   paso, una pista, y botones **Atrás / Hacerlo por mí / Siguiente / Salir**.
5. Al terminar, la misión queda completada y el porcentaje de **familiaridad**
   sube. Jarvis deja de ofrecer el tour cuando ya viste el panel.

### Ejemplos que entiende sin IA

- «Abre reportes», «llévame a clientes», «ve a flota», «abre botellones».
- «Ventas de hoy», «ventas de la semana», «cuánto vendió Juan».
- «Stock bajo», «cuántos envases hay», «cuántos botellones tiene Juan», «deudores», «rutas abiertas».
- « Solicitudes pendientes» (con permiso).
- «Recorrido», «tutorial», «no sé usar esto», «guíame».
- «Registrar un producto», «cómo hago un pedido», «despachar una ruta»,
  «cómo cobro una deuda», «prestar un botellón», «liquidar la semana»,
  «registrar un gasto», «caja chica», «aprobar solicitudes», «reportes».
- «¿Qué puedo hacer aquí?», «¿cómo voy?», «¿qué es esto?».
- «Repite», «silencio», «activa la voz», «siguiente», «atrás», «salir».

### Lo que responde con IA (Groq)

Cuando la pregunta no es una operación conocida, o cuando hace falta explicar
algo con otras palabras, el frontend llama a la Edge Function `agua-ia`. La IA
recibe:

- El mensaje y los últimos 6 mensajes del chat.
- La pantalla actual, el rol, el nombre y el % de familiaridad.
- Las misiones ya completadas.

**No recibe datos operativos de la base** (ventas, clientes, deudas). Esos datos
los consulta el navegador con la sesión y los permisos de la persona, y nunca se
inventan. La IA solo decide si conviene una guía, una pantalla o una respuesta
corta; el frontend valida que la misión/pantalla exista antes de ejecutarla.

---

## Arquitectura

```
Navegador (AquaPanel)
  │  micrófono / texto
  ├── Motor local (sin IA): navegación, datos reales, 14 misiones, voz
  │
  └── supabase.functions.invoke('agua-ia')
          │  JWT del usuario (la puerta de Supabase valida)
          ▼
      Edge Function agua-ia (Deno)
          ├── lee Deno.env.get('agua-ia')  ← API key de Groq
          ├── rate limit por IP (30/min)
          ├── prompt con catálogo de misiones/pantallas
          └── POST https://api.groq.com/openai/v1/chat/completions
                  model: openai/gpt-oss-120b (o GROQ_MODEL)
                  response_format: json_object
          ▼
      { reply, intent, missionId, screen, suggestions }
          ▼
      Navegador: valida, habla y guía con spotlight
```

La clave de Groq **nunca** llega al navegador. La función devuelve HTTP 200 con
`success:false` cuando algo falla, para que la web use su guía local sin romperse.

---

## Despliegue en Supabase (5 minutos)

### 1. Configura el secreto de Groq

Dashboard de Supabase → **Project Settings → Edge Functions → Secrets**:

- Nombre: `agua-ia`
- Valor: tu API key de Groq (`gsk_...` o `GTS...`)

Si el dashboard no acepta el guion en el nombre, usa `AGUA_IA`. La función
también acepta `GROQ_API_KEY` y `GROQ` como respaldo. El nombre encontrado se
muestra en `health` como `keySource` (nunca el valor).

También puedes usar CLI:

```powershell
supabase secrets set agua-ia=TU_CLAVE_DE_GROQ --project-ref wzixsohxprcobfsmiksf
```

### 2. Despliega la función

**Opción A · CLI (recomendada)**

```powershell
$env:SUPABASE_ACCESS_TOKEN = "sbp_..."   # https://supabase.com/dashboard/account/tokens
powershell -ExecutionPolicy Bypass -File scripts/desplegar-agua-ia.ps1
```

El script despliega con `--use-api` (no necesita Docker), revisa que el secreto
exista y ejecuta la prueba real.

**Opción B · Dashboard, sin token**

1. Entra a `https://supabase.com/dashboard/project/wzixsohxprcobfsmiksf/functions`.
2. **Deploy a new function** → nombre `agua-ia`.
3. Pega el contenido completo de `docs/agua-ia-single.ts`.
4. Deploy.
5. Configura el secreto `agua-ia` (paso 1).
6. Prueba desde la web o con `node scripts/probar-agua-ia.mjs`.

**Opción C · CLI local con Docker**

```powershell
supabase functions serve agua-ia --env-file .env.local
```

**Opción D · GitHub Actions**

El repositorio incluye `.github/workflows/desplegar-agua-ia.yml`. Agrega el
secreto `SUPABASE_ACCESS_TOKEN` en **Settings → Secrets and variables → Actions**
y ejecuta el workflow **Desplegar Edge Function agua-ia**. El workflow despliega,
prueba la función y publica el resultado en el resumen. Si no existe el token,
no falla: avisa y se salta el deploy.

`scripts/dev-agua-ia.mjs` permite probar el handler con Node, sin Docker ni Deno:

```powershell
$env:AGUA_IA = "tu_clave"
node scripts/dev-agua-ia.mjs
# http://127.0.0.1:8787/functions/v1/agua-ia
```

### 3. Prueba real

```powershell
node scripts/probar-agua-ia.mjs
```

Hace tres llamadas:

1. `health` → confirma deploy, modelo y si detecta la clave.
2. `ping` → llama a Groq de verdad y reporta latencia y modelo.
3. `chat` → pide «Quiero registrar un cliente nuevo, ¿me guías?» y verifica
   que devuelva `reply` y `missionId: "cliente"`.

También desde la consola del navegador, con sesión iniciada:

```js
await aqGuiaProbarIA();       // prueba corta, muestra el resultado en pantalla
await aqGuiaDiagnostico();    // health + ping + tabla en consola
```

O desde la interfaz: orbe de Jarvis → **Ajustes** (icono de sliders) → **Probar**.

---

## Misiones incluidas

| ID | Misión | Pantalla |
|---|---|---|
| `tour` | Recorrido general de 2 minutos | inicio → productos → clientes → flota → reportes |
| `producto` | Registrar un producto | productos |
| `cliente` | Registrar un cliente | clientes |
| `pedido` | Crear un pedido de preventa | pedidos |
| `ruta` | Despachar una camioneta | flota |
| `produccion` | Registrar producción | fábrica |
| `gasto` | Registrar un egreso de caja | finanzas |
| `cobro` | Cobrar una deuda / abono | clientes |
| `prestamo` | Prestar botellones o bebederos | préstamos |
| `reporte` | Ver reportes y exportar | reportes |
| `cajachica` | Usar caja chica | caja chica |
| `solicitud` | Aprobar solicitudes | solicitudes |
| `liquidar` | Liquidar rutas y semana | flota |
| `usuarios` | Administrar usuarios (solo propietario) | inicio / cabecera |

Los IDs deben coincidir entre `agua-guia.js` y
`supabase/functions/agua-ia/handler.ts`. `scripts/verificar-integracion.mjs`
falla si se desincronizan.

---

## Pruebas

```powershell
# Edge Function: 11 pruebas con Groq simulado (sin gastar IA)
node --test scripts/test-agua-ia.mjs

# Frontend: JSDOM, misión guiada, navegación, datos, fallback, ping
node scripts/test-agua-guia.mjs

# Integración: IDs, pantallas y TODOS los selectores de las misiones
node scripts/verificar-integracion.mjs

# Generar la versión de un solo archivo para el dashboard
node scripts/build-agua-ia.mjs
```

Resultados de la última ejecución:

- Edge Function: **11/11**.
- Frontend: módulo sin sesión, login, panel, IA, misión de cliente completa,
  pausa/reanudación, navegación, consulta de stock, fallback local, spotlight
  dentro de un modal, ping y borrado de progreso.
- Integración: **14 misiones / 16 pantallas** sincronizadas y **todos los
  selectores existen** en `index.html`.
- **Producción**: `health` HTTP 200, `keyConfigured: true`, `keySource: agua-ia`;
  `chat` real HTTP 200 con `missionId: "cliente"`, `screen: "clientes"`,
  modelo `openai/gpt-oss-120b` y ~1,4 s de latencia.
- **Ping**: el modelo de razonamiento puede devolver vacío con `max_tokens: 40`.
  El frontend y `scripts/probar-agua-ia.mjs` validan con el chat real; el
  handler nuevo usa `max_tokens: 256` para la próxima redeploy.
- Groq real: workflow `49057300723` respondió `OK` con `openai/gpt-oss-120b`.

> Las pruebas locales que importan `handler.ts` necesitan Node 24 (el equipo
> tiene Node 24.20). El script de prueba de la función desplegada
> (`scripts/probar-agua-ia.mjs`) funciona con Node 20+.

---

## Diagnóstico rápido

| Síntoma | Causa probable | Solución |
|---|---|---|
| `Requested function was not found` (404) | La función no está desplegada | Deploy (paso 2) |
| `NO_KEY` | No existe el secreto o tiene otro nombre | Configura `agua-ia` o `AGUA_IA` y redeploy |
| `AUTH` en `ping` | La clave de Groq es inválida/revocada | Genera otra en console.groq.com |
| `RATE_LIMIT_GROQ` | Límite gratuito de Groq por minuto | Espera unos segundos |
| `MODEL_NOT_FOUND` | `GROQ_MODEL` no existe en tu cuenta | Deja el valor por defecto o usa `llama-3.3-70b-versatile` |
| `TIMEOUT` | Groq tardó más de 18 s | Reintenta; la web sigue con guía local |
| La web dice «Guía local» | La función no responde, no hay clave o no hay red | Abre Ajustes → Probar, revisa la consola |
| El micrófono no aparece | Navegador sin `SpeechRecognition` (Firefox) o sin HTTPS | Usa Chrome/Edge o escribe; el sitio debe ser HTTPS/localhost |
| El micrófono está bloqueado | Permiso denegado | Permite el micrófono en el candado de la barra de direcciones |

Logs de Supabase:

```
https://supabase.com/dashboard/project/wzixsohxprcobfsmiksf/functions/agua-ia/logs
```

---

## Seguridad y privacidad

- La API key de Groq vive solo en el secreto de Supabase. No está en el HTML,
  ni en `agua-guia.js`, ni en el repositorio.
- `verify_jwt = true`: la puerta de Supabase exige un JWT válido (la sesión del
  panel o la anon key pública).
- Rate limit en memoria: 30 solicitudes por minuto por IP (ajustable con
  `AQG_RATE_LIMIT`). Los mensajes se limitan a 1.000 caracteres.
- La IA no recibe datos de la base. Las consultas de ventas, stock, deudas,
  rutas y solicitudes se ejecutan en el navegador con los permisos del usuario.
- El micrófono usa la API del navegador. El audio no se envía a Aqua Vita ni a
  Supabase; solo el texto transcrito viaja a la Edge Function.
- `ALLOWED_ORIGINS` (opcional) permite restringir CORS, por ejemplo:
  `https://apppasteleriavzla.github.io,http://localhost:3000`.

---

## Archivos

| Archivo | Para qué |
|---|---|
| `supabase/functions/agua-ia/index.ts` | Entrada Deno (`Deno.serve`) |
| `supabase/functions/agua-ia/handler.ts` | Lógica, catálogo, prompt, CORS, rate limit |
| `supabase/config.toml` | Configuración local de Supabase |
| `docs/agua-ia-single.ts` | Versión de un archivo para pegar en el dashboard |
| `agua-guia.css` | Estilos del asistente y del spotlight |
| `agua-guia.js` | Asistente: voz, misiones, spotlight, navegación y datos |
| `scripts/desplegar-agua-ia.ps1` | Deploy + verificación |
| `scripts/probar-agua-ia.mjs` | Prueba real de la función desplegada |
| `scripts/dev-agua-ia.mjs` | Servidor local sin Docker |
| `scripts/build-agua-ia.mjs` | Genera la versión de un archivo |
| `scripts/test-agua-ia.mjs` | 11 pruebas de la Edge Function |
| `scripts/test-agua-guia.mjs` | Pruebas del frontend con JSDOM |
| `scripts/verificar-integracion.mjs` | IDs, pantallas y selectores |
| `demo/agua-guia-demo.html` | Demo visual autocontenida |

---

## Instalación en el repositorio App

La mejora también quedó instalada en el repositorio **App**:

- `AguaPanel.html` (versión integrada, conserva todo el contenido original).
- `agua-guia.css` y `agua-guia.js` en la raíz del repo.
- URL publicada: **https://apppasteleriavzla.github.io/App/AguaPanel.html**
- Commit: `1b82dc4 — Agregar Jarvis · Aqua Guía a AguaPanel`.

El `index.html` del sitio de Control de Activos **no se tocó**.

---

## Integración con la app

- `index.html` incluye `agua-guia.css` en el `<head>` y `agua-guia.js` al final.
- El botón de la cabecera (audífono) abre el recorrido:
  `onclick="aqGuiaAbrir('tour')"`.
- El recorrido antiguo ya no se lanza automáticamente; sigue disponible en
  **Ajustes → Tour clásico**.
- `window.aqJarvisStart` se conserva para que el login actual siga funcionando.
- La API pública incluye `aqGuiaAbrir`, `aqGuiaMision`, `aqGuiaProbarIA`,
  `aqGuiaBienvenida`, `aqGuiaDiagnostico` y `aqJarvisPreguntar`.

Si actualizas `AguaPanel (9).html` con el `.bat`, recuerda que ahora también
necesita `agua-guia.css` y `agua-guia.js` en la misma carpeta. Las dos copias
del HTML se mantienen idénticas en esta entrega.
