/*
 * galaxia-sistema.js — inventario, misiones, recompensas, desbloqueos y diálogos.
 * Sin dependencias. Funciona en el navegador (window.Galaxia) y en Node (require).
 * No toca el motor: se le entregan los datos (JSON) y expone eventos para que el motor reaccione.
 *
 *   const g = Galaxia.crear({ objetos, planetas: [...], desbloqueos });
 *   g.inventario.agregar('flor-eterna');
 *   g.misiones.iniciar('jardin-eterno-principal');
 *   g.on('mision:completada', (m) => ...);
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Galaxia = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var VERSION_GUARDADO = 1;
  var CLAVE_POR_DEFECTO = 'galaxia.progreso.v1';

  // ---------- utilidades ----------
  function copiar(o) { return JSON.parse(JSON.stringify(o)); }

  function almacenamientoMemoria() {
    var d = {};
    return {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(d, k) ? d[k] : null; },
      setItem: function (k, v) { d[k] = String(v); },
      removeItem: function (k) { delete d[k]; },
    };
  }

  // localStorage puede lanzar (modo privado, datos bloqueados): se envuelve y se cae a memoria.
  function almacenamientoSeguro(base) {
    var mem = almacenamientoMemoria();
    var vivo = !!base;
    return {
      persistente: function () { return vivo; },
      getItem: function (k) { if (vivo) { try { return base.getItem(k); } catch (e) { vivo = false; } } return mem.getItem(k); },
      setItem: function (k, v) { if (vivo) { try { base.setItem(k, v); return; } catch (e) { vivo = false; } } mem.setItem(k, v); },
      removeItem: function (k) { if (vivo) { try { base.removeItem(k); return; } catch (e) { vivo = false; } } mem.removeItem(k); },
    };
  }

  function estadoInicial() {
    return {
      version: VERSION_GUARDADO,
      inventario: {},        // objetoId -> cantidad
      misiones: {},          // misionId -> { estado, progreso:{objetivoId:n} }
      flags: {},             // clave -> true
      recogidos: {},         // objeto del mundo ya recogido
      vistas: {},            // conversacionId -> veces
      desbloqueados: {},     // id -> true (planetas, portales, escenas)
      planetaActual: null,
    };
  }

  // ---------- fábrica ----------
  function crear(cfg) {
    cfg = cfg || {};
    var clave = cfg.clave || CLAVE_POR_DEFECTO;
    var base = cfg.storage !== undefined ? cfg.storage : (typeof localStorage !== 'undefined' ? localStorage : null);
    var almacen = almacenamientoSeguro(base);
    var autoGuardar = cfg.autoGuardar !== false;

    // -- catálogos
    var objetos = {};
    ((cfg.objetos && cfg.objetos.objetos) || cfg.objetos || []).forEach(function (o) { objetos[o.id] = o; });
    var planetas = {};
    var misionesDef = {};
    var convs = {};
    var personajes = {};
    (cfg.planetas || []).forEach(function (p) {
      planetas[p.id] = p;
      (p.misiones || []).forEach(function (m) { misionesDef[m.id] = m; });
      (p.conversaciones || []).forEach(function (c) { convs[c.id] = c; });
      (p.personajes || []).forEach(function (pj) { personajes[pj.id] = personajes[pj.id] || pj; });
    });
    var reglas = [];
    var d = cfg.desbloqueos || {};
    ['planetas', 'portales', 'escenas'].forEach(function (t) {
      (d[t] || []).forEach(function (r) { var c = copiar(r); c.categoria = t.slice(0, -1) === 'planeta' ? 'planeta' : t === 'portales' ? 'portal' : 'escena'; reglas.push(c); });
    });

    var estado = estadoInicial();

    // -- eventos
    var oyentes = {};
    function on(nombre, fn) { (oyentes[nombre] = oyentes[nombre] || []).push(fn); return function () { off(nombre, fn); }; }
    function off(nombre, fn) { oyentes[nombre] = (oyentes[nombre] || []).filter(function (f) { return f !== fn; }); }
    function emitir(nombre, datos) {
      ['*', nombre].forEach(function (n) {
        (oyentes[n] || []).slice().forEach(function (fn) { try { fn(datos, nombre); } catch (e) { if (typeof console !== 'undefined') console.error('[galaxia] oyente', nombre, e); } });
      });
    }

    // -- persistencia
    function guardar() {
      try { almacen.setItem(clave, JSON.stringify(estado)); emitir('guardado', { clave: clave }); return true; }
      catch (e) { return false; }
    }
    function cambiado() { if (autoGuardar) guardar(); }
    function cargar() {
      var crudo = null;
      try { crudo = almacen.getItem(clave); } catch (e) { crudo = null; }
      if (!crudo) return false;
      try {
        var s = JSON.parse(crudo);
        if (!s || typeof s !== 'object' || s.version !== VERSION_GUARDADO) return false;
        var nuevo = estadoInicial();
        Object.keys(nuevo).forEach(function (k) { if (s[k] === undefined) return; if (k === 'planetaActual' ? (s[k] === null || typeof s[k] === 'string') : typeof s[k] === typeof nuevo[k]) nuevo[k] = s[k]; });
        estado = nuevo;
        // descarta ids que ya no existen en los datos
        Object.keys(estado.inventario).forEach(function (id) { if (!objetos[id] || !(estado.inventario[id] > 0)) delete estado.inventario[id]; });
        Object.keys(estado.misiones).forEach(function (id) { if (!misionesDef[id]) delete estado.misiones[id]; });
        return true;
      } catch (e) { return false; }
    }

    // -- condiciones (compartidas por diálogos, misiones y desbloqueos)
    function cumple(c) {
      if (!c) return true;
      var i, k;
      if (c.objetos) {
        if (Array.isArray(c.objetos)) { for (i = 0; i < c.objetos.length; i++) if (inventario.cantidad(c.objetos[i]) < 1) return false; }
        else for (k in c.objetos) if (inventario.cantidad(k) < c.objetos[k]) return false;
      }
      if (c.flags) for (i = 0; i < c.flags.length; i++) if (!estado.flags[c.flags[i]]) return false;
      if (c.noFlags) for (i = 0; i < c.noFlags.length; i++) if (estado.flags[c.noFlags[i]]) return false;
      if (c.misiones) for (k in c.misiones) {
        var ok = [].concat(c.misiones[k]);
        if (ok.indexOf(misiones.estado(k)) < 0) return false;
      }
      if (c.desbloqueados) for (i = 0; i < c.desbloqueados.length; i++) if (!estado.desbloqueados[c.desbloqueados[i]]) return false;
      return true;
    }

    // ================= INVENTARIO =================
    var inventario = {
      def: function (id) { return objetos[id] || null; },
      cantidad: function (id) { return estado.inventario[id] || 0; },
      tiene: function (id, n) { return inventario.cantidad(id) >= (n || 1); },
      lista: function () {
        return Object.keys(estado.inventario).map(function (id) { return Object.assign({ cantidad: estado.inventario[id] }, objetos[id]); });
      },
      agregar: function (id, n) {
        n = n === undefined ? 1 : n;
        var o = objetos[id];
        if (!o || !(n > 0)) return 0;
        var max = o.unico ? 1 : (o.maximo || Infinity);
        var antes = estado.inventario[id] || 0;
        var despues = Math.min(max, antes + n);
        var ganado = despues - antes;
        if (ganado <= 0) return 0;
        estado.inventario[id] = despues;
        emitir('objeto:ganado', { id: id, cantidad: ganado, total: despues, objeto: o });
        misiones.evento('objeto:' + id, ganado, true);
        misiones._revisarRecoger();
        desbloqueos.revisar();
        cambiado();
        return ganado;
      },
      quitar: function (id, n) {
        n = n === undefined ? 1 : n;
        if (!inventario.tiene(id, n)) return false;
        estado.inventario[id] -= n;
        if (estado.inventario[id] <= 0) delete estado.inventario[id];
        emitir('objeto:perdido', { id: id, cantidad: n });
        cambiado();
        return true;
      },
      // Recoge un objeto colocado en el mundo (una sola vez). 'puntoId' identifica el punto del mundo.
      recoger: function (puntoId, objetoId) {
        if (estado.recogidos[puntoId]) return false;
        if (inventario.agregar(objetoId, 1) <= 0) return false;
        estado.recogidos[puntoId] = true;
        emitir('objeto:recogido', { punto: puntoId, id: objetoId });
        cambiado();
        return true;
      },
      yaRecogido: function (puntoId) { return !!estado.recogidos[puntoId]; },
    };

    // ================= MISIONES =================
    function reg(id) { return estado.misiones[id]; }
    function objetivosDe(id) { return (misionesDef[id] && misionesDef[id].objetivos) || []; }
    function progresoObjetivo(mid, ob) {
      var r = reg(mid), p = r && r.progreso[ob.id] || 0;
      var meta = ob.cantidad || 1;
      return { id: ob.id, texto: ob.texto, tipo: ob.tipo, progreso: Math.min(p, meta), meta: meta, estado: p >= meta ? 'completado' : 'pendiente' };
    }

    var misiones = {
      def: function (id) { return misionesDef[id] || null; },
      estado: function (id) { var r = reg(id); return r ? r.estado : 'inactiva'; },
      puedeIniciar: function (id) { var m = misionesDef[id]; return !!m && misiones.estado(id) === 'inactiva' && cumple(m.requiere); },
      iniciar: function (id) {
        if (!misiones.puedeIniciar(id)) return false;
        estado.misiones[id] = { estado: 'activa', progreso: {} };
        emitir('mision:iniciada', { id: id, mision: misionesDef[id] });
        misiones._revisarRecoger();
        misiones._evaluar(id);
        cambiado();
        return true;
      },
      // Registra un evento ("conversacion:x", "visitar:y", "objeto:z"...). Avanza objetivos pendientes de misiones activas.
      evento: function (nombre, n, interno) {
        n = n === undefined ? 1 : n;
        var tocadas = [];
        Object.keys(estado.misiones).forEach(function (mid) {
          var r = estado.misiones[mid];
          if (r.estado !== 'activa') return;
          objetivosDe(mid).forEach(function (ob) {
            if (ob.tipo === 'recoger' || ob.evento !== nombre) return;
            var meta = ob.cantidad || 1, p = r.progreso[ob.id] || 0;
            if (p >= meta) return;
            r.progreso[ob.id] = Math.min(meta, p + n);
            emitir('objetivo:progreso', { mision: mid, objetivo: progresoObjetivo(mid, ob) });
            if (r.progreso[ob.id] >= meta) emitir('objetivo:completado', { mision: mid, objetivo: progresoObjetivo(mid, ob) });
            if (tocadas.indexOf(mid) < 0) tocadas.push(mid);
          });
        });
        tocadas.forEach(misiones._evaluar);
        if (tocadas.length && !interno) cambiado();
        return tocadas.length > 0;
      },
      _revisarRecoger: function () {
        Object.keys(estado.misiones).forEach(function (mid) {
          var r = estado.misiones[mid];
          if (r.estado !== 'activa') return;
          var cambio = false;
          objetivosDe(mid).forEach(function (ob) {
            if (ob.tipo !== 'recoger') return;
            var meta = ob.cantidad || 1, antes = r.progreso[ob.id] || 0;
            var ahora = Math.max(antes, Math.min(meta, inventario.cantidad(ob.objeto)));
            if (ahora !== antes) {
              r.progreso[ob.id] = ahora; cambio = true;
              emitir('objetivo:progreso', { mision: mid, objetivo: progresoObjetivo(mid, ob) });
              if (ahora >= meta) emitir('objetivo:completado', { mision: mid, objetivo: progresoObjetivo(mid, ob) });
            }
          });
          if (cambio) misiones._evaluar(mid);
        });
      },
      _evaluar: function (mid) {
        var r = reg(mid);
        if (!r || r.estado !== 'activa') return;
        var todos = objetivosDe(mid).every(function (ob) { return (r.progreso[ob.id] || 0) >= (ob.cantidad || 1); });
        if (!todos) return;
        r.estado = 'completada';
        emitir('mision:completada', { id: mid, mision: misionesDef[mid] });
        if (misionesDef[mid].entrega === 'automatica') misiones.entregar(mid);
      },
      // Entrega las recompensas: completada -> entregada. Solo una vez.
      entregar: function (mid) {
        var r = reg(mid);
        if (!r || r.estado !== 'completada') return false;
        r.estado = 'entregada';           // se marca antes para evitar doble entrega por reentrada
        var m = misionesDef[mid], dadas = [];
        (m.recompensas || []).forEach(function (rec) { if (recompensas.aplicar(rec)) dadas.push(rec); });
        emitir('mision:entregada', { id: mid, mision: m, recompensas: dadas });
        desbloqueos.revisar();
        cambiado();
        return true;
      },
      detalle: function (mid) {
        var m = misionesDef[mid]; if (!m) return null;
        return {
          id: mid, titulo: m.titulo, descripcion: m.descripcion, tipo: m.tipo, planeta: m.planeta,
          estado: misiones.estado(mid),
          objetivos: (m.objetivos || []).map(function (ob) { return progresoObjetivo(mid, ob); }),
          recompensas: m.recompensas || [],
        };
      },
      // filtro: 'activa' | 'completada' | 'entregada' | undefined (todas las empezadas)
      lista: function (filtro) {
        return Object.keys(estado.misiones).filter(function (id) { return !filtro || estado.misiones[id].estado === filtro; }).map(misiones.detalle);
      },
    };

    // ================= RECOMPENSAS =================
    var recompensas = {
      aplicar: function (rec) {
        switch (rec.tipo) {
          case 'objeto': return inventario.agregar(rec.objeto, rec.cantidad || 1) > 0 || inventario.tiene(rec.objeto);
          case 'flag': estado.flags[rec.clave] = true; emitir('flag', { clave: rec.clave }); return true;
          case 'desbloqueo': case 'escena': case 'portal': return desbloqueos.forzar(rec.id);
          default: return false;
        }
      },
    };

    // ================= DESBLOQUEOS =================
    var desbloqueos = {
      estaDesbloqueado: function (id) { return !!estado.desbloqueados[id]; },
      forzar: function (id) {
        if (estado.desbloqueados[id]) return false;
        estado.desbloqueados[id] = true;
        var r = reglas.filter(function (x) { return x.id === id; })[0] || { id: id, categoria: 'otro' };
        emitir('desbloqueo', { id: id, categoria: r.categoria, nombre: r.nombre, destino: r.destino });
        return true;
      },
      // Evalúa todas las reglas hasta que no cambie nada (hay reglas que dependen de otras).
      revisar: function () {
        var nuevos = [], cambio = true, guardia = 0;
        while (cambio && guardia++ < 20) {
          cambio = false;
          reglas.forEach(function (r) {
            if (estado.desbloqueados[r.id]) return;
            if (cumple(r.requiere)) { desbloqueos.forzar(r.id); nuevos.push(r.id); cambio = true; }
          });
        }
        return nuevos;
      },
      lista: function (categoria) {
        return reglas.filter(function (r) { return !categoria || r.categoria === categoria; }).map(function (r) {
          return Object.assign({}, r, { desbloqueado: !!estado.desbloqueados[r.id] });
        });
      },
    };

    // ================= DIÁLOGOS =================
    function aplicarEfecto(e, ctx) {
      switch (e.tipo) {
        case 'iniciarMision': return misiones.iniciar(e.mision);
        case 'entregarMision': return misiones.entregar(e.mision);
        case 'flag': estado.flags[e.clave] = true; emitir('flag', { clave: e.clave }); return true;
        case 'darObjeto': return inventario.agregar(e.objeto, e.cantidad || 1) > 0;
        case 'quitarObjeto': return inventario.quitar(e.objeto, e.cantidad || 1);
        case 'evento': return misiones.evento(e.nombre);
        default: return false;
      }
    }

    var dialogos = {
      def: function (id) { return convs[id] || null; },
      // Conversaciones que el personaje puede ofrecer ahora, de mayor a menor prioridad.
      disponibles: function (personajeId) {
        return Object.keys(convs).map(function (id) { return convs[id]; }).filter(function (c) {
          if (c.personaje !== personajeId) return false;
          if (c.unica && estado.vistas[c.id]) return false;
          return cumple(c.condicion);
        }).sort(function (a, b) { return (b.prioridad || 0) - (a.prioridad || 0); });
      },
      mejor: function (personajeId) { return dialogos.disponibles(personajeId)[0] || null; },
      hablarCon: function (personajeId) { var c = dialogos.mejor(personajeId); return c ? dialogos.iniciar(c.id) : null; },
      iniciar: function (convId) {
        var c = convs[convId]; if (!c) return null;
        var actual = c.inicio, terminado = false;
        function nodo() { return c.nodos[actual]; }
        function entrar(id) {
          actual = id;
          var n = nodo();
          if (n && n.efectos) n.efectos.forEach(function (e) { aplicarEfecto(e); });
        }
        function fin() {
          if (terminado) return;
          terminado = true;
          estado.vistas[c.id] = (estado.vistas[c.id] || 0) + 1;
          emitir('conversacion:terminada', { id: c.id, personaje: c.personaje });
          misiones.evento('conversacion:' + c.id, 1, true);
          misiones.evento('hablar:' + c.personaje, 1, true);
          desbloqueos.revisar();
          cambiado();
        }
        entrar(c.inicio);
        emitir('conversacion:iniciada', { id: c.id, personaje: c.personaje });
        var runner = {
          conversacion: c,
          get terminado() { return terminado; },
          // nodo actual con las opciones visibles (las de 'condicion' que no se cumplen se ocultan)
          actual: function () {
            if (terminado) return null;
            var n = nodo();
            var ops = (n.opciones || []).map(function (o, i) { return { indice: i, texto: o.texto, o: o }; })
              .filter(function (x) { return cumple(x.o.condicion); })
              .map(function (x) { return { indice: x.indice, texto: x.texto }; });
            return { id: n.id, personaje: c.personaje, expresion: n.expresion, texto: n.texto, opciones: ops, esperaOpcion: ops.length > 0 };
          },
          avanzar: function () {
            if (terminado) return null;
            var n = nodo();
            if (n.opciones && n.opciones.length) return runner.actual();   // hay que elegir
            if (n.siguiente) entrar(n.siguiente); else fin();
            return runner.actual();
          },
          elegir: function (indice) {
            if (terminado) return null;
            var n = nodo(), o = n.opciones && n.opciones[indice];
            if (!o || !cumple(o.condicion)) return runner.actual();
            (o.efectos || []).forEach(function (e) { aplicarEfecto(e); });
            if (o.siguiente) entrar(o.siguiente); else fin();
            return runner.actual();
          },
        };
        return runner;
      },
    };

    // ================= MUNDO / VIAJE =================
    var mundo = {
      planetaActual: function () { return estado.planetaActual; },
      // Viaja a un planeta si está desbloqueado. Emite el evento visitar:<id>.
      visitar: function (id) {
        if (!planetas[id] || !desbloqueos.estaDesbloqueado(id)) return false;
        estado.planetaActual = id;
        emitir('planeta:visitado', { id: id });
        misiones.evento('visitar:' + id, 1, true);
        cambiado();
        return true;
      },
      planeta: function (id) { return planetas[id] || null; },
      planetas: function () { return Object.keys(planetas).map(function (k) { return planetas[k]; }).sort(function (a, b) { return a.orden - b.orden; }); },
      personaje: function (id) { return personajes[id] || null; },
    };

    function reiniciar() {
      estado = estadoInicial();
      try { almacen.removeItem(clave); } catch (e) { /* nada */ }
      desbloqueos.revisar();
      emitir('reiniciado', {});
      cambiado();
    }

    // arranque: carga lo guardado y reevalúa desbloqueos (por si cambiaron los datos)
    var cargado = cargar();
    var silencio = autoGuardar; autoGuardar = false;
    desbloqueos.revisar();
    misiones._revisarRecoger();
    autoGuardar = silencio;
    if (!cargado) cambiado();

    return {
      version: VERSION_GUARDADO,
      inventario: inventario, misiones: misiones, recompensas: recompensas,
      desbloqueos: desbloqueos, dialogos: dialogos, mundo: mundo,
      flag: function (k) { return !!estado.flags[k]; },
      poner: function (k) { estado.flags[k] = true; cambiado(); },
      cumple: cumple,
      on: on, off: off,
      guardar: guardar, cargar: cargar, reiniciar: reiniciar,
      cargadoDeAlmacen: cargado,
      persistente: function () { return almacen.persistente(); },
      exportar: function () { return copiar(estado); },
    };
  }

  return { crear: crear, VERSION_GUARDADO: VERSION_GUARDADO, CLAVE_POR_DEFECTO: CLAVE_POR_DEFECTO };
});
