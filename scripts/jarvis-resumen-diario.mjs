// Script automatizado para GitHub Actions (Node 20+, cero dependencias externas).
// Consulta Supabase REST API en horario Bolivia (UTC-4) y envía el reporte diario
// por Telegram (o lo imprime en el resumen de GitHub Actions si no hay Telegram configurado).

import fs from 'node:fs';

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const TG_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const TG_CHAT = process.env.TELEGRAM_CHAT_ID || '';

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error('Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en los Secrets del repositorio.');
  process.exit(1);
}

async function sbGet(path) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      Accept: 'application/json'
    }
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Supabase ${res.status}: ${body}`);
  }
  return res.json();
}

function fechaBolivia(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/La_Paz',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const map = Object.fromEntries(parts.filter(p => p.type !== 'literal').map(p => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

function money(n) {
  return `Bs. ${Number(n || 0).toFixed(2)}`;
}

async function main() {
  const hoyBO = fechaBolivia();
  const inicioUTC = new Date(`${hoyBO}T04:00:00Z`);
  const finUTC = new Date(inicioUTC);
  finUTC.setUTCDate(finUTC.getUTCDate() + 1);

  const [entregas, flotas, choferes, productos, solicitudes] = await Promise.all([
    sbGet(`entregas?select=id,flota_id,total,metodo_pago,estado,unidades,vacios_devueltos,comision_total,created_at&created_at=gte.${encodeURIComponent(inicioUTC.toISOString())}&created_at=lt.${encodeURIComponent(finUTC.toISOString())}&limit=5000`),
    sbGet('flota?select=id,nombre,chofer_id,estado,stock_actual,created_at&limit=2000'),
    sbGet('choferes?select=id,nombre,placa,activo&limit=500'),
    sbGet('productos?select=id,nombre,stock_actual,stock_minimo,activo&activo=eq.true&limit=500'),
    sbGet('solicitudes_producto?select=id,estado&estado=eq.Pendiente&limit=200').catch(() => [])
  ]);

  const flotaMap = new Map(flotas.map(f => [f.id, f]));
  const choferMap = new Map(choferes.map(c => [c.id, c]));

  let totalVentas = 0;
  let totalEntregas = 0;
  let totalComisiones = 0;
  let totalVacios = 0;
  const porMetodo = { Efectivo: 0, QR: 0, Transferencia: 0, Crédito: 0 };
  const porCamioneta = new Map();

  for (const e of entregas) {
    if ((e.estado || 'Entregado') !== 'Entregado') continue;
    const monto = Number(e.total || 0);
    totalEntregas += 1;
    totalVentas += monto;
    totalComisiones += Number(e.comision_total || 0);
    totalVacios += Number(e.vacios_devueltos || 0);
    if (porMetodo[e.metodo_pago] != null) porMetodo[e.metodo_pago] += monto;

    const fl = flotaMap.get(e.flota_id);
    const ch = fl?.chofer_id ? choferMap.get(fl.chofer_id) : null;
    const label = ch ? ch.nombre : (fl?.nombre || 'Sin asignar');
    const cur = porCamioneta.get(label) || { entregas: 0, total: 0, efectivo: 0 };
    cur.entregas += 1;
    cur.total += monto;
    if (e.metodo_pago === 'Efectivo') cur.efectivo += monto;
    porCamioneta.set(label, cur);
  }

  const rutasActivas = flotas.filter(f => f.estado === 'ruta');
  const rutasRezagadas = rutasActivas.filter(f => fechaBolivia(new Date(f.created_at)) < hoyBO);
  const stockBajo = productos.filter(p => Number(p.stock_actual || 0) <= Number(p.stock_minimo ?? 5));

  const lineas = [
    `🤖 *Jarvis — Resumen Diario Aqua Vita*`,
    `📅 Fecha: *${hoyBO}*`,
    ``,
    `💰 *Ventas del día:* ${money(totalVentas)} (${totalEntregas} entregas)`,
    `• Efectivo: ${money(porMetodo.Efectivo)}`,
    `• QR: ${money(porMetodo.QR)} | Transf.: ${money(porMetodo.Transferencia)}`,
    `• Crédito: ${money(porMetodo.Crédito)}`,
    `• Comisiones: ${money(totalComisiones)} | Vacíos: ${totalVacios}`,
    ``
  ];

  if (porCamioneta.size) {
    lineas.push(`🚚 *Por camioneta:*`);
    for (const [nombre, d] of [...porCamioneta.entries()].sort((a, b) => b[1].total - a[1].total)) {
      lineas.push(`• ${nombre}: ${money(d.total)} (${d.entregas} ent., efec. ${money(d.efectivo)})`);
    }
    lineas.push('');
  }

  lineas.push(`🛣️ *Rutas activas:* ${rutasActivas.length} (${rutasRezagadas.length} rezagadas de días anteriores)`);
  if (solicitudes.length) {
    lineas.push(`📋 *Solicitudes pendientes:* ${solicitudes.length}`);
  }
  if (stockBajo.length) {
    lineas.push(`⚠️ *Stock bajo (${stockBajo.length}):* ${stockBajo.slice(0, 6).map(p => `${p.nombre} (${p.stock_actual})`).join(', ')}`);
  } else {
    lineas.push(`✅ *Stock en planta:* Sin alertas`);
  }

  const mensaje = lineas.join('\n');
  console.log(mensaje);

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n\`\`\`\n${mensaje}\n\`\`\`\n`);
  }

  if (TG_TOKEN && TG_CHAT) {
    const tgRes = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: TG_CHAT,
        text: mensaje,
        parse_mode: 'Markdown'
      })
    });
    if (!tgRes.ok) {
      const errTxt = await tgRes.text();
      throw new Error(`Telegram ${tgRes.status}: ${errTxt}`);
    }
    console.log('✅ Resumen enviado a Telegram.');
  } else {
    console.log('ℹ️ TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID no configurados; resumen mostrado solo en GitHub Actions.');
  }
}

main().catch(err => {
  console.error('Error ejecutando resumen diario:', err);
  process.exit(1);
});
