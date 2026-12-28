/*
 * galaxia-ambiente.js — sistema ambiental reutilizable (Three.js r128).
 * Día/tarde/noche, luz dinámica, sombras, nubes, estrellas, partículas, viento y audio por planeta.
 * Cada planeta se describe con un perfil JSON; los recursos se cargan al entrar y se liberan al salir.
 *
 *   const amb = GalaxiaAmbiente.crear({ THREE, escena, camara, renderer });
 *   await amb.entrar('jardin-eterno');     // o un objeto perfil
 *   amb.actualizar(dt);                    // en el bucle del escenario
 *   amb.salir();                           // libera todo lo del planeta
 *   amb.liberar();                         // al destruir el escenario
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GalaxiaAmbiente = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var GLOBAL = typeof self !== 'undefined' ? self : globalThis;
  var CLAVE_CALIDAD = 'galaxia.calidad.v1';
  var NIVELES = ['baja', 'media', 'alta'];

  // factor: multiplica nubes, estrellas y partículas · sombras: tamaño del mapa (0 = sin sombras)
  var CALIDADES = {
    baja:  { factor: 0.25, pixelRatio: 1,   sombras: 0,    luces: 1, texturaMax: 512,  cadaFrames: 2, segmentos: 24 },
    media: { factor: 0.6,  pixelRatio: 1.5, sombras: 1024, luces: 2, texturaMax: 1024, cadaFrames: 1, segmentos: 40 },
    alta:  { factor: 1,    pixelRatio: 2,   sombras: 2048, luces: 4, texturaMax: 2048, cadaFrames: 1, segmentos: 64 },
  };

  var FASES_BASE = {
    dia:   { cenit: '#3f8fe0', horizonte: '#bfe3ff', nieblaDensidad: 0.0035, solColor: '#fff4d6', solIntensidad: 1.1, hemiCielo: '#cfe8ff', hemiSuelo: '#5b7a4a', hemiIntensidad: 0.65, nubesColor: '#ffffff', nubesOpacidad: 0.9, estrellas: 0 },
    tarde: { cenit: '#6a5acd', horizonte: '#ffb27a', nieblaDensidad: 0.0045, solColor: '#ffb36b', solIntensidad: 0.95, hemiCielo: '#ffd9b0', hemiSuelo: '#6b5a3a', hemiIntensidad: 0.5, nubesColor: '#ffc9a0', nubesOpacidad: 0.9, estrellas: 0.1 },
    noche: { cenit: '#050818', horizonte: '#1b2756', nieblaDensidad: 0.004, solColor: '#a9bfff', solIntensidad: 0.35, hemiCielo: '#2a3a7a', hemiSuelo: '#10170c', hemiIntensidad: 0.35, nubesColor: '#3a4a80', nubesOpacidad: 0.5, estrellas: 1 },
  };
  var PUNTOS_BASE = [{ h: 5, fase: 'noche' }, { h: 8, fase: 'dia' }, { h: 15, fase: 'dia' }, { h: 18.5, fase: 'tarde' }, { h: 21, fase: 'noche' }];
  var HORA_FASE = { dia: 12, tarde: 18.5, noche: 23.5 };
  var CLAVES_COLOR = ['cenit', 'horizonte', 'nieblaColor', 'solColor', 'hemiCielo', 'hemiSuelo', 'nubesColor'];
  var CLAVES_NUM = ['nieblaDensidad', 'solIntensidad', 'hemiIntensidad', 'nubesOpacidad', 'estrellas'];

  // ---------- utilidades ----------
  function lerp(a, b, k) { return a + (b - a) * k; }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function suave(a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function semilla(texto) { var h = 2166136261; for (var i = 0; i < texto.length; i++) { h ^= texto.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function azar(s) { return function () { s |= 0; s = (s + 0x6D2B79F5) | 0; var t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function esMovil() {
    var n = GLOBAL.navigator || {};
    return /Android|iPhone|iPad|iPod|Mobile/i.test(n.userAgent || '') || (GLOBAL.matchMedia && GLOBAL.matchMedia('(pointer:coarse)').matches && Math.min(GLOBAL.innerWidth || 0, GLOBAL.innerHeight || 0) < 820);
  }
  function detectarCalidad() {
    var n = GLOBAL.navigator || {}, nucleos = n.hardwareConcurrency || 4, mem = n.deviceMemory || 4;
    if (esMovil()) return nucleos >= 8 && mem >= 6 ? 'media' : 'baja';
    return nucleos >= 8 && mem >= 8 ? 'alta' : 'media';
  }
  function almacenSeguro(base) {
    return {
      get: function (k) { try { return base ? base.getItem(k) : null; } catch (e) { return null; } },
      set: function (k, v) { try { if (base) base.setItem(k, v); } catch (e) { /* sin almacenamiento */ } },
    };
  }

  // ---------- registro de recursos a liberar ----------
  function Recursos() { this.l = []; }
  Recursos.prototype.add = function (x) { this.l.push(x); return x; };
  Recursos.prototype.liberar = function () {
    var l = this.l.splice(0).reverse();
    for (var i = 0; i < l.length; i++) { try { disponer(l[i]); } catch (e) { /* un fallo no impide liberar el resto */ } }
  };
  function disponer(x) {
    if (!x) return;
    if (typeof x === 'function') { x(); return; }
    if (x.isObject3D) {
      if (x.parent) x.parent.remove(x);
      x.traverse(function (o) {
        if (o.geometry) o.geometry.dispose();
        if (o.material) [].concat(o.material).forEach(function (m) { m.dispose(); });   // las texturas se liberan aparte (caché con conteo)
        if (o.isLight && o.shadow) o.shadow.dispose();
      });
      return;
    }
    if (x.dispose) x.dispose();
  }

  // ---------- audio ----------
  function liberarAudio(a) { try { a.pause(); a.removeAttribute('src'); a.load(); } catch (e) { /* ya liberado */ } }

  function crearSonido(emitir) {
    var pistas = [], master = 1, silencio = false, ocultas = [];
    var gestos = ['pointerdown', 'keydown', 'touchend'];

    function volumenReal(p) { return clamp(p.vol * p.nivel * p.peso * (silencio ? 0 : master), 0, 1); }
    function reproducir(p) {
      if (p.liberando || p.fallo) return;
      var r; try { r = p.a.play(); } catch (e) { return; }
      if (r && r.then) r.then(function () { p.esperando = false; }, function (err) { if (err && err.name === 'NotAllowedError') p.esperando = true; });
    }
    function reintentar() { pistas.forEach(function (p) { if (p.esperando) reproducir(p); }); }
    gestos.forEach(function (g) { try { GLOBAL.addEventListener(g, reintentar, { passive: true }); } catch (e) { /* sin ventana */ } });
    function visibilidad() {
      if (document.hidden) { ocultas = pistas.filter(function (p) { return !p.a.paused; }); ocultas.forEach(function (p) { p.a.pause(); }); }
      else { ocultas.forEach(reproducir); ocultas = []; }
    }
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', visibilidad);

    function nueva(desc, opts) {
      if (!desc || !desc.src) return null;
      var a = new GLOBAL.Audio();
      a.loop = true; a.preload = 'auto'; a.volume = 0;
      var p = { id: desc.id || desc.src, a: a, vol: desc.volumen === undefined ? 0.5 : desc.volumen, nivel: 0, objetivo: 1, seg: opts.entrada || 2, peso: 1, cuando: desc.cuando || null, tipo: opts.tipo, liberando: false, fallo: false, esperando: false };
      a.addEventListener('error', function () {
        if (p.liberando || !a.getAttribute('src')) return;      // un error al soltar el recurso no cuenta
        p.fallo = true; emitir('audio:error', { src: desc.src });
        if (GLOBAL.console) console.warn('[ambiente] no se pudo cargar el audio', desc.src);
      });
      a.src = (opts.base || '') + desc.src;
      pistas.push(p); reproducir(p);
      return p;
    }
    function soltar(p, seg) { p.liberando = true; p.objetivo = 0; p.seg = seg === undefined ? 1.5 : seg; }

    return {
      cambiar: function (def, base, entrada) {
        pistas.forEach(function (p) { soltar(p, entrada); });
        if (!def) return;
        if (def.musica) nueva(def.musica, { tipo: 'musica', base: base, entrada: entrada });
        (def.bucles || []).forEach(function (b) { nueva(b, { tipo: 'bucle', base: base, entrada: entrada }); });
      },
      liberar: function (seg) { pistas.forEach(function (p) { soltar(p, seg); }); },
      destruir: function () { pistas.forEach(function (p) { p.liberando = true; liberarAudio(p.a); }); pistas = []; ocultas = []; gestos.forEach(function (g) { if (GLOBAL.removeEventListener) GLOBAL.removeEventListener(g, reintentar); }); if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', visibilidad); },
      actualizar: function (dt, pesos) {
        for (var i = pistas.length - 1; i >= 0; i--) {
          var p = pistas[i];
          if (p.cuando && pesos) { var w = 0; p.cuando.forEach(function (f) { w += pesos[f] || 0; }); p.peso = clamp(w, 0, 1); } else p.peso = 1;
          var paso = dt / Math.max(0.05, p.seg);
          p.nivel = p.objetivo > p.nivel ? Math.min(p.objetivo, p.nivel + paso) : Math.max(p.objetivo, p.nivel - paso);
          if (p.liberando && p.nivel <= 0.001) { liberarAudio(p.a); pistas.splice(i, 1); continue; }
          try { p.a.volume = volumenReal(p); } catch (e) { /* sin audio */ }
        }
      },
      poner: function (o) { if (o.volumen !== undefined) master = clamp(o.volumen, 0, 1); if (o.silencio !== undefined) silencio = !!o.silencio; },
      reintentar: reintentar,
      vivos: function () { return pistas.length; },
      lista: function () { return pistas.map(function (p) { return { id: p.id, tipo: p.tipo, nivel: +p.nivel.toFixed(2), peso: +p.peso.toFixed(2), sonando: !p.a.paused, fallo: p.fallo, liberando: p.liberando }; }); },
    };
  }

  // =========================================================
  function crear(cfg) {
    var THREE = cfg.THREE || GLOBAL.THREE;
    if (!THREE) throw new Error('GalaxiaAmbiente: falta THREE');
    var escena = cfg.escena, camara = cfg.camara, renderer = cfg.renderer;
    if (!escena || !camara || !renderer) throw new Error('GalaxiaAmbiente: se necesitan escena, camara y renderer');
    var almacen = almacenSeguro(cfg.almacenamiento !== undefined ? cfg.almacenamiento : (typeof localStorage !== 'undefined' ? localStorage : null));
    var rutaPerfiles = cfg.rutaPerfiles || 'datos/ambiente/{id}.json';
    var perfilesConocidos = cfg.perfiles || {};
    var rutaBase = cfg.rutaBase || '';
    var autoajuste = cfg.autoajuste !== false;

    // ---- eventos
    var oyentes = {};
    function on(n, f) { (oyentes[n] = oyentes[n] || []).push(f); return function () { off(n, f); }; }
    function off(n, f) { oyentes[n] = (oyentes[n] || []).filter(function (x) { return x !== f; }); }
    function emitir(n, d) { ['*', n].forEach(function (k) { (oyentes[k] || []).slice().forEach(function (f) { try { f(d, n); } catch (e) { if (GLOBAL.console) console.error(e); } }); }); }

    var sonido = crearSonido(emitir);

    // ---- estado general
    var cal = CALIDADES.media, nivel = 'media';
    var actual = null, tokenEntrada = 0;
    var hora = 12, ciclo = { activo: true, duracion: 240 }, tween = null;
    var tiempo = 0, fase = 'dia', pesos = { dia: 1, tarde: 0, noche: 0 };
    var seguido = null, centro = new THREE.Vector3();
    var viento = { direccion: 30, fuerza: 0.3, rafagas: 0.3, frecuencia: 0.25, valor: 0, vector: new THREE.Vector3() };
    var uOnda = { uVT: { value: 0 }, uVF: { value: 0 }, uVD: { value: new THREE.Vector2(1, 0) } };
    var fpsMuestra = { acum: 0, n: 0, bajos: 0, enfriar: 0 }, fpsActual = 60;
    var cacheTex = new Map();
    var pixelBase = GLOBAL.devicePixelRatio || 1;

    // =========================================================
    // Texturas: caché con conteo de referencias + reducción según calidad
    // =========================================================
    function codificar(t) { if (renderer.outputEncoding === THREE.sRGBEncoding) t.encoding = THREE.sRGBEncoding; return t; }
    function cargarImagen(url) {
      return new Promise(function (ok) {
        var img = new GLOBAL.Image(); img.crossOrigin = 'anonymous';
        img.onload = function () {
          var m = cal.texturaMax, w = img.width, h = img.height;
          var tex;
          if (Math.max(w, h) > m) {
            var s = m / Math.max(w, h), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
            c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); tex = new THREE.CanvasTexture(c);
          } else { tex = new THREE.Texture(img); tex.needsUpdate = true; }
          ok(codificar(tex));
        };
        img.onerror = function () { if (GLOBAL.console) console.warn('[ambiente] textura no encontrada', url); ok(null); };
        img.src = url;
      });
    }
    function texturaUrl(url, rec) {
      var e = cacheTex.get(url);
      if (!e) { e = { refs: 0, p: cargarImagen(rutaBase + url) }; cacheTex.set(url, e); }
      e.refs++;
      rec.add(function () { e.refs--; if (e.refs <= 0) { cacheTex.delete(url); e.p.then(function (t) { if (t) t.dispose(); }); } });
      return e.p;
    }

    function lienzo(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
    function texturaProcedural(def, rnd) {
      var tipo = def.tipo || 'ruido', col = def.colores || ['#808080', '#a0a0a0'], c = lienzo(256, 256), x = c.getContext('2d'), i;
      x.fillStyle = col[0]; x.fillRect(0, 0, 256, 256);
      if (tipo === 'cesped') { for (i = 0; i < 2600; i++) { x.fillStyle = col[1 + Math.floor(rnd() * (col.length - 1))]; var px = rnd() * 256, py = rnd() * 256; x.fillRect(px, py, 1.5, 3 + rnd() * 5); } }
      else if (tipo === 'mosaico') { for (var a = 0; a < 8; a++) for (var b = 0; b < 8; b++) { x.fillStyle = col[(a + b) % col.length]; x.fillRect(a * 32, b * 32, 31, 31); } }
      else if (tipo === 'cuadricula') { x.strokeStyle = col[1] || '#fff'; x.globalAlpha = 0.55; x.lineWidth = 1.5; for (i = 0; i <= 256; i += 32) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, 256); x.moveTo(0, i); x.lineTo(256, i); x.stroke(); } x.globalAlpha = 1; for (i = 0; i < 28; i++) { x.fillStyle = col[1] || '#fff'; x.globalAlpha = 0.25; x.fillRect(Math.floor(rnd() * 8) * 32, Math.floor(rnd() * 8) * 32, 32, 32); } x.globalAlpha = 1; }
      else { for (i = 0; i < 1800; i++) { x.fillStyle = col[rnd() < 0.5 ? 0 : (1 % col.length)]; x.globalAlpha = 0.25 + rnd() * 0.4; x.fillRect(rnd() * 256, rnd() * 256, 2 + rnd() * 5, 2 + rnd() * 5); } x.globalAlpha = 1; }
      var t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return codificar(t);
    }
    function texturaNube(rnd) {
      var c = lienzo(128, 64), x = c.getContext('2d'), i;
      for (i = 0; i < 9; i++) {
        var cx = 24 + rnd() * 80, cy = 26 + rnd() * 14, r = 14 + rnd() * 16, g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
        g.addColorStop(0, 'rgba(255,255,255,0.55)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.beginPath(); x.arc(cx, cy, r, 0, 7); x.fill();
      }
      return new THREE.CanvasTexture(c);
    }
    function texturaForma(forma) {
      var c = lienzo(64, 64), x = c.getContext('2d'), g;
      if (forma === 'petalo') {
        x.fillStyle='#fff'; x.beginPath(); x.moveTo(7,49); x.bezierCurveTo(15,27,47,1,57,17); x.bezierCurveTo(66,35,30,56,7,49); x.fill();
      } else if (forma === 'cuadrado') { x.fillStyle = '#fff'; x.fillRect(8, 8, 48, 48); }
      else if (forma === 'estrella' || forma === 'chispa') {
        g = x.createRadialGradient(32, 32, 0, 32, 32, 30); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64);
        x.fillStyle = '#fff'; x.beginPath(); x.moveTo(32, 2); x.lineTo(37, 27); x.lineTo(62, 32); x.lineTo(37, 37); x.lineTo(32, 62); x.lineTo(27, 37); x.lineTo(2, 32); x.lineTo(27, 27); x.closePath(); x.fill();
      } else { g = x.createRadialGradient(32, 32, 0, 32, 32, 30); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.4, 'rgba(255,255,255,0.7)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); }
      return new THREE.CanvasTexture(c);
    }

    // =========================================================
    // Fases y hora
    // =========================================================
    function parsearFase(nombre, def) {
      var m = Object.assign({}, FASES_BASE[nombre], def || {}), o = {};
      if (!m.nieblaColor) m.nieblaColor = m.horizonte;
      CLAVES_COLOR.forEach(function (k) { o[k] = new THREE.Color(m[k]); });
      CLAVES_NUM.forEach(function (k) { o[k] = m[k]; });
      return o;
    }
    function mezclar(a, b, k, out) {
      CLAVES_COLOR.forEach(function (c) { out[c].copy(a[c]).lerp(b[c], k); });
      CLAVES_NUM.forEach(function (n) { out[n] = lerp(a[n], b[n], k); });
    }
    function segmentoDeHora(puntos, h) {
      var n = puntos.length, i, A, B, ha, hb;
      for (i = 0; i < n; i++) {
        A = puntos[i]; B = puntos[(i + 1) % n];
        ha = A.h; hb = B.h + (i === n - 1 ? 24 : 0);
        var hh = (h < puntos[0].h && i === n - 1) ? h + 24 : h;
        if (hh >= ha && hh < hb) return { a: A, b: B, k: (hh - ha) / (hb - ha) };
      }
      return { a: puntos[0], b: puntos[0], k: 0 };
    }
    function dirsAstros(h) {
      var a;
      if (h >= 6 && h < 19.5) a = (h - 6) / 13.5 * Math.PI;
      else { var hh = h >= 19.5 ? h - 19.5 : h + 4.5; a = Math.PI + hh / 10.5 * Math.PI; }
      return new THREE.Vector3(Math.cos(a), Math.sin(a), 0.35).normalize();
    }

    // =========================================================
    // Viento
    // =========================================================
    function actualizarViento(t) {
      var f = viento.frecuencia * 6.2832;
      var r = 0.5 * Math.sin(t * f) + 0.3 * Math.sin(t * f * 2.7 + 1.7) + 0.2 * Math.sin(t * f * 0.45 + 4);
      viento.valor = Math.max(0, viento.fuerza + viento.rafagas * r);
      var d = viento.direccion * Math.PI / 180;
      viento.vector.set(Math.cos(d) * viento.valor, 0, Math.sin(d) * viento.valor);
      uOnda.uVT.value = t; uOnda.uVF.value = viento.valor; uOnda.uVD.value.set(Math.cos(d), Math.sin(d));
    }

    // =========================================================
    // Construcción de las partes de un planeta
    // =========================================================
    var VS_PUNTOS = 'attribute float tam; attribute vec3 cc; varying vec3 vC; uniform float uPR; uniform float uEsc;\n' +
      'void main(){ vC = cc; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = max(1.0, tam * uEsc / max(0.1, -mv.z)); gl_Position = projectionMatrix * mv; }';
    var FS_PUNTOS = 'uniform sampler2D uMapa; uniform float uAlpha; varying vec3 vC;\n' +
      'void main(){ float a = texture2D(uMapa, gl_PointCoord).a * uAlpha; if (a < 0.01) discard; gl_FragColor = vec4(vC, a); }';

    function construirCielo(e) {
      var rec = e.partes.cielo = new Recursos();
      var R = camara.far * 0.45;
      var mat = new THREE.ShaderMaterial({
        side: THREE.BackSide, depthWrite: false, fog: false,
        uniforms: { cenit: { value: new THREE.Color() }, horizonte: { value: new THREE.Color() }, solDir: { value: new THREE.Vector3(0, 1, 0) }, lunaDir: { value: new THREE.Vector3(0, -1, 0) }, solColor: { value: new THREE.Color() }, dia: { value: 1 } },
        vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: 'uniform vec3 cenit; uniform vec3 horizonte; uniform vec3 solDir; uniform vec3 lunaDir; uniform vec3 solColor; uniform float dia; varying vec3 vP;\n' +
          'void main(){ vec3 d = normalize(vP); float h = d.y; float t = pow(clamp(h,0.0,1.0), 0.55);\n' +
          ' vec3 col = mix(horizonte, cenit, t); if (h < 0.0) col = mix(horizonte, horizonte*0.55, clamp(-h*3.0,0.0,1.0));\n' +
          ' float s = max(dot(d, solDir), 0.0); float vis = smoothstep(-0.08, 0.06, solDir.y);\n' +
          ' col += solColor * (smoothstep(0.9987, 0.9996, s) * 1.6 + pow(s, 48.0) * 0.28 + pow(s, 6.0) * 0.07) * vis;\n' +
          ' float l = max(dot(d, lunaDir), 0.0); float lv = smoothstep(-0.05, 0.1, lunaDir.y);\n' +
          ' col += vec3(0.85,0.9,1.0) * (smoothstep(0.9990, 0.9996, l) * 0.9 + pow(l, 64.0) * 0.12) * lv;\n' +
          ' gl_FragColor = vec4(col, 1.0); }',
      });
      var malla = new THREE.Mesh(new THREE.SphereGeometry(R, 24, 14), mat);
      malla.frustumCulled = false; malla.renderOrder = -10; malla.name = 'cielo';
      e.grupo.add(malla); rec.add(malla);
      e.cielo = { malla: malla, mat: mat, R: R };
    }

    function construirEstrellas(e) {
      var rec = e.partes.estrellas = new Recursos(); e.estrellas = null;
      var def = e.perfil.estrellas || {}, n = Math.round((def.cantidad === undefined ? 1600 : def.cantidad) * cal.factor);
      if (!n) return;
      var rnd = azar(semilla(e.perfil.id + 'est')), pos = new Float32Array(n * 3), col = new Float32Array(n * 3), tam = new Float32Array(n), fas = new Float32Array(n);
      var paleta = (def.colores || ['#ffffff', '#ffeeba', '#bcd2ff']).map(function (c) { return new THREE.Color(c); }), tm = def.tamano || [1.2, 3];
      var R = e.cielo.R * 0.95;
      for (var i = 0; i < n; i++) {
        var x = rnd() * 2 - 1, y = rnd() * 2 - 1, z = rnd() * 2 - 1, l = Math.hypot(x, y, z) || 1;
        x /= l; y /= l; z /= l; if (y < -0.15) y = -y;          // las estrellas solo pueblan el cielo, no bajo el horizonte
        pos[i * 3] = x * R; pos[i * 3 + 1] = y * R; pos[i * 3 + 2] = z * R;
        var c = paleta[Math.floor(rnd() * paleta.length)], b = 0.55 + rnd() * 0.45; col[i * 3] = c.r * b; col[i * 3 + 1] = c.g * b; col[i * 3 + 2] = c.b * b;
        tam[i] = lerp(tm[0], tm[1], Math.pow(rnd(), 2.2)); fas[i] = rnd() * 6.28;
      }
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('cc', new THREE.BufferAttribute(col, 3)); g.setAttribute('tam', new THREE.BufferAttribute(tam, 1)); g.setAttribute('fas', new THREE.BufferAttribute(fas, 1));
      var mat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending,
        uniforms: { uOp: { value: 0 }, uT: { value: 0 }, uPR: { value: 1 } },
        vertexShader: 'attribute float tam; attribute float fas; attribute vec3 cc; varying vec3 vC; varying float vB; uniform float uT; uniform float uPR;\n' +
          'void main(){ vC = cc; vB = 0.75 + 0.25 * sin(uT * 2.4 + fas * 9.0); gl_PointSize = tam * uPR * (0.85 + 0.15 * sin(uT * 3.0 + fas * 20.0)); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: 'uniform float uOp; varying vec3 vC; varying float vB;\n' +
          'void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, d) * uOp * vB; if (a < 0.01) discard; gl_FragColor = vec4(vC, a); }',
      });
      var pts = new THREE.Points(g, mat); pts.frustumCulled = false; pts.renderOrder = -9; pts.name = 'estrellas';
      e.grupo.add(pts); rec.add(pts);
      e.estrellas = { pts: pts, mat: mat };
    }

    function construirNubes(e) {
      var rec = e.partes.nubes = new Recursos(); e.nubes = null;
      var def = e.perfil.nubes || {}, n = Math.round((def.cantidad === undefined ? 24 : def.cantidad) * cal.factor);
      if (!n) return;
      var rnd = azar(semilla(e.perfil.id + 'nub'));
      var tex = e.tex.nubes || rec.add(texturaNube(rnd));
      var mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false, opacity: 0.9 }); rec.add(mat);
      var alt = def.altura || [45, 120], esc = def.escala || [40, 90], lista = [];
      for (var i = 0; i < n; i++) {
        var s = new THREE.Sprite(mat), r = 90 + rnd() * 240, a = rnd() * 6.283, sc = lerp(esc[0], esc[1], rnd());
        s.scale.set(sc * 1.9, sc * 0.95, 1);
        var loc = new THREE.Vector3(Math.cos(a) * r, lerp(alt[0], alt[1], rnd()), Math.sin(a) * r);
        s.position.copy(loc); s.renderOrder = -5;
        e.grupo.add(s); rec.add(s); lista.push({ s: s, loc: loc, v: 0.6 + rnd() * 0.8 });
      }
      e.nubes = { mat: mat, lista: lista, vel: def.velocidad === undefined ? 1 : def.velocidad };
    }

    function construirParticulas(e) {
      var rec = e.partes.particulas = new Recursos(); e.sistemas = [];
      (e.perfil.particulas || []).forEach(function (def, idx) {
        var n = Math.round((def.cantidad || 200) * cal.factor); if (!n) return;
        var rnd = azar(semilla(e.perfil.id + 'par' + idx)), pos = new Float32Array(n * 3), col = new Float32Array(n * 3), tam = new Float32Array(n), vm = new Float32Array(n), fas = new Float32Array(n);
        var area = def.area || [28, 12, 28], paleta = (def.colores || ['#ffffff']).map(function (c) { return new THREE.Color(c); }), ty = def.altura || 0;
        for (var i = 0; i < n; i++) {
          pos[i * 3] = (rnd() * 2 - 1) * area[0]; pos[i * 3 + 1] = ty + (rnd() * 2 - 1) * area[1]; pos[i * 3 + 2] = (rnd() * 2 - 1) * area[2];
          var c = paleta[Math.floor(rnd() * paleta.length)]; col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
          tam[i] = (def.tamano || 0.2) * (0.6 + rnd() * 0.8); vm[i] = 0.6 + rnd() * 0.8; fas[i] = rnd() * 6.28;
        }
        var g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('cc', new THREE.BufferAttribute(col, 3)); g.setAttribute('tam', new THREE.BufferAttribute(tam, 1));
        var tex = rec.add(texturaForma(def.forma || 'circulo'));
        var mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, fog: false, blending: def.mezcla === 'normal' ? THREE.NormalBlending : THREE.AdditiveBlending,
          uniforms: { uMapa: { value: tex }, uAlpha: { value: def.alpha === undefined ? 0.8 : def.alpha }, uPR: { value: 1 }, uEsc: { value: 600 } }, vertexShader: VS_PUNTOS, fragmentShader: FS_PUNTOS });
        var pts = new THREE.Points(g, mat); pts.frustumCulled = false; pts.name = 'particulas:' + (def.id || idx);
        e.grupo.add(pts); rec.add(pts);
        e.sistemas.push({ def: def, pts: pts, mat: mat, n: n, pos: pos, vm: vm, fas: fas, area: area, ty: ty, alpha: def.alpha === undefined ? 0.8 : def.alpha });
      });
    }

    function construirLuces(e) {
      var rec = e.partes.luces = new Recursos(); e.luces = [];
      (e.perfil.luces || []).slice(0, cal.luces).forEach(function (def) {
        var l = new THREE.PointLight(new THREE.Color(def.color || '#ffcc80'), 0, def.alcance || 16, 2);
        l.position.fromArray(def.posicion || [0, 2, 0]); e.grupo.add(l); rec.add(l);
        e.luces.push({ l: l, def: def, fase: Math.random() * 6.28 });
      });
    }

    function configurarSombras(e) {
      var sol = e.sol, tam = cal.sombras, sd = e.perfil.sombras || {};
      var renderActivo = tam > 0 && sd.activo !== false;
      if (renderer.shadowMap.enabled !== renderActivo) {
        renderer.shadowMap.enabled = renderActivo; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        escena.traverse(function (o) { if (o.material) [].concat(o.material).forEach(function (m) { m.needsUpdate = true; }); });
      }
      sol.castShadow = renderActivo;
      if (renderActivo) {
        var A = sd.area || 34;
        if (sol.shadow.mapSize.x !== tam) { sol.shadow.dispose(); sol.shadow.map = null; sol.shadow.mapSize.set(tam, tam); }
        var c = sol.shadow.camera; c.left = -A; c.right = A; c.top = A; c.bottom = -A; c.near = 1; c.far = 220; c.updateProjectionMatrix();
        sol.shadow.bias = -0.0006; sol.shadow.normalBias = 0.03;
      } else { sol.shadow.dispose(); sol.shadow.map = null; }
    }

    function construirSuelo(e) {
      var d = e.perfil.suelo; if (!d || d.activo === false) return;
      var rec = e.partes.suelo = new Recursos();
      var rnd = azar(semilla(e.perfil.id + 'suelo'));
      var tx = d.textura || {}, tex = e.tex.suelo || texturaProcedural(tx, rnd); if (!e.tex.suelo) rec.add(tex);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping; var rep = tx.repeticion || [16, 16]; tex.repeat.set(rep[0], rep[1]);
      var mat = new THREE.MeshStandardMaterial({ map: tex, color: new THREE.Color(d.color || '#ffffff'), roughness: d.rugosidad === undefined ? 0.95 : d.rugosidad, metalness: 0 });
      var malla = new THREE.Mesh(new THREE.CircleGeometry(d.radio || 90, cal.segmentos), mat);
      malla.rotation.x = -Math.PI / 2; malla.position.y = d.y || 0; malla.receiveShadow = true; malla.name = 'suelo';
      e.grupo.add(malla); rec.add(malla); e.suelo = malla;
    }

    // =========================================================
    // Entrar / salir
    // =========================================================
    function resolverPerfil(x) {
      if (x && typeof x === 'object') return Promise.resolve(x);
      var c = perfilesConocidos[x];
      if (c && typeof c === 'object') return Promise.resolve(c);
      if (typeof c === 'function') return Promise.resolve(c(x));
      var url = typeof c === 'string' ? c : rutaPerfiles.replace('{id}', x);
      return fetch(url).then(function (r) { if (!r.ok) throw new Error('perfil ' + x + ' (' + r.status + ')'); return r.json(); });
    }

    function nuevoEstado(perfil) {
      var e = { perfil: perfil, id: perfil.id, rec: new Recursos(), partes: {}, grupo: new THREE.Group(), tex: {}, fases: {}, luces: [], sistemas: [], nubes: null, estrellas: null, suelo: null };
      e.grupo.name = 'ambiente:' + perfil.id; e.rec.add(e.grupo);
      ['dia', 'tarde', 'noche'].forEach(function (f) { e.fases[f] = parsearFase(f, (perfil.fases || {})[f]); });
      e.mezcla = parsearFase('dia'); e.puntos = ((perfil.ciclo && perfil.ciclo.puntos) || PUNTOS_BASE).slice().sort(function (a, b) { return a.h - b.h; });
      return e;
    }

    function precargar(e) {
      var p = e.perfil, tareas = [];
      var asigna = function (clave, def) { if (def && def.url) tareas.push(texturaUrl(def.url, e.rec).then(function (t) { if (t) e.tex[clave] = t; })); };
      asigna('suelo', p.suelo && p.suelo.textura); asigna('nubes', p.nubes && p.nubes.textura);
      return Promise.all(tareas);
    }

    function montar(e, op) {
      var p = e.perfil, c = p.ciclo || {};
      escena.add(e.grupo);
      construirCielo(e); construirSuelo(e);
      e.sol = new THREE.DirectionalLight(0xffffff, 1); e.sol.name = 'sol'; e.grupo.add(e.sol); e.grupo.add(e.sol.target);
      e.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0.6); e.grupo.add(e.hemi);
      e.rec.add(e.sol); e.rec.add(e.hemi);
      escena.fog = new THREE.FogExp2(0xffffff, 0.004);
      configurarSombras(e);
      construirEstrellas(e); construirNubes(e); construirParticulas(e); construirLuces(e);
      var v = p.viento || {};
      viento.direccion = v.direccion === undefined ? 30 : v.direccion; viento.fuerza = v.fuerza === undefined ? 0.3 : v.fuerza; viento.rafagas = v.rafagas === undefined ? 0.3 : v.rafagas; viento.frecuencia = v.frecuencia || 0.25;
      ciclo.activo = c.activo !== false; ciclo.duracion = c.duracion || 240; tween = null;
      hora = op && op.hora !== undefined ? op.hora : (c.horaInicial === undefined ? 12 : c.horaInicial);
      fase = ''; aplicarHora(true);
    }

    function liberarEstado(e) {
      if (!e) return;
      Object.keys(e.partes).forEach(function (k) { e.partes[k].liberar(); });
      e.rec.liberar();
    }

    function entrar(idOPerfil, op) {
      var token = ++tokenEntrada;
      return resolverPerfil(idOPerfil).then(function (perfil) {
        if (token !== tokenEntrada) return false;
        var e = nuevoEstado(perfil);
        return precargar(e).then(function () {
          if (token !== tokenEntrada) { liberarEstado(e); return false; }       // otra entrada o salida se adelantó
          var anterior = actual;
          montar(e, op); actual = e;
          if (anterior) liberarEstado(anterior);
          sonido.cambiar(perfil.sonido, rutaBase, 2.5);
          emitir('entrar', { id: perfil.id });
          return true;
        });
      }).catch(function (err) { if (GLOBAL.console) console.error('[ambiente] no se pudo entrar', err); emitir('error', { error: err }); return false; });
    }

    function salir() {
      tokenEntrada++;
      if (!actual) return;
      var id = actual.id; liberarEstado(actual); actual = null;
      escena.fog = null; sonido.liberar(1.2);
      emitir('salir', { id: id });
    }

    // =========================================================
    // Bucle
    // =========================================================
    function aplicarHora(forzar) {
      var e = actual; if (!e) return;
      var seg = segmentoDeHora(e.puntos, hora), k = seg.k * seg.k * (3 - 2 * seg.k), f = e.mezcla;
      mezclar(e.fases[seg.a.fase], e.fases[seg.b.fase], k, f);
      pesos.dia = pesos.tarde = pesos.noche = 0; pesos[seg.a.fase] += 1 - k; pesos[seg.b.fase] += k;
      var nueva = pesos.dia >= pesos.tarde && pesos.dia >= pesos.noche ? 'dia' : pesos.tarde >= pesos.noche ? 'tarde' : 'noche';
      if (nueva !== fase) { fase = nueva; if (!forzar) emitir('fase', { fase: fase }); }

      var sd = dirsAstros(hora), luna = sd.clone().negate();
      var u = e.cielo.mat.uniforms; u.cenit.value.copy(f.cenit); u.horizonte.value.copy(f.horizonte); u.solColor.value.copy(f.solColor); u.solDir.value.copy(sd); u.lunaDir.value.copy(luna);
      escena.fog.color.copy(f.nieblaColor); escena.fog.density = f.nieblaDensidad; renderer.setClearColor(f.horizonte, 1);
      var elegida = sd.y >= 0 ? sd : luna, fe = suave(0, 0.16, Math.abs(elegida.y));
      e.sol.color.copy(f.solColor); e.sol.intensity = f.solIntensidad * fe;
      e.sol.position.copy(centro).addScaledVector(elegida, 90); e.sol.target.position.copy(centro); e.sol.target.updateMatrixWorld();
      e.hemi.color.copy(f.hemiCielo); e.hemi.groundColor.copy(f.hemiSuelo); e.hemi.intensity = f.hemiIntensidad;
      if (e.nubes) { e.nubes.mat.color.copy(f.nubesColor); e.nubes.mat.opacity = f.nubesOpacidad; }
      if (e.estrellas) { e.estrellas.mat.uniforms.uOp.value = f.estrellas; e.estrellas.pts.rotation.z = hora / 24 * 6.2832; }
      var noche = pesos.noche + pesos.tarde * 0.45;
      e.luces.forEach(function (L) {
        var cuando = L.def.cuando || ['noche'], w = 0; cuando.forEach(function (n) { w += pesos[n] || 0; });
        var parp = 1 + (L.def.parpadeo || 0) * Math.sin(tiempo * 7 + L.fase) * Math.sin(tiempo * 3.1 + L.fase * 2);
        L.l.intensity = (L.def.intensidad || 1) * clamp(cuando.length ? w : noche, 0, 1) * parp;
      });
    }

    function centroVista() {
      if (seguido) { seguido.getWorldPosition(centro); return; }
      var d = new THREE.Vector3(); camara.getWorldDirection(d); camara.getWorldPosition(centro);
      if (d.y < -0.05) centro.addScaledVector(d, -centro.y / d.y * 0.9);   // punto del suelo hacia donde mira
    }

    function actualizar(dt) {
      dt = Math.min(dt, 0.1); tiempo += dt;
      if (autoajuste) vigilarRendimiento(dt);
      sonido.actualizar(dt, pesos);
      var e = actual; if (!e) return;
      if (tween) { tween.t += dt; var q = clamp(tween.t / tween.dur, 0, 1); hora = (tween.desde + (tween.hasta - tween.desde) * (q * q * (3 - 2 * q))) % 24; if (q >= 1) tween = null; }
      else if (ciclo.activo) hora = (hora + dt * 24 / ciclo.duracion) % 24;
      actualizarViento(tiempo); centroVista(); aplicarHora(false);
      var cp = new THREE.Vector3(); camara.getWorldPosition(cp);
      e.cielo.malla.position.copy(cp);
      if (e.estrellas) { e.estrellas.pts.position.copy(cp); e.estrellas.mat.uniforms.uT.value = tiempo; e.estrellas.mat.uniforms.uPR.value = renderer.getPixelRatio(); }
      if (e.nubes) {
        var vw = viento.vector, sp = (2 + viento.valor * 9) * e.nubes.vel;
        e.nubes.lista.forEach(function (n) {
          n.loc.x += (vw.x * 0.6 + 0.3) * sp * n.v * dt; n.loc.z += vw.z * 0.6 * sp * n.v * dt;
          if (n.loc.x > 330) n.loc.x = -330; else if (n.loc.x < -330) n.loc.x = 330; if (n.loc.z > 330) n.loc.z = -330; else if (n.loc.z < -330) n.loc.z = 330;
          n.s.position.set(cp.x + n.loc.x, n.loc.y, cp.z + n.loc.z);
        });
      }
      actualizarParticulas(e, dt);
    }

    var contFrames = 0, acumPart = 0;
    function actualizarParticulas(e, dt) {
      contFrames++; acumPart += dt;
      if (contFrames % cal.cadaFrames !== 0) return;
      var d = acumPart; acumPart = 0;
      var esc = renderer.domElement.height / (2 * Math.tan(camara.fov * Math.PI / 360)), pr = renderer.getPixelRatio();
      var wv = viento.vector;
      e.sistemas.forEach(function (s) {
        var def = s.def, w = 0, cuando = def.cuando || ['dia', 'tarde', 'noche']; cuando.forEach(function (n) { w += pesos[n] || 0; });
        s.mat.uniforms.uAlpha.value = s.alpha * clamp(w, 0, 1); s.mat.uniforms.uEsc.value = esc; s.pts.visible = w > 0.01;
        if (w <= 0.01) return;
        var p = s.pos, vel = def.velocidad || [0, 0, 0], vf = def.viento === undefined ? 1 : def.viento, osc = def.oscilacion || { amp: 0, frec: 1 };
        var cx = centro.x, cz = centro.z, ax = s.area[0], ay = s.area[1], az = s.area[2], cy = s.ty;
        for (var i = 0; i < s.n; i++) {
          var i3 = i * 3, m = s.vm[i], sx = Math.sin(tiempo * osc.frec + s.fas[i]), sz = Math.cos(tiempo * osc.frec * 0.8 + s.fas[i] * 1.3);
          p[i3] += (vel[0] * m + wv.x * vf * 4 * m + sx * osc.amp) * d;
          p[i3 + 1] += (vel[1] * m + Math.sin(tiempo * 0.7 + s.fas[i]) * osc.amp * 0.3) * d;
          p[i3 + 2] += (vel[2] * m + wv.z * vf * 4 * m + sz * osc.amp) * d;
          var dx = p[i3] - cx, dz = p[i3 + 2] - cz, dy = p[i3 + 1] - cy;
          if (dx > ax) p[i3] -= 2 * ax; else if (dx < -ax) p[i3] += 2 * ax;
          if (dz > az) p[i3 + 2] -= 2 * az; else if (dz < -az) p[i3 + 2] += 2 * az;
          if (dy > ay) p[i3 + 1] -= 2 * ay; else if (dy < -ay) p[i3 + 1] += 2 * ay;
        }
        s.pts.geometry.attributes.position.needsUpdate = true;
        s.mat.uniforms.uPR.value = pr;
      });
    }

    // ---- calidad
    function aplicarCalidad(n, motivo) {
      nivel = n; cal = CALIDADES[n];
      var pr = Math.min(pixelBase, cal.pixelRatio); renderer.setPixelRatio(pr);
      var tam = new THREE.Vector2(); renderer.getSize(tam); if (tam.x > 0) renderer.setSize(tam.x, tam.y, false);
      if (actual) {
        ['estrellas', 'nubes', 'particulas', 'luces'].forEach(function (k) { if (actual.partes[k]) actual.partes[k].liberar(); });
        construirEstrellas(actual); construirNubes(actual); construirParticulas(actual); construirLuces(actual);
        configurarSombras(actual); aplicarHora(true);
      }
      fpsMuestra = { acum: 0, n: 0, bajos: 0, enfriar: 6 };
      emitir('calidad', { nivel: n, motivo: motivo || 'manual' });
    }
    function cambiarCalidad(n, guardar) {
      var auto = n === 'auto'; if (auto) n = detectarCalidad();
      if (!CALIDADES[n]) return false;
      if (guardar !== false) almacen.set(CLAVE_CALIDAD, JSON.stringify({ nivel: auto ? 'auto' : n }));
      aplicarCalidad(n, auto ? 'detectada' : 'manual'); return true;
    }
    function vigilarRendimiento(dt) {
      if (dt <= 0) return;
      fpsActual = lerp(fpsActual, 1 / dt, 0.05);
      if (fpsMuestra.enfriar > 0) { fpsMuestra.enfriar -= dt; return; }
      fpsMuestra.acum += dt; fpsMuestra.n++;
      if (fpsMuestra.acum >= 3) {
        var fps = fpsMuestra.n / fpsMuestra.acum; fpsMuestra.acum = 0; fpsMuestra.n = 0;
        if (fps < 28) fpsMuestra.bajos++; else fpsMuestra.bajos = 0;
        if (fpsMuestra.bajos >= 2 && NIVELES.indexOf(nivel) > 0) { fpsMuestra.bajos = 0; aplicarCalidad(NIVELES[NIVELES.indexOf(nivel) - 1], 'rendimiento'); }
      }
    }

    // ---- ayudas para el escenario
    function ondular(material, o) {
      o = o || {};
      material.onBeforeCompile = function (sh) {
        sh.uniforms.uVT = uOnda.uVT; sh.uniforms.uVF = uOnda.uVF; sh.uniforms.uVD = uOnda.uVD;
        sh.uniforms.uAmp = { value: o.amplitud === undefined ? 0.2 : o.amplitud }; sh.uniforms.uAlt = { value: o.altura || 2 };
        sh.vertexShader = 'uniform float uVT; uniform float uVF; uniform vec2 uVD; uniform float uAmp; uniform float uAlt;\n' + sh.vertexShader.replace('#include <begin_vertex>',
          '#include <begin_vertex>\n float hh = clamp(position.y / uAlt, 0.0, 1.0); hh *= hh;\n' +
          ' float sw = (sin(uVT * 1.7 + modelMatrix[3].x * 0.5 + modelMatrix[3].z * 0.5 + position.x * 0.6) * 0.6 + sin(uVT * 3.9 + position.z) * 0.4) * (0.2 + uVF) * uAmp * hh;\n' +
          ' transformed.x += uVD.x * sw; transformed.z += uVD.y * sw;');
      };
      material.customProgramCacheKey = function () { return 'ondular' + (o.amplitud || 0.2) + '_' + (o.altura || 2); };
      material.needsUpdate = true; return material;
    }
    function marcarSombras(obj, o) { o = o || {}; obj.traverse(function (m) { if (m.isMesh) { m.castShadow = o.emitir !== false; m.receiveShadow = o.recibir !== false; } }); return obj; }
    function agregarEscena(obj) { if (actual) { actual.grupo.add(obj); actual.rec.add(obj); } else escena.add(obj); return obj; }

    // ---- hora
    function fijarHora(h) { hora = ((h % 24) + 24) % 24; ciclo.activo = false; tween = null; aplicarHora(false); }
    function irAFase(nombre, seg) {
      var h = HORA_FASE[nombre]; if (h === undefined) return false;
      var hasta = h; while (hasta <= hora) hasta += 24;
      tween = { desde: hora, hasta: hasta, t: 0, dur: Math.max(0.01, seg === undefined ? 4 : seg) }; return true;
    }

    // ---- estadísticas y cierre
    function estadisticas() {
      var m = renderer.info.memory, r = renderer.info.render;
      return { planeta: actual ? actual.id : null, calidad: nivel, fps: Math.round(fpsActual), hora: +hora.toFixed(2), fase: fase, geometrias: m.geometries, texturas: m.textures, programas: renderer.info.programs ? renderer.info.programs.length : 0, llamadas: r.calls, triangulos: r.triangles, audios: sonido.vivos(), texturasEnCache: cacheTex.size };
    }
    function liberar() { salir(); sonido.destruir(); }

    // arranque: calidad guardada o detectada
    (function () {
      var guardada = null; try { guardada = JSON.parse(almacen.get(CLAVE_CALIDAD) || 'null'); } catch (e) { guardada = null; }
      var n = cfg.calidad && cfg.calidad !== 'auto' ? cfg.calidad : (guardada && CALIDADES[guardada.nivel] ? guardada.nivel : detectarCalidad());
      if (!CALIDADES[n]) n = 'media';
      aplicarCalidad(n, guardada ? 'guardada' : 'detectada');
    })();

    return {
      entrar: entrar, salir: salir, actualizar: actualizar, liberar: liberar,
      cambiarCalidad: cambiarCalidad, calidad: function () { return nivel; }, niveles: NIVELES.slice(),
      hora: function () { return hora; }, fijarHora: fijarHora, reanudarCiclo: function () { ciclo.activo = true; tween = null; },
      irAFase: irAFase, fase: function () { return fase; }, pesos: function () { return Object.assign({}, pesos); },
      viento: { poner: function (o) { Object.assign(viento, o); }, valor: function () { return viento.valor; }, vector: function () { return viento.vector.clone(); } },
      ondular: ondular, marcarSombras: marcarSombras, agregarEscena: agregarEscena,
      seguir: function (o) { seguido = o || null; },
      sonido: sonido, estadisticas: estadisticas, planetaActual: function () { return actual ? actual.id : null; },
      on: on, off: off,
    };
  }

  return { crear: crear, CALIDADES: CALIDADES, NIVELES: NIVELES, detectarCalidad: detectarCalidad };
});
