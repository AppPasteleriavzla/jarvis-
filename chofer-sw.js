// El alcance es el documento de Chofer. Nunca se guardan respuestas de la API.
const entrada = new URL(self.registration.scope);
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
    const solicitud = event.request;
    if (solicitud.mode !== 'navigate' || solicitud.method !== 'GET') return;
    const url = new URL(solicitud.url);
    if (url.origin !== entrada.origin || url.pathname !== entrada.pathname) return;
    event.respondWith(fetch(solicitud).catch(() => new Response(`<!doctype html>
        <html lang="es"><meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1">
        <title>Chofer · Sin conexión</title>
        <style>body{margin:0;background:#082640;color:white;font:17px/1.6 system-ui;display:grid;min-height:100vh;place-items:center}
        main{max-width:22rem;padding:2rem}a{display:inline-block;background:#a5edff;color:#082640;text-decoration:none;padding:12px 24px;border-radius:12px;font-weight:bold}</style>
        <main><strong>Aqua Vita · Chofer</strong><h1>Sin conexión</h1>
        <p>Conéctate a internet para ver las rutas, ingresar o registrar ventas.</p>
        <a href="">Volver a intentar</a></main></html>`,
        {headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}})));
});
