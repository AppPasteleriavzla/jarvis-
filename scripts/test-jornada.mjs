import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const leer = p => fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
const html = leer('Chofer (8).html');
const panel = leer('index.html');
assert.equal(panel,leer('AguaPanel (9).html'));
for(const file of ['chofer-pwa.js','chofer-sw.js'])new vm.Script(leer(file));
const manifiesto=JSON.parse(leer('chofer.webmanifest'));
assert.equal(manifiesto.start_url,'./Chofer.html');
assert.equal(manifiesto.scope,manifiesto.start_url);
assert.equal(manifiesto.id,manifiesto.start_url);
assert.equal(manifiesto.display,'standalone');
assert.deepEqual(JSON.parse(leer('chofer-local.webmanifest')),
    JSON.parse(leer('chofer.webmanifest').replaceAll('Chofer.html','Chofer%20(8).html')));
for(const size of [180,192,512]){
    const png=fs.readFileSync(new URL('../chofer-'+size+'.png',import.meta.url));
    assert.equal(png.readUInt32BE(16),size);
    assert.equal(png.readUInt32BE(20),size);
}
assert.match(html,/id="abrir-acceso"/);
assert.match(html,/rel="manifest" href=".\/chofer.webmanifest"/);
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
        assert.equal(nombre,'rpc_jornada_fecha');
        llamadas++;
        if (llamadas===1) return {error:{code:'offline'}};
        if (!p.p_resumen) return {data:{resumen:r}};
        return {data:{resumen:r,creado:'2026-12-14',efectivo:p.p_efectivo,vacios:p.p_vacios,nota:p.p_nota}};
    }}
});
vm.runInContext(html.slice(html.indexOf('const jornadaEl ='),html.indexOf('function calcularComisionesChofer(')),ctx);
const hoyVenta=new Date().toLocaleDateString('sv-SE',{timeZone:'America/La_Paz'});
const clasica={producto_id:7,nombre:'Agua Clásica',anterior:10,cargas:[[1,20]],saldo:30};
const inventario=[{id:1,productos:[clasica]}];
ctx.unidadSeleccionadaId=1;
ctx.mostrarCargasVenta({hoy:hoyVenta,inventario});
assert.match(ctx.detalleVenta(7,30),/Última carga del día: 20.*Saldo anterior: 10.*Vendidos: 0/);
assert.match(ctx.notaDiaria(inventario),/Saldo final: 30.*Última carga del día: 20/);
clasica.precios=[[5,10,6]];
clasica.saldo=25;
assert.match(ctx.detalleVenta(7,25),/Última carga del día: 20.*Vendidos: 5/);
assert.equal(ctx.detalleVenta(7,30),'');
clasica.cargas=[[1,5],[2,12],[2,8]];
clasica.saldo=30;
assert.match(ctx.notaDiaria(inventario),/Saldo final: 30.*Última carga del día: 20.*\+5 \+20.*Vendidos: 5/);
ctx.unidadSeleccionadaId=2;
assert.equal(ctx.detalleVenta(7,30),'');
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

const informe={archivo:[{ventas:[{id:'a',total:200,comision:142},{id:'b',total:344,comision:0}]}]};
assert.equal(jr.vistaComision(informe,{competencia:5,cobrables:1,facturas:['a']}).neta,96);
assert.equal(jr.vistaComision(informe,{competencia:0,cobrables:0,facturas:[]}).neta,142);
for(const pagina of [html,panel]){
  vm.runInContext(pagina.slice(pagina.indexOf('function plazoPrestamoValido'),pagina.indexOf('function limitarFechaPrestamo')),ctx);
  assert.equal(ctx.plazoPrestamoValido('2026-12-29','2027-01-05'),true);
  assert.equal(ctx.plazoPrestamoValido('2026-12-29','2027-01-06'),false);
}
const sql=leer('liquidacion_diaria_chofer.sql');
assert.equal(sql.match(/^commit;/gm)?.length,1);
assert.ok(sql.trimEnd().endsWith('commit;'));
const dia=(comision,credito_retenido,recuperado)=>jr.vistaComision({
    resumen:{credito_retenido,recuperado,mantenimiento:50},archivo:[{ventas:[{comision,total:500}]}]
},{competencia:0,cobrables:0,facturas:[]});
assert.equal(dia(400,50,0).neta,300);
assert.equal(dia(300,0,50).neta,300);
assert.equal(dia(400,50,20).neta,320);
assert.equal(dia(30,0,0).neta,-20);
assert.match(sql,/public\.aq_comision_revisada/);

const pruebaPromo=vm.createContext({
    productosGlobal:[{id:'p',precio_fabrica:6,precio_venta:12}],
    preciosVenta:{},carritoVenta:{p:6},getTipoClienteActual:()=>'Minorista',
    precioBloqueadoParaCliente:()=>false,renderCatalogoProductos:()=>{}
});
vm.runInContext(html.slice(html.indexOf('function getPrecioBaseProducto'),html.indexOf('function esPrecioMayoristaProducto'))+
    html.slice(html.indexOf('const promosSeis'),html.indexOf('function cambiarCantidad('))+
    html.slice(html.indexOf('function setPrecioVenta('),html.indexOf('function resetPrecioVenta('))+
    html.slice(html.indexOf('function calcularComisionesChofer('),html.indexOf('async function fetchHistorialVentasChofer(')),pruebaPromo);
pruebaPromo.promoSeis('p');
assert.equal(pruebaPromo.getPrecioProducto(pruebaPromo.productosGlobal[0],6),10);
assert.equal(pruebaPromo.calcularComisionesChofer([{entregas_detalles:[{cantidad:6,precio_fabrica:6,precio_unitario:10,comision_unitaria:1}]}]).total,24);
pruebaPromo.quitarPromo('p');
assert.equal(pruebaPromo.getPrecioProducto(pruebaPromo.productosGlobal[0],5),12);
console.log('Promoción y reporte del chofer OK');
