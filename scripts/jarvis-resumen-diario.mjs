// Script automatizado para GitHub Actions (Node 20+, cero dependencias externas).
// Consulta Supabase REST API en horario Bolivia (UTC-4), analiza con Groq IA
// (usando el secret `groq`) y envía el reporte por Telegram + GitHub Summary.

import fs from 'node:fs';

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const GROQ_API_KEY = (process.env.GROQ_API_KEY || '').trim();
const GROQ_MODEL = (process.env.GROQ_MODEL || 'openai/gpt-oss-120b').trim();
const JARVIS_PREGUNTA = (process.env.JARVIS_PREGUNTA || '').trim();
const TG_TOKEN = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
const TG_CHAT = (process.env.TELEGRAM_CHAT_ID || '').trim();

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

async function consultarGroq(datosContexto, preguntaUsuario) {
  if (!GROQ_API_KEY) {
    return { ok: false, texto: 'Secret `groq` no configurado; se omitió el análisis IA.' };
  }

  const systemPrompt = [
    'Eres Jarvis, el asistente operativo y financiero de la planta purificadora de agua "Aqua Vita".',
    'Responde siempre en español claro, directo y práctico (formato apto para Telegram/consola, sin tablas Markdown complejas).',
    'Usa EXCLUSIVAMENTE las cifras del JSON proporcionado; nunca inventes números ni clientes.',
    'Moneda: Bolivianos (Bs.).'
  ].join(' ');

  const userPrompt = preguntaUsuario
    ? `Pregunta del propietario: "${preguntaUsuario}"\n\nDatos reales actuales de Aqua Vita (JSON):\n${JSON.stringify(datosContexto)}`
    : `Genera un análisis ejecutivo breve para el cierre del día con:\n1) Resumen del desempeño de hoy vs la semana.\n2) Alertas prioritarias (rutas rezagadas, stock bajo, envases/deudas o solicitudes pendientes).\n3) Una recomendación concreta para mañana.\n\nDatos reales de Aqua Vita (JSON):\n${JSON.stringify(datosContexto)}`;

  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${GROQ_API_KEY}`
    },
    body: JSON.stringify({
      model: GROQ_MODEL,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ],
      temperature: 0.3,
      max_tokens: 900
    })
  });

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`Groq ${res.status}: ${errBody}`);
  }

  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content?.trim();
  if (!content) {
    throw new Error('Groq devolvió una respuesta vacía.');
  }
  return { ok: true, texto: content };
}

async function enviarTelegram(texto) {
  if (!TG_TOKEN || !TG_CHAT) return false;
  // Telegram limita cada mensaje a 4096 caracteres
  const chunks = [];
  for (let i = 0; i < texto.length; i += 3900) {
    chunks.push(texto.slice(i, i + 3900));
  }
  for (const chunk of chunks) {
    const tgRes = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: TG_CHAT,
        text: chunk
      })
    });
    if (!tgRes.ok) {
      const errTxt = await tgRes.text();
      throw new Error(`Telegram ${tgRes.status}: ${errTxt}`);
    }
  }
  return true;
}

async function main() {
  const hoyBO = fechaBolivia();
  const inicioHoyUTC = new Date(`${hoyBO}T04:00:00Z`);
  const finHoyUTC = new Date(inicioHoyUTC);
  finHoyUTC.setUTCDate(finHoyUTC.getUTCDate() + 1);

  const inicio7dUTC = new Date(inicioHoyUTC);
  inicio7dUTC.setUTCDate(inicio7dUTC.getUTCDate() - 6);

  const [entregas7d, flotas, choferes, productos, invFabrica, solicitudes, morosos] = await Promise.all([
    sbGet(`entregas?select=id,flota_id,total,metodo_pago,estado,unidades,vacios_devueltos,comision_total,created_at&created_at=gte.${encodeURIComponent(inicio7dUTC.toISOString())}&created_at=lt.${encodeURIComponent(finHoyUTC.toISOString())}&limit=5000`),
    sbGet('flota?select=id,nombre,chofer_id,estado,stock_actual,created_at&limit=2000'),
    sbGet('choferes?select=id,nombre,placa,activo&limit=500'),
    sbGet('productos?select=id,nombre,stock_actual,stock_minimo,activo&activo=eq.true&limit=500'),
    sbGet('inventario_fabrica?select=stock_llenos,stock_vacios&id=eq.1').catch(() => []),
    sbGet('solicitudes_producto?select=id,numero,estado,prioridad,solicitado_por&estado=eq.Pendiente&limit=200').catch(() => []),
    sbGet('clientes?select=nombre,saldo_pendiente,saldo_envases_prestados&or=(saldo_pendiente.gt.0,saldo_envases_prestados.gt.0)&order=saldo_pendiente.desc&limit=10').catch(() => [])
  ]);

  const flotaMap = new Map(flotas.map(f => [f.id, f]));
  const choferMap = new Map(choferes.map(c => [c.id, c]));

  let totalHoy = 0;
  let entregasHoy = 0;
  let comisionesHoy = 0;
  let vaciosHoy = 0;
  const porMetodoHoy = { Efectivo: 0, QR: 0, Transferencia: 0, Crédito: 0 };
  const porCamionetaHoy = new Map();

  let total7d = 0;
  let entregas7dCount = 0;
  const porDia7d = new Map();

  for (const e of entregas7d) {
    if ((e.estado || 'Entregado') !== 'Entregado') continue;
    const monto = Number(e.total || 0);
    const dia = fechaBolivia(new Date(e.created_at));

    total7d += monto;
    entregas7dCount += 1;
    const dPrev = porDia7d.get(dia) || { fecha: dia, entregas: 0, total_bs: 0 };
    dPrev.entregas += 1;
    dPrev.total_bs = Number((dPrev.total_bs + monto).toFixed(2));
    porDia7d.set(dia, dPrev);

    if (dia !== hoyBO) continue;

    entregasHoy += 1;
    totalHoy += monto;
    comisionesHoy += Number(e.comision_total || 0);
    vaciosHoy += Number(e.vacios_devueltos || 0);
    if (porMetodoHoy[e.metodo_pago] != null) porMetodoHoy[e.metodo_pago] += monto;

    const fl = flotaMap.get(e.flota_id);
    const ch = fl?.chofer_id ? choferMap.get(fl.chofer_id) : null;
    const label = ch ? `${ch.nombre}${ch.placa ? ' (' + ch.placa + ')' : ''}` : (fl?.nombre || 'Sin asignar');
    const cur = porCamionetaHoy.get(label) || { camioneta: label, entregas: 0, total_bs: 0, efectivo_bs: 0 };
    cur.entregas += 1;
    cur.total_bs = Number((cur.total_bs + monto).toFixed(2));
    if (e.metodo_pago === 'Efectivo') cur.efectivo_bs = Number((cur.efectivo_bs + monto).toFixed(2));
    porCamionetaHoy.set(label, cur);
  }

  const rutasActivas = flotas.filter(f => f.estado === 'ruta');
  const rutasRezagadas = rutasActivas
    .filter(f => fechaBolivia(new Date(f.created_at)) < hoyBO)
    .map(f => ({
      ruta: f.nombre,
      chofer: (f.chofer_id && choferMap.get(f.chofer_id)?.nombre) || 'Sin chofer',
      abierta_desde: fechaBolivia(new Date(f.created_at)),
      stock_camion: Number(f.stock_actual || 0)
    }));

  const stockBajo = productos
    .filter(p => Number(p.stock_actual || 0) <= Number(p.stock_minimo ?? 5))
    .map(p => ({ nombre: p.nombre, stock: Number(p.stock_actual || 0), minimo: Number(p.stock_minimo ?? 5) }));

  const contextoIA = {
    fecha_bolivia: hoyBO,
    hoy: {
      entregas: entregasHoy,
      ventas_bs: Number(totalHoy.toFixed(2)),
      efectivo_bs: Number(porMetodoHoy.Efectivo.toFixed(2)),
      qr_bs: Number(porMetodoHoy.QR.toFixed(2)),
      transferencia_bs: Number(porMetodoHoy.Transferencia.toFixed(2)),
      credito_bs: Number(porMetodoHoy.Crédito.toFixed(2)),
      comisiones_bs: Number(comisionesHoy.toFixed(2)),
      vacios_recogidos: vaciosHoy,
      por_camioneta: [...porCamionetaHoy.values()].sort((a, b) => b.total_bs - a.total_bs)
    },
    ultimos_7_dias: {
      entregas: entregas7dCount,
      ventas_bs: Number(total7d.toFixed(2)),
      por_dia: [...porDia7d.values()].sort((a, b) => a.fecha.localeCompare(b.fecha))
    },
    operacion: {
      rutas_activas_total: rutasActivas.length,
      rutas_rezagadas: rutasRezagadas,
      solicitudes_pendientes: solicitudes.length,
      fabrica_envases: invFabrica[0] || null,
      productos_stock_bajo: stockBajo,
      top_deudores: morosos
    }
  };

  let analisisIA = '';
  try {
    const groqRes = await consultarGroq(contextoIA, JARVIS_PREGUNTA);
    analisisIA = groqRes.texto;
  } catch (errGroq) {
    console.warn('Advertencia Groq IA:', errGroq.message || errGroq);
    analisisIA = `(No se pudo obtener análisis de Groq IA: ${errGroq.message || errGroq})`;
  }

  const lineas = [
    `🤖 Jarvis — Reporte Aqua Vita (${hoyBO})`,
    `💰 Hoy: ${money(totalHoy)} (${entregasHoy} ent.) | Efec: ${money(porMetodoHoy.Efectivo)} | QR: ${money(porMetodoHoy.QR)} | Transf: ${money(porMetodoHoy.Transferencia)} | Créd: ${money(porMetodoHoy.Crédito)}`,
    `📊 Últimos 7 días: ${money(total7d)} (${entregas7dCount} ent.)`,
    `🛣️ Rutas abiertas: ${rutasActivas.length} (${rutasRezagadas.length} rezagadas) | Stock bajo: ${stockBajo.length} | Solicitudes pend.: ${solicitudes.length}`,
    '',
    `🧠 Análisis Jarvis (${GROQ_MODEL}):`,
    analisisIA
  ];

  const mensajeFinal = lineas.join('\n');
  console.log(mensajeFinal);

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### 🤖 Jarvis Aqua Vita (${hoyBO})\n\n${JARVIS_PREGUNTA ? `**Pregunta:** ${JARVIS_PREGUNTA}\n\n` : ''}\`\`\`\n${mensajeFinal}\n\`\`\`\n`
    );
  }

  const enviado = await enviarTelegram(mensajeFinal);
  console.log(enviado ? '✅ Enviado a Telegram.' : 'ℹ️ Telegram no configurado; visible en Summary de GitHub Actions.');
}

main().catch(err => {
  console.error('Error ejecutando Jarvis diario:', err);
  process.exit(1);
});
