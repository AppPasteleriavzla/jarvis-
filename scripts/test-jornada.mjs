import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const leer = p => fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
const html = leer('Chofer (8).html');
const panel = leer('index.html');
assert.equal(panel,leer('AguaPanel (9).html'));
for (const pagina of [html,panel]) {
    for (const m of pagina.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) new vm.Script(m[1]);
}
const elementos = {};
const el = id => elementos[id] ??= {reset(){},reportValidity:()=>true,value:'',valueAsNumber:NaN};
const r = {dia:'2026-12-14',entregas:3,ventas:180,efectivo:100,qr:50,credito:30,transferencia:0,
    abonos:20,gastos:10,esperado:110,vacios:6};
let llamadas = 0;
const ctx = vm.createContext({
    document:{getElementById:el},fmtBs:String,esc:s=>s.replaceAll('<','&lt;'),confirm:()=>true,
    supabaseClient:{rpc:async (nombre,p)=>{
        assert.equal(nombre,'rpc_jornada_chofer');
        llamadas++;
        if (llamadas===1) return {error:{code:'offline'}};
        if (!p.p_resumen) return {data:{resumen:r}};
        return {data:{resumen:r,creado:'2026-12-14',efectivo:p.p_efectivo,vacios:p.p_vacios,nota:p.p_nota}};
    }}
});
vm.runInContext(html.slice(html.indexOf('const jornadaEl ='),html.indexOf('function calcularComisionesChofer(')),ctx);
await ctx.consultarJornada();
assert.equal(el('j-reintentar').hidden,false);
assert.equal(el('j-form').hidden,true);
await ctx.consultarJornada();
assert.equal(el('j-form').hidden,false);
el('j-efectivo').valueAsNumber=110;
el('j-vacios').valueAsNumber=6;
ctx.compararJornada();
assert.equal(el('j-nota').required,false);
el('j-vacios').valueAsNumber=5;
ctx.compararJornada();
assert.equal(el('j-nota').required,true);
el('j-efectivo').valueAsNumber=109.9;
ctx.compararJornada();
assert.match(el('j-diferencia').textContent,/Faltan 0.1/);
el('j-nota').value='<prueba>';
await Promise.all([1,2].map(()=>ctx.enviarJornada({preventDefault(){}})));
assert.equal(llamadas,3);
assert.equal(el('j-form').hidden,true);
assert.match(el('j-resumen').innerHTML,/&lt;prueba/);
assert.match(el('j-titulo').textContent,/liquidada/);

const fila = {estado:'pendiente',nombre:'Ana',dia:r.dia,resumen:r,efectivo:100,vacios:6,nota:'<nota>'};
ctx.supabaseClient.from = () => ({
    select(){return this},gte(){return this},lte(){return this},order(){return {data:[fila]}}
});
vm.runInContext(panel.slice(panel.indexOf('let consultaDiaria ='),panel.indexOf('async function cargarLiquidacionSemanal()')),ctx);
await ctx.cargarDeclaracionesDiarias(r.dia,r.dia);
assert.match(el('liq-diarias').innerHTML,/Ana/);
assert.match(el('liq-diarias').innerHTML,/Diferencia de -10/);
assert.match(el('liq-diarias').innerHTML,/&lt;nota/);

const jr = vm.runInContext(panel.slice(panel.indexOf('const JR='),panel.indexOf('function abrirLiquidacionSemanaModal'))+';JR',ctx);
const venta = {total:100,metodo_pago:'Efectivo',comision:10};
const agrupado = jr.agrupar([{unidades:[{id:'a',nombre:'Uno',ventas:[venta]}]},
    {unidades:[{id:'a',nombre:'Uno',ventas:[{...venta,metodo_pago:'QR'}]},{id:'b',nombre:'Dos',ventas:[]}]}]);
assert.equal(agrupado.length,2);
assert.deepEqual([...jr.totales(agrupado[0].ventas)],[2,'100','100','0','0','0','200','20']);
