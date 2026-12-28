// Ejecutar desde cualquier carpeta: node pruebas-integracion/probar.js
const fs=require('fs'), path=require('path'), vm=require('vm'), assert=require('assert');
const root=path.resolve(__dirname,'..'), read=f=>fs.readFileSync(path.join(root,f),'utf8'), json=f=>JSON.parse(read(f));
const Galaxia=require('../galaxia/sistema/galaxia-sistema.js'), configurar=require('../motor/aventura/progreso.js');
const p=json('motor/aventura/planetas.json'), objetos=json('galaxia/datos/objetos.json');
const mem=()=>{let d={};return {getItem:k=>d[k]||null,setItem:(k,v)=>d[k]=String(v),removeItem:k=>delete d[k]};};
let n=0;
const ok=(c,msg)=>{assert.ok(c,msg);n++;};
const a={window:null,localStorage:mem(),console,performance,setTimeout,clearTimeout,fetch:async f=>({ok:true,json:async()=>json(f)})};
a.window=a; a.Galaxia=Galaxia; a.ConfigurarAventura=(p,o)=>({...configurar(p,o),storage:a.localStorage});a.Motor={registrar:(id,fn)=>{}};
vm.createContext(a);
for(const f of ['motor/sesion.js','motor/dialogo.js','motor/aventura/aventura.js'])vm.runInContext(read(f),a,{filename:f});
const cfg=json('motor/dialogos/config.json');
const S=a.Motor.Sesion, A=a.Motor.Aventura;
(async()=>{
await A.listo;ok(!!A.g,'Aventura se carga');
for (const name of ['Micaela','MICAÉLA',' dannaé ','DANNAE','Ana Dannaé López','Ana','Micaelita','Danae','']) {
 S.fijarNombre(name);ok(S.coincide(cfg.listas.especiales)===['Micaela','MICAÉLA',' dannaé ','DANNAE','Ana Dannaé López'].includes(name),name+' coincide correctamente');
}
for(const f of fs.readdirSync(path.join(root,'motor/dialogos')).filter(f=>f.endsWith('.json')&&f!=='config.json')){
 const d=json('motor/dialogos/'+f); for (const t of Object.values(d.inicio))ok(d.nodos[t],f+' inicio');
 for(const [id,x] of Object.entries(d.nodos)){
  for(const t of [x.siguiente,x.defecto,...(x.casos||[]).map(c=>c.ir),...(x.opciones||[]).map(c=>c.ir)].filter(Boolean))ok(d.nodos[t],f+'/'+id+' → '+t);
 }
}
for(const id of fs.readdirSync(path.join(root,'personajes'))){
 const dir='personajes/'+id+'/', m=json(dir+'personaje.json'); 
 for(const f of [m.cuerpo.archivo,...Object.values(m.retrato.expresiones),...Object.values(m.retrato.bocas).map(b=>b.archivo)])ok(fs.existsSync(path.join(root,dir,f)),dir+f);
}
// Se ejecuta el motor real de nodos, sustituyendo entrada/temporizador y dibujo por mocks.
async function hablar(world,name){
 const d=new a.Motor.Dialogo({entrada:{},hud:{}}); d.activo=true;d.tok=1;d.cfg=cfg;d.conv=json('motor/dialogos/'+world.dialogo+'.json');d.npc={id:world.npc,nombre:world.guardian,op:{planeta:world.id}};
 const seen=[]; d._limpiarUI=()=>{};d._paginas=async()=>seen.push(d.nodoId);d._esperarAvance=async()=>{};d.cerrar=()=>d.activo=false;
 d._mostrarEntrada=node=>{S.fijarNombre(name);d.pending=d._ir(node.siguiente,1);};
 d._mostrarOpciones=node=>{const o=node.opciones[0];A.efectos(o.efectos,d.npc);d.pending=d._ir(o.ir,1);};
 await d._ir(S.nombre?d.conv.inicio.conNombre:d.conv.inicio.sinNombre,1);
 for(let i=0;d.pending&&i<20;i++){let promise=d.pending;d.pending=null;await promise;}
 ok(!d.activo,'El diálogo termina: '+world.id);return seen;
}
for(const nombre of ['MICAÉLA','dannaé','Ana']){
 A.g.reiniciar();S.borrar();
 for(let i=0;i<p.length;i++){
  const w=p[i], mid=w.id+'-integrada',g=A.g;
  ok(A.puede(w.id),w.id+' desbloqueado en orden');
  if(i+1<p.length)ok(!A.puede(p[i+1].id),'siguiente bloqueado');
  ok(g.mundo.visitar(w.id),'Visita');
  const vistos=await hablar(w,nombre);
  if(i!==3)ok(vistos.includes(nombre==='Ana'?'normal':'especial'),'rama '+nombre+' '+w.id);
  ok(g.misiones.estado(mid)==='activa','Misión activa');
  for(let j=0;j<w.objetos.length;j++){const id=w.id+'-integrada-'+j;ok(g.inventario.recoger(id,w.material),'Recoger');ok(!g.inventario.recoger(id,w.material),'No duplicar');}
  ok(g.misiones.estado(mid)==='completada','Misión completada');
  ok(!g.inventario.tiene(w.premio),'Pendiente de entrega');
  const entrega=await hablar(w,nombre);
  if(i===3)ok(entrega.includes(nombre==='Ana'?'normal':'especial'),'rama final incluso con todas las piezas');
  ok(g.inventario.cantidad(w.premio)===1,'Regalo único');
  ok(g.misiones.estado(mid)==='entregada','Entrega');
  ok(!g.misiones.entregar(mid),'No duplicar premio');
  ok(fs.existsSync(path.join(root,'canciones',w.musica)),'Música disponible');
 }
 ok(A.g.desbloqueos.estaDesbloqueado('escena-final'),'Final accesible con '+nombre);
 const recargado=Galaxia.crear({...configurar(p,objetos),storage:a.localStorage});
 ok(recargado.desbloqueos.estaDesbloqueado('escena-final'),'Progreso persistente');
}
console.log(n+' comprobaciones de integración correctas.');
})().catch(e=>{console.error(e);process.exitCode=1;});
