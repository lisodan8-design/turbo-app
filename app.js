/**
 * app.js
 * Navegación, sesión y pantallas principales: ingreso, clave obligatoria, condiciones,
 * inicio (tablero), registro de votantes, lista de votantes (con puesto de votación y mesa) y cambio de clave.
 * También la cola de registros sin señal (con cola.js), el indicador de conexión y la instalación de la app.
 * Expone window.App con funciones compartidas por otras pantallas (usuarios.js).
 */
(function () {
  'use strict';

  var CLAVE_SESION = 'campana_sesion';
  var CLAVE_ZONAS = 'campana_zonas';
  var CLAVE_PUESTOS = 'campana_puestos';
  // Consulta oficial del puesto de votación. No recibe datos en el enlace: la app solo copia la cédula.
  var URL_CONSULTA_PUESTO = 'https://consultacenso.registraduria.gov.co/';
  var CLAVE_INSTALAR_OCULTO = 'campana_instalar_oculto';
  var REINTENTO_COLA_MS = 60000;
  var INTERVALO_TABLERO_MS = 60000; // Inicio se actualiza solo cada minuto (administrador y coordinadores).
  var NOMBRES_ROL = { ADMIN: 'Administrador', COORDINADOR: 'Coordinador', LIDER: 'Líder' };
  var PANTALLAS_CON_NAV = ['inicio', 'registrar', 'mapa', 'personas', 'lideres', 'clave', 'usuarios', 'usuario-nuevo'];
  var PANTALLAS_GESTION = ['usuarios', 'usuario-nuevo', 'lideres'];
  var TEXTOS_VOTACION = { completos: 'completos', falta_mesa: 'les falta la mesa', falta_puesto: 'les falta el puesto' };
  var CONSULTA_ANCHO = window.matchMedia('(min-width: 1024px)');

  var estado = {
    sesion: null,
    zonas: null,
    lideres: null,
    cedula: { valor: '', existe: false, verificada: false },
    personas: { pagina: 1, paginas: 1 },
    enviando: false,
    ultimoTablero: null,
    tablas: {},
    pendientes: [],      // Registros de la cola de este usuario (pendientes y rechazados).
    itemsPersonas: {},   // Personas de la página actual, para editarlas.
    puestos: null,       // Puestos de votación (se guardan en el teléfono).
    votacion: '',        // Filtro de Votantes: completos, falta_mesa o falta_puesto.
    ultimosConteos: null, // Conteos de los tres cuadros de Votantes.
    liderVotantes: null, // Líder elegido en la pantalla Líderes (Votantes muestra solo los suyos).
    lideresFiltro: null, // { lideres, coordinadores } para los filtros de Votantes.
    ultimaConsultaTablero: 0, // Hora (ms) de la última vez que se pidieron las cifras.
    corrigiendo: null    // Registro rechazado que se está corrigiendo en el formulario.
  };

  // Pantallas que registran otros archivos: { nombre: funcionAlMostrar }.
  var pantallasExtra = {};

  // =====================================================================
  // Utilidades
  // =====================================================================

  function $(sel) { return document.querySelector(sel); }
  function $$(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }

  function esc(texto) {
    return String(texto === null || texto === undefined ? '' : texto)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function soloDigitos(v) { return String(v || '').replace(/\D/g, ''); }

  // La cédula y el teléfono se muestran sin puntos ni espacios, para copiarlos tal cual.
  function formatoCedula(c) { return soloDigitos(c); }

  function formatoTelefono(t) { return soloDigitos(t); }

  var PARTICULAS = ['de', 'del', 'la', 'las', 'los', 'y', 'san'];

  /**
   * Primer nombre y primer apellido, para que las listas no se vean tan llenas.
   * "Juan Carlos Pérez Gómez" → "Juan Pérez"; "Ana Pérez Gómez" → "Ana Pérez"; "Luis de la Hoz Ruiz" → "Luis de la Hoz".
   * Con tres palabras no se sabe si son dos nombres o dos apellidos: se muestran las dos primeras.
   */
  function nombreCorto(nombre) {
    var palabras = String(nombre || '').trim().split(/\s+/).filter(Boolean);
    var partes = [];
    var pendiente = '';
    palabras.forEach(function (w, i) {
      if (i > 0 && PARTICULAS.indexOf(w.toLowerCase()) >= 0) { pendiente += w + ' '; return; }
      partes.push(pendiente + w);
      pendiente = '';
    });
    if (partes.length <= 2) return partes.join(' ');
    if (partes.length === 3) return partes[0] + ' ' + partes[1];
    return partes[0] + ' ' + partes[2];
  }

  function formatoNumero(n) {
    return Number(n || 0).toLocaleString('es-CO');
  }

  function debounce(fn, ms) {
    var t = null;
    return function () {
      var args = arguments;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(null, args); }, ms);
    };
  }

  /** Fecha de hoy (AAAA-MM-DD) en hora de Colombia. */
  function hoyColombia() {
    return new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
  }

  function diasEntre(a, b) {
    return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
  }

  /** "Hoy", "Ayer", "Hace 5 días" o "Nunca" para una fecha AAAA-MM-DD. */
  function textoDia(dia) {
    if (!dia) return 'Nunca';
    var n = diasEntre(String(dia).slice(0, 10), hoyColombia());
    if (n <= 0) return 'Hoy';
    if (n === 1) return 'Ayer';
    return 'Hace ' + n + ' días';
  }

  function esRolGestion() { return rol() === 'ADMIN' || rol() === 'COORDINADOR'; }

  var temporizadorToast = null;
  function toast(mensaje) {
    var el = $('#toast');
    el.textContent = mensaje;
    el.hidden = false;
    el.classList.add('visible');
    clearTimeout(temporizadorToast);
    temporizadorToast = setTimeout(function () {
      el.classList.remove('visible');
      setTimeout(function () { el.hidden = true; }, 250);
    }, 3500);
  }

  function mostrarError(id, mensaje) {
    var el = $(id);
    el.textContent = mensaje || '';
    el.hidden = !mensaje;
  }

  // =====================================================================
  // Sesión
  // =====================================================================

  function cargarSesion() {
    try {
      var s = JSON.parse(localStorage.getItem(CLAVE_SESION) || 'null');
      estado.sesion = s && s.token && s.usuario ? s : null;
    } catch (e) {
      estado.sesion = null;
    }
  }

  function guardarSesion(token, usuario) {
    estado.sesion = { token: token, usuario: usuario };
    localStorage.setItem(CLAVE_SESION, JSON.stringify(estado.sesion));
  }

  /**
   * Borra todo lo guardado en el teléfono.
   * conservarCola: true cuando la sesión venció. Los registros sin enviar se guardan
   * y se envían cuando esa misma persona vuelva a ingresar.
   */
  function borrarDatosLocales(conservarCola) {
    estado.sesion = null;
    estado.zonas = null;
    estado.lideres = null;
    estado.pendientes = [];
    estado.corrigiendo = null;
    try { localStorage.clear(); sessionStorage.clear(); } catch (e) { /* sin acceso */ }
    if (!conservarCola && window.Cola) window.Cola.borrarTodo();
    limpiarPantallas();
    pintarPendientes();
  }

  /** Deja las pantallas como nuevas para que el siguiente usuario no vea nada del anterior. */
  function limpiarPantallas() {
    clearTimeout(temporizadorToast);
    clearTimeout(temporizadorTablero);
    estado.ultimaConsultaTablero = 0;
    $('#toast').classList.remove('visible');
    $('#toast').hidden = true;
    $('#toast').textContent = '';
    ['#form-registro', '#form-clave', '#form-condiciones'].forEach(function (f) { $(f).reset(); });
    ['#reg-zona', '#per-zona'].forEach(function (s) { delete $(s).dataset.cargado; });
    $('#per-buscar').value = '';
    $('#per-filtro').value = '';
    $('#per-zona').innerHTML = '<option value="">Barrios</option>';
    $('#per-lider').innerHTML = '<option value="">Líderes</option>';
    $('#per-coordinador').innerHTML = '<option value="">Coordinadores</option>';
    $('#per-tabla').innerHTML = '';
    $('#per-lider-cabecera').hidden = true;
    estado.itemsPersonas = {};
    estado.puestos = null;
    estado.votacion = '';
    estado.ultimosConteos = null;
    estado.liderVotantes = null;
    estado.lideresFiltro = null;
    ['#dlg-persona', '#dlg-meta'].forEach(function (d) { if ($(d).open) $(d).close(); });
    $('#per-lista').innerHTML = '';
    $('#per-conteo').textContent = '';
    $('#per-paginacion').hidden = true;
    $('#per-pendientes').innerHTML = '';
    $('#inicio-pendientes').innerHTML = '';
    $('#inicio-pendientes').hidden = true;
    $('#reg-correccion').hidden = true;
    $('#reg-lider').innerHTML = '';
    ['#inicio-tablero', '#inicio-avisos', '#inicio-rankings', '#inicio-actualizado'].forEach(function (x) { $(x).innerHTML = ''; });
    $('#btn-aceptar').disabled = true;
    $('#estado-cedula').textContent = '';
    $('#campo-barrio-otro').hidden = true;
    estado.cedula = { valor: '', existe: false, verificada: false };
    estado.personas = { pagina: 1, paginas: 1 };
    estado.ultimoTablero = null;
    estado.tablas = {};
    alLimpiar.forEach(function (fn) { fn(); });
  }

  var alLimpiar = [];

  function rol() { return estado.sesion ? estado.sesion.usuario.rol : null; }

  /** Llama la API con la sesión actual y maneja la sesión vencida. */
  async function api(accion, datos, metaExtra) {
    var token = estado.sesion ? estado.sesion.token : '';
    if (!token) return { ok: false, error: { codigo: 'SIN_SESION', mensaje: 'Ingrese de nuevo.' } };
    var r = await window.Api.llamar(accion, datos, token, metaExtra);
    // Si la sesión cambió mientras llegaba la respuesta (cerró sesión o entró otro usuario), se ignora.
    if (!estado.sesion || estado.sesion.token !== token) {
      return { ok: false, error: { codigo: 'SIN_SESION', mensaje: '' } };
    }
    if (!r.ok && r.error) {
      if (r.error.codigo === 'SESION_INVALIDA') {
        borrarDatosLocales(true);
        toast(r.error.mensaje);
        irA('ingreso');
      } else if (r.error.codigo === 'CAMBIO_CLAVE_PENDIENTE') {
        estado.sesion.usuario.debe_cambiar_clave = true;
        guardarSesion(estado.sesion.token, estado.sesion.usuario);
        irA('clave');
      } else if (r.error.codigo === 'CONDICIONES_PENDIENTES') {
        irA('condiciones');
      }
    }
    return r;
  }

  async function cerrarSesion() {
    var sinEnviar = estado.pendientes.length;
    if (sinEnviar) {
      var seguro = await confirmar('Cerrar sesión',
        (sinEnviar === 1 ? 'Tiene 1 registro sin enviar' : 'Tiene ' + sinEnviar + ' registros sin enviar') +
        ' en este teléfono. Si cierra sesión se borran y no se pueden recuperar. ' +
        'Si tiene señal, toque Cancelar y luego "Enviar ahora" en Inicio.',
        'Cerrar sesión y borrar');
      if (!seguro) return;
    }
    if (estado.sesion) {
      // No se espera la respuesta: cerrar sesión debe funcionar aun sin señal.
      window.Api.llamar('cerrarSesion', {}, estado.sesion.token);
    }
    borrarDatosLocales();
    $('#form-ingreso').reset();
    irA('ingreso');
  }

  /** Diálogo de confirmación. Resuelve true si la persona acepta. */
  function confirmar(titulo, texto, textoBoton) {
    return new Promise(function (resolver) {
      var dlg = $('#dlg-confirmar');
      $('#conf-titulo').textContent = titulo;
      $('#conf-texto').textContent = texto;
      $('#conf-aceptar').textContent = textoBoton || 'Confirmar';
      var cerrar = function (valor) {
        $('#conf-aceptar').onclick = null;
        $('#conf-cancelar').onclick = null;
        dlg.close();
        resolver(valor);
      };
      $('#conf-aceptar').onclick = function () { cerrar(true); };
      $('#conf-cancelar').onclick = function () { cerrar(false); };
      dlg.oncancel = function () { resolver(false); };
      dlg.showModal();
    });
  }

  // =====================================================================
  // Navegación
  // =====================================================================

  function irA(nombre) {
    if (location.hash !== '#' + nombre) location.hash = nombre;
    else mostrarPantalla(nombre);
  }

  function claveObligatoria() {
    return !!(estado.sesion && estado.sesion.usuario.debe_cambiar_clave);
  }

  function pantallaPermitida(nombre) {
    if (!estado.sesion) return 'ingreso';
    if (claveObligatoria()) return 'clave';
    if (!estado.sesion.usuario.acepto_condiciones) return 'condiciones';
    if (nombre === 'ingreso' || nombre === 'condiciones' || !$('#p-' + nombre)) return 'inicio';
    if (PANTALLAS_GESTION.indexOf(nombre) >= 0 && !esRolGestion()) return 'inicio';
    return nombre;
  }

  // ---------- Menú inferior: se esconde al bajar y vuelve al subir (solo celular) ----------
  var ultimoDesplazamiento = 0;
  var desplazamientoPendiente = false;
  function mostrarMenuInferior() {
    $('#navegacion').classList.remove('nav-oculta');
    ultimoDesplazamiento = window.pageYOffset;
  }
  function revisarDesplazamiento() {
    desplazamientoPendiente = false;
    var y = window.pageYOffset;
    var cambio = y - ultimoDesplazamiento;
    if (Math.abs(cambio) < 8) return;
    var alFinal = window.innerHeight + y >= document.documentElement.scrollHeight - 4;
    var menuLateral = document.body.classList.contains('vista-ancha') && window.matchMedia('(min-width: 1024px)').matches;
    var esconder = cambio > 0 && y > 80 && !alFinal && !menuLateral;
    $('#navegacion').classList.toggle('nav-oculta', esconder);
    ultimoDesplazamiento = y;
  }
  function alDesplazar() {
    if (desplazamientoPendiente) return;
    desplazamientoPendiente = true;
    window.requestAnimationFrame(revisarDesplazamiento);
  }

  function mostrarPantalla(solicitada) {
    var nombre = pantallaPermitida(solicitada);
    if (nombre !== solicitada) {
      history.replaceState(null, '', '#' + nombre);
    }
    $$('.pantalla').forEach(function (p) { p.hidden = p.id !== 'p-' + nombre; });
    var conNav = PANTALLAS_CON_NAV.indexOf(nombre) >= 0 && !(nombre === 'clave' && claveObligatoria());
    $('#navegacion').hidden = !conNav;
    $('#barra-superior').hidden = !conNav;
    document.body.classList.toggle('con-navegacion', conNav);
    // Vista ancha en computador para administrador y coordinadores.
    document.body.classList.toggle('vista-ancha', conNav && esRolGestion());
    $$('[data-solo-gestion]').forEach(function (el) { el.hidden = !esRolGestion(); });
    if (estado.sesion) {
      $('#nav-nombre').textContent = estado.sesion.usuario.nombre;
      $('#nav-rol').textContent = NOMBRES_ROL[estado.sesion.usuario.rol] || '';
    }
    var navActivo = nombre === 'usuario-nuevo' ? 'usuarios' : nombre;
    if (nombre === 'personas' && estado.liderVotantes) navActivo = 'lideres';
    $$('[data-nav]').forEach(function (a) {
      var activo = a.getAttribute('data-nav') === navActivo;
      a.classList.toggle('activo', activo);
      if (activo) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    window.scrollTo(0, 0);
    mostrarMenuInferior();
    if (nombre !== 'registrar' && estado.corrigiendo) cancelarCorreccion();
    if (nombre !== 'inicio') clearTimeout(temporizadorTablero);

    var alMostrar = { inicio: cargarInicio, registrar: prepararRegistro, personas: prepararPersonas, clave: prepararClave };
    if (alMostrar[nombre]) alMostrar[nombre]();
    else if (pantallasExtra[nombre]) pantallasExtra[nombre]();
  }

  function rutaActual() {
    return (location.hash || '#inicio').slice(1);
  }

  // =====================================================================
  // Ingreso y condiciones
  // =====================================================================

  async function enviarIngreso(ev) {
    ev.preventDefault();
    var cedula = soloDigitos($('#ing-cedula').value);
    var clave = $('#ing-clave').value;
    if (!cedula || !clave) return mostrarError('#ing-error', 'Escriba su cédula y su clave.');
    mostrarError('#ing-error', '');
    var boton = ev.target.querySelector('button[type=submit]');
    boton.disabled = true;
    boton.textContent = 'Ingresando…';
    var r = await window.Api.llamar('ingresar', { cedula: cedula, clave: clave });
    boton.disabled = false;
    boton.textContent = 'Ingresar';
    if (!r.ok) return mostrarError('#ing-error', r.error.mensaje);
    $('#ing-clave').value = '';
    guardarSesion(r.datos.token, r.datos.usuario);
    irA('inicio'); // pantallaPermitida lleva a la clave obligatoria o a las condiciones si hace falta.
  }

  async function enviarCondiciones(ev) {
    ev.preventDefault();
    if (!$('#acepto').checked) return;
    var boton = $('#btn-aceptar');
    boton.disabled = true;
    var r = await api('aceptarCondiciones', {});
    boton.disabled = false;
    if (!r.ok) return toast(r.error.mensaje);
    guardarSesion(estado.sesion.token, r.datos.usuario);
    irA('inicio');
  }

  // =====================================================================
  // Inicio
  // =====================================================================

  var LIMITE_RANKING = 10;
  var LIMITE_AVISOS = 5;

  function formatoPorcentaje(p) {
    if (p === null || p === undefined) return '';
    return Number(p).toLocaleString('es-CO', { maximumFractionDigits: 1 }) + ' %';
  }

  function formatoFechaLarga(iso) {
    if (!iso) return '';
    var texto = new Date(iso + 'T00:00:00Z').toLocaleDateString('es-CO', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'
    });
    return texto.charAt(0).toUpperCase() + texto.slice(1);
  }

  function haceCuanto(iso) {
    var min = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
    if (isNaN(min)) return '';
    if (min < 1) return 'Actualizado hace menos de un minuto';
    if (min === 1) return 'Actualizado hace 1 minuto';
    return 'Actualizado hace ' + min + ' minutos';
  }

  /** Barra de progreso. El ancho se aplica después con aplicarAnchos() (la CSP no permite estilos en línea). */
  function barra(porcentaje, etiqueta, delgada) {
    var p = Math.max(0, Math.min(100, Number(porcentaje) || 0));
    return '<div class="barra' + (delgada ? ' barra-delgada' : '') + '" role="progressbar" aria-valuemin="0" aria-valuemax="100"' +
      ' aria-valuenow="' + Math.round(p) + '" aria-label="' + esc(etiqueta) + '"><div class="barra-relleno" data-ancho="' + p + '"></div></div>';
  }

  function aplicarAnchos(contenedor) {
    Array.prototype.forEach.call(contenedor.querySelectorAll('[data-ancho]'), function (el) {
      el.style.width = el.getAttribute('data-ancho') + '%';
    });
    Array.prototype.forEach.call(contenedor.querySelectorAll('[data-alto]'), function (el) {
      el.style.height = el.getAttribute('data-alto') + '%';
    });
  }

  // ---------- Gráfica de registros por día ----------

  function formatoDiaCorto(dia) {
    return new Date(dia + 'T00:00:00Z').toLocaleDateString('es-CO', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  }

  function formatoDiaConSemana(dia) {
    return new Date(dia + 'T00:00:00Z').toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  }

  /** Barras de los últimos 30 días. Una sola serie: sin leyenda; fin de semana en gris claro. */
  function tarjetaSerie(serie, titulo) {
    if (!serie || !serie.length) return '';
    var maximo = serie.reduce(function (m, x) { return Math.max(m, x.registros); }, 0);
    var total = serie.reduce(function (a, x) { return a + x.registros; }, 0);
    var columnas = serie.map(function (x, i) {
      var diaSemana = new Date(x.dia + 'T00:00:00Z').getUTCDay();
      var finde = diaSemana === 0 || diaSemana === 6;
      var alto = maximo ? Math.max(x.registros ? 3 : 0, (x.registros / maximo) * 100) : 0;
      var tip = formatoDiaConSemana(x.dia) + ': ' + formatoNumero(x.registros) + (x.registros === 1 ? ' registro' : ' registros');
      return '<div class="g-col' + (finde ? ' g-finde' : '') + (i === serie.length - 1 ? ' g-hoy' : '') + '" data-tip="' + esc(tip) + '">' +
        '<div class="g-barra" data-alto="' + alto + '"></div></div>';
    }).join('');
    var tabla = '<table class="oculto-visual"><caption>' + esc(titulo) + '</caption><tr><th>Día</th><th>Registros</th></tr>' +
      serie.map(function (x) { return '<tr><td>' + esc(formatoDiaConSemana(x.dia)) + '</td><td>' + x.registros + '</td></tr>'; }).join('') + '</table>';
    var mitad = serie[Math.floor(serie.length / 2)].dia;
    return '<div class="tarjeta tarjeta-grafica">' +
      '<div class="grafica-cabecera"><h2>' + esc(titulo) + '</h2>' +
      '<span class="suave">' + esc(formatoNumero(total)) + ' en 30 días' + (maximo ? ' · máximo ' + esc(formatoNumero(maximo)) + ' en un día' : '') + '</span></div>' +
      '<div class="grafica" aria-hidden="true">' + columnas + '</div>' +
      '<div class="grafica-ejes" aria-hidden="true"><span>' + esc(formatoDiaCorto(serie[0].dia)) + '</span><span>' + esc(formatoDiaCorto(mitad)) + '</span><span>Hoy</span></div>' +
      '<p class="grafica-nota">Gris claro: sábado y domingo.</p>' + tabla + '</div>';
  }

  // ---------- Tablas ordenables (vista de computador) ----------

  function celda(col, f) {
    var v = f[col.campo];
    if (col.tipo === 'pos') {
      return '<span class="rk-pos' + (v <= 3 && f.personas > 0 ? ' rk-pos-destacada' : '') + '">' + esc(v) + '</span>';
    }
    if (col.tipo === 'num') return esc(formatoNumero(v));
    if (col.tipo === 'avance') {
      if (!f.meta) return '<span class="suave">Sin meta</span>';
      return '<div class="celda-avance">' + barra(v, f.nombre + ': ' + formatoPorcentaje(v), true) +
        '<span>' + esc(formatoPorcentaje(v)) + '</span></div>';
    }
    if (col.tipo === 'dia') return esc(textoDia(v));
    if (col.tipo === 'nombre') return '<strong title="' + esc(v) + '">' + esc(nombreCorto(v)) + '</strong>';
    if (col.tipo === 'persona') return '<span title="' + esc(v) + '">' + esc(nombreCorto(v)) + '</span>';
    return esc(v);
  }

  function valorOrden(col, f) {
    var v = f[col.campo];
    if (col.tipo === 'avance') return v === null || v === undefined ? -1 : v;
    if (col.tipo === 'num' || col.tipo === 'pos') return Number(v) || 0;
    return String(v || '');
  }

  function filasTabla(id) {
    var t = estado.tablas[id];
    var col = t.columnas.filter(function (c) { return c.campo === t.campo; })[0];
    var filas = t.filas.slice().sort(function (a, b) {
      var va = valorOrden(col, a);
      var vb = valorOrden(col, b);
      var r = typeof va === 'number' ? va - vb : va.localeCompare(vb, 'es', { numeric: true });
      if (r === 0) r = a.posicion - b.posicion;
      return t.asc ? r : -r;
    });
    return filas.map(function (f) {
      return '<tr>' + t.columnas.map(function (c) {
        return '<td class="' + (c.tipo === 'num' ? 'num' : '') + (c.tipo === 'avance' ? ' col-avance' : '') + '">' + celda(c, f) + '</td>';
      }).join('') + '</tr>';
    }).join('');
  }

  function encabezadoTabla(id) {
    var t = estado.tablas[id];
    return t.columnas.map(function (c) {
      var ordenada = c.campo === t.campo;
      var flecha = ordenada ? (t.asc ? ' ▲' : ' ▼') : '';
      return '<th class="' + (c.tipo === 'num' ? 'num' : '') + '"' +
        (ordenada ? ' aria-sort="' + (t.asc ? 'ascending' : 'descending') + '"' : '') + '>' +
        '<button type="button" class="orden" data-tabla="' + id + '" data-campo="' + c.campo + '">' + esc(c.titulo) + flecha + '</button></th>';
    }).join('');
  }

  function tablaOrdenable(id, titulo, columnas, filas) {
    // Al actualizar se conserva el orden que eligió la persona.
    var antes = estado.tablas[id];
    estado.tablas[id] = { columnas: columnas, filas: filas || [], campo: antes ? antes.campo : 'posicion', asc: antes ? antes.asc : true };
    if (!filas || !filas.length) {
      return '<div class="tarjeta"><h2>' + esc(titulo) + '</h2><p class="suave">Todavía no hay datos.</p></div>';
    }
    return '<div class="tarjeta tarjeta-tabla" id="tabla-' + id + '"><h2>' + esc(titulo) + '</h2>' +
      '<div class="tabla-desplazable"><table class="tabla"><thead><tr>' + encabezadoTabla(id) + '</tr></thead>' +
      '<tbody>' + filasTabla(id) + '</tbody></table></div></div>';
  }

  function ordenarTabla(id, campo) {
    var t = estado.tablas[id];
    if (!t) return;
    if (t.campo === campo) t.asc = !t.asc;
    else {
      t.campo = campo;
      // Números de mayor a menor; textos y posición en orden ascendente.
      var col = t.columnas.filter(function (c) { return c.campo === campo; })[0];
      t.asc = !(col.tipo === 'num' || col.tipo === 'avance');
    }
    var contenedor = $('#tabla-' + id);
    contenedor.querySelector('thead tr').innerHTML = encabezadoTabla(id);
    contenedor.querySelector('tbody').innerHTML = filasTabla(id);
    aplicarAnchos(contenedor);
  }

  var COLUMNAS_COORDINADORES = [
    { campo: 'posicion', titulo: '#', tipo: 'pos' },
    { campo: 'nombre', titulo: 'Coordinador', tipo: 'nombre' },
    { campo: 'lideres_activos', titulo: 'Líderes', tipo: 'num' },
    { campo: 'personas', titulo: 'Votantes', tipo: 'num' },
    { campo: 'hoy', titulo: 'Hoy', tipo: 'num' },
    { campo: 'semana', titulo: 'Semana', tipo: 'num' },
    { campo: 'inactivos', titulo: 'Inactivos', tipo: 'num' }
  ];

  function columnasLideres(conCoordinador) {
    var cols = [
      { campo: 'posicion', titulo: '#', tipo: 'pos' },
      { campo: 'nombre', titulo: 'Líder', tipo: 'nombre' }
    ];
    if (conCoordinador) cols.push({ campo: 'coordinador', titulo: 'Coordinador', tipo: 'persona' });
    return cols.concat([
      { campo: 'personas', titulo: 'Votantes', tipo: 'num' },
      { campo: 'hoy', titulo: 'Hoy', tipo: 'num' },
      { campo: 'semana', titulo: 'Semana', tipo: 'num' },
      { campo: 'ultimo_registro', titulo: 'Último registro', tipo: 'dia' }
    ]);
  }

  function tarjetaCifra(valor, etiqueta, detalle) {
    return '<div class="tarjeta cifra"><span class="cifra-valor">' + esc(valor) + '</span>' +
      '<span class="cifra-etiqueta">' + esc(etiqueta) + '</span>' +
      (detalle ? '<span class="cifra-detalle">' + esc(detalle) + '</span>' : '') + '</div>';
  }

  function esAncho() {
    return CONSULTA_ANCHO.matches && document.body.classList.contains('vista-ancha');
  }

  function tarjetaCuentaRegresiva(t) {
    if (t.dias_restantes === null || t.dias_restantes === undefined) return '';
    var numero = t.dias_restantes === 0 ? 'Hoy' : formatoNumero(t.dias_restantes);
    var texto = t.dias_restantes === 0 ? 'es la elección' : (t.dias_restantes === 1 ? 'día para la elección' : 'días para la elección');
    return '<div class="tarjeta cuenta-regresiva">' +
      '<span class="cr-numero">' + esc(numero) + '</span>' +
      '<span class="cr-texto">' + esc(texto) + '</span>' +
      '<span class="cr-fecha">' + esc(formatoFechaLarga(t.fecha_eleccion)) + '</span></div>';
  }

  /**
   * Tarjeta con una cifra. Con conMeta (solo el administrador, en Personas registradas) muestra
   * la meta general, la barra y el enlace para cambiarla; si no, solo el número.
   */
  function tarjetaAvance(titulo, valor, meta, porcentaje, detalle, conMeta) {
    var tieneMeta = conMeta && meta > 0;
    return '<div class="tarjeta avance">' +
      '<div class="avance-cabecera"><span class="avance-titulo">' + esc(titulo) + '</span>' +
      (tieneMeta ? '<span class="avance-porcentaje">' + esc(formatoPorcentaje(porcentaje)) + '</span>' : '') + '</div>' +
      '<p class="avance-cifra"><strong>' + esc(formatoNumero(valor)) + '</strong>' +
      (tieneMeta ? ' de ' + esc(formatoNumero(meta)) : '') +
      (conMeta && !tieneMeta ? ' <span class="suave">sin meta definida</span>' : '') + '</p>' +
      (tieneMeta ? barra(porcentaje, titulo + ': ' + formatoPorcentaje(porcentaje)) : '') +
      (detalle ? '<p class="avance-detalle">' + esc(detalle) + '</p>' : '') +
      (conMeta ? '<p class="avance-detalle"><button type="button" class="boton-texto enlace-meta" data-cambiar-meta>Cambiar meta general</button></p>' : '') +
      '</div>';
  }

  function detalleDiaSemana(x) {
    return 'Hoy: ' + formatoNumero(x.hoy) + ' · Esta semana: ' + formatoNumero(x.semana);
  }

  function listaExpandible(items, limite, textoBoton) {
    var html = items.map(function (h, i) { return i < limite ? h : h.replace(/^<li/, '<li data-extra hidden'); }).join('');
    var boton = items.length > limite
      ? '<button type="button" class="boton-texto ver-todos" data-ver-todos>' + esc(textoBoton) + ' (' + items.length + ')</button>'
      : '';
    return { html: html, boton: boton };
  }

  function bloqueRanking(titulo, filas, conCoordinador) {
    if (!filas || !filas.length) {
      return '<div class="tarjeta"><h2>' + esc(titulo) + '</h2><p class="suave">Todavía no hay datos.</p></div>';
    }
    var items = filas.map(function (f) {
      var detalle = ['Hoy ' + formatoNumero(f.hoy)];
      if (f.lideres_activos !== undefined) detalle.push(f.lideres_activos === 1 ? '1 líder' : f.lideres_activos + ' líderes');
      if (conCoordinador && f.coordinador) detalle.push(nombreCorto(f.coordinador));
      var destacado = f.posicion <= 3 && f.personas > 0 ? ' rk-destacado' : '';
      return '<li class="rk-item' + destacado + '"><span class="rk-pos">' + f.posicion + '</span><div class="rk-cuerpo">' +
        '<div class="rk-fila"><span class="rk-nombre" title="' + esc(f.nombre) + '">' + esc(nombreCorto(f.nombre)) + '</span>' +
        '<span class="rk-valor">' + esc(formatoNumero(f.personas)) + '</span></div>' +
        '<span class="rk-detalle">' + esc(detalle.join(' · ')) + '</span></div></li>';
    });
    var lista = listaExpandible(items, LIMITE_RANKING, 'Ver todos');
    return '<div class="tarjeta ranking-bloque"><h2>' + esc(titulo) + '</h2><ol class="ranking">' + lista.html + '</ol>' + lista.boton + '</div>';
  }

  function bloqueInactivos(inactivos, conCoordinador) {
    if (!inactivos || !inactivos.length) return '';
    var titulo = inactivos.length === 1
      ? '1 líder sin registrar hace 7 días o más'
      : inactivos.length + ' líderes sin registrar hace 7 días o más';
    var items = inactivos.map(function (x) {
      var texto = x.nunca ? 'No ha registrado a nadie (' + x.dias + ' días desde su creación)' : x.dias + ' días sin registrar';
      return '<li><strong title="' + esc(x.nombre) + '">' + esc(nombreCorto(x.nombre)) + '</strong>: ' + esc(texto) +
        (conCoordinador && x.coordinador ? ' · ' + esc(nombreCorto(x.coordinador)) : '') + '</li>';
    });
    var lista = listaExpandible(items, LIMITE_AVISOS, 'Ver todos');
    return '<div class="aviso aviso-inactivos"><p class="aviso-titulo">' + esc(titulo) + '</p>' +
      '<ul class="lista-avisos">' + lista.html + '</ul>' + lista.boton + '</div>';
  }

  // ---------- Datos de votación (solo cantidades, sin porcentajes) ----------

  /** Barra apilada en grises: con puesto y mesa, con puesto sin mesa, falta el puesto. */
  function barraVotacion(v, gruesa) {
    var total = v.completos + v.falta_mesa + v.falta_puesto;
    if (!total) return '';
    var seg = function (n, clase) {
      return n ? '<span class="' + clase + '" data-ancho="' + (n * 100 / total) + '">' + (gruesa ? esc(formatoNumero(n)) : '') + '</span>' : '';
    };
    return '<div class="apilada' + (gruesa ? ' apilada-gruesa' : '') + '" role="img" aria-label="' +
      esc(formatoNumero(v.completos) + ' con puesto y mesa, ' + formatoNumero(v.falta_mesa) + ' con puesto sin mesa, ' + formatoNumero(v.falta_puesto) + ' sin puesto') + '">' +
      seg(v.completos, 'seg-completo') + seg(v.falta_mesa, 'seg-mesa') + seg(v.falta_puesto, 'seg-puesto') + '</div>';
  }

  function leyendaVotacion(v) {
    var fila = function (clase, texto, n) {
      return '<li><i class="' + clase + '" aria-hidden="true"></i><span>' + esc(texto) + '</span><b>' + esc(formatoNumero(n)) + '</b></li>';
    };
    return '<ul class="leyenda-votacion">' + fila('seg-completo', 'Con puesto y mesa', v.completos) +
      fila('seg-mesa', 'Con puesto, falta la mesa', v.falta_mesa) + fila('seg-puesto', 'Falta el puesto', v.falta_puesto) + '</ul>';
  }

  /** Líder: aviso con acción. Administrador y coordinador: gráfica y botón a Líderes. */
  function tarjetaVotacion(t) {
    var v = t.votacion;
    if (!v) return '';
    var faltan = v.falta_mesa + v.falta_puesto;
    if (t.rol === 'LIDER') {
      if (!v.total) return '';
      if (!faltan) return '<div class="tarjeta tarjeta-votacion"><p class="cta-votacion"><span><strong>Todos sus votantes tienen puesto y mesa</strong></span></p></div>';
      return '<div class="tarjeta tarjeta-votacion"><div class="cta-votacion cta-sola"><span><strong>' +
        esc(faltan === 1 ? '1 votante por completar' : formatoNumero(faltan) + ' votantes por completar') +
        '</strong>Les falta puesto o mesa</span><a href="#personas" class="boton boton-primario boton-mini" data-ir-votantes>Ver en Votantes</a></div></div>';
    }
    var cta = faltan
      ? '<div class="cta-votacion"><span><strong>' + esc(formatoNumero(faltan) + (faltan === 1 ? ' votante sin puesto o mesa' : ' votantes sin puesto o mesa')) + '</strong>' +
        esc(t.rol === 'ADMIN' ? 'Vea por coordinador y líder' : 'Vea qué líder los tiene') + '</span>' +
        '<a href="#lideres" class="boton boton-primario boton-mini">Ver líderes</a></div>'
      : '';
    return '<div class="tarjeta tarjeta-votacion"><div class="votacion-cabecera"><h2>Datos de votación</h2>' +
      '<span class="suave">' + esc(formatoNumero(v.total) + (v.total === 1 ? ' votante' : ' votantes')) + '</span></div>' +
      (v.total ? barraVotacion(v, true) + leyendaVotacion(v) : '<p class="suave">Todavía no hay votantes.</p>') + cta + '</div>';
  }

  function pintarTablero(t) {
    estado.ultimoTablero = t;
    var ancho = esAncho();
    var kpis = tarjetaCuentaRegresiva(t);
    var avisos = '';
    var rankings = '';
    var resumen = null;
    var tituloSerie = 'Mis registros por día';

    if (t.rol === 'LIDER') {
      kpis += tarjetaAvance('Mis votantes', t.propio.personas, 0, null, detalleDiaSemana(t.propio));
    } else if (t.rol === 'COORDINADOR') {
      resumen = t.equipo;
      tituloSerie = 'Registros de mi equipo por día';
      kpis += tarjetaAvance('Votantes de mi equipo', t.equipo.personas, 0, null,
        ancho ? '' : detalleDiaSemana(t.equipo) + ' · ' + (t.equipo.lideres_activos === 1 ? '1 líder activo' : t.equipo.lideres_activos + ' líderes activos'));
      if (ancho) kpis += tarjetaCifra(formatoNumero(t.equipo.lideres_activos), 'líderes activos', '');
      avisos = bloqueInactivos(t.inactivos, false);
      rankings = ancho
        ? tablaOrdenable('lideres', 'Mis líderes', columnasLideres(false), t.ranking_lideres)
        : bloqueRanking('Ranking de mis líderes', t.ranking_lideres, false);
    } else {
      resumen = t.general;
      tituloSerie = 'Registros por día';
      kpis += tarjetaAvance('Votantes registrados', t.general.personas, t.general.meta, t.general.porcentaje, ancho ? '' : detalleDiaSemana(t.general), true);
      kpis += tarjetaAvance('Líderes activos', t.lideres.activos, 0, null, '');
      avisos = bloqueInactivos(t.inactivos, true);
      rankings = ancho
        ? tablaOrdenable('coordinadores', 'Coordinadores', COLUMNAS_COORDINADORES, t.ranking_coordinadores) +
          tablaOrdenable('lideres', 'Líderes', columnasLideres(true), t.ranking_lideres)
        : bloqueRanking('Ranking de coordinadores', t.ranking_coordinadores, false) +
          bloqueRanking('Ranking de líderes', t.ranking_lideres, true);
    }
    if (ancho && resumen) kpis += tarjetaCifra(formatoNumero(resumen.hoy), 'registros hoy', formatoNumero(resumen.semana) + ' esta semana');

    var serie = tarjetaSerie(t.serie_dias, tituloSerie);
    var votacion = tarjetaVotacion(t);
    if (ancho) {
      var lateral = avisos || '<div class="aviso aviso-ok"><p class="aviso-titulo">Sin alertas</p><p>Todos los líderes han registrado en los últimos 7 días.</p></div>';
      $('#inicio-tablero').innerHTML = '<div class="kpis kpis-' + (t.rol === 'LIDER' ? 2 : 4) + '">' + kpis + '</div>' + votacion +
        '<div class="fila-doble">' + serie + '<div class="columna-alertas"><h2 class="titulo-seccion">Alertas</h2>' + lateral + '</div></div>';
      $('#inicio-avisos').innerHTML = '';
    } else {
      $('#inicio-tablero').innerHTML = kpis + votacion + serie;
      $('#inicio-avisos').innerHTML = avisos;
    }
    $('#inicio-rankings').innerHTML = rankings;
    $('#inicio-campana').textContent = t.nombre_campana || '';
    $('#inicio-actualizado').textContent = textoActualizado(t);
    ['#inicio-tablero', '#inicio-rankings'].forEach(function (x) { aplicarAnchos($(x)); });
  }

  function textoActualizado(t) {
    if (!esRolGestion()) return haceCuanto(t.actualizado);
    var hora = new Date(estado.ultimaConsultaTablero || Date.now()).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });
    return 'Se actualiza cada minuto · última consulta: ' + hora;
  }

  var temporizadorTablero = null;

  /** Programa la próxima actualización automática de Inicio (solo administrador y coordinadores). */
  function programarTablero() {
    clearTimeout(temporizadorTablero);
    if (!estado.sesion || !esRolGestion() || $('#p-inicio').hidden) return;
    temporizadorTablero = setTimeout(function () {
      // Con la pestaña oculta o sin señal no se pide nada; se pone al día al volver.
      if ($('#p-inicio').hidden) return; // Se fue a otra pantalla: al volver a Inicio se carga de nuevo.
      if (document.visibilityState === 'visible' && navigator.onLine) cargarInicio(false, true);
      else programarTablero();
    }, INTERVALO_TABLERO_MS);
  }

  /** Al volver a la pestaña o recuperar la señal, si pasó más de un minuto, actualiza de una vez. */
  function ponerAlDiaTablero() {
    if (!estado.sesion || !esRolGestion() || $('#p-inicio').hidden || !navigator.onLine) return;
    if (Date.now() - estado.ultimaConsultaTablero >= INTERVALO_TABLERO_MS) cargarInicio(false, true);
  }

  /** Vuelve a dibujar el tablero sin cerrar las listas que la persona abrió con "Ver todos". */
  function repintarConservando(t) {
    var abiertos = [];
    $$('#inicio-rankings [data-ver-todos], #inicio-avisos [data-ver-todos], #inicio-tablero [data-ver-todos]').forEach(function (b, i) {
      if (b.textContent === 'Ver menos') abiertos.push(i);
    });
    pintarTablero(t);
    var botones = $$('#inicio-rankings [data-ver-todos], #inicio-avisos [data-ver-todos], #inicio-tablero [data-ver-todos]');
    abiertos.forEach(function (i) { if (botones[i]) botones[i].click(); });
  }

  /**
   * Carga las cifras de Inicio.
   * silencioso: actualización automática; no cambia el botón ni muestra avisos si falla.
   */
  async function cargarInicio(forzar, silencioso) {
    clearTimeout(temporizadorTablero);
    var u = estado.sesion.usuario;
    if (silencioso) {
      if (!estado.sesion || $('#p-inicio').hidden) return;
      var rs = await api('tablero', {});
      if (!estado.sesion || $('#p-inicio').hidden) return;
      if (rs.ok) {
        estado.ultimaConsultaTablero = Date.now();
        repintarConservando(rs.datos);
      }
      programarTablero();
      return;
    }
    $('#inicio-saludo').textContent = 'Hola, ' + u.nombre.split(' ')[0];
    $('#inicio-rol').textContent = NOMBRES_ROL[u.rol] || u.rol;
    $('#cuenta-datos').innerHTML = esc(u.nombre) + '<br>C.C. ' + esc(formatoCedula(u.cedula)) + ' · ' + esc(NOMBRES_ROL[u.rol]);
    $('#inicio-gestion').hidden = !esRolGestion();
    var tablero = $('#inicio-tablero');
    if (!tablero.children.length) {
      tablero.innerHTML = '<div class="tarjeta cargando alto-cr"></div><div class="tarjeta cargando alto-avance"></div>';
    }
    var boton = $('#btn-actualizar');
    boton.disabled = true;
    boton.textContent = 'Actualizando…';
    pintarInstalar();
    actualizarPendientes();
    sincronizar();
    precargarZonas();
    var r = await api('tablero', forzar === true ? { forzar: true } : {});
    boton.disabled = false;
    boton.textContent = 'Actualizar';
    if (estado.sesion) programarTablero();
    if (!r.ok) {
      if (r.error.codigo === 'SIN_SESION') return;
      var sinSenal = r.error.codigo === 'SIN_CONEXION';
      var mensaje = sinSenal
        ? 'Sin señal. Las cifras se actualizan cuando vuelva la señal. Puede seguir registrando votantes: quedan guardadas en el teléfono.'
        : r.error.mensaje;
      // Si todavía no hay cifras en pantalla, el aviso va en su lugar; si ya hay, se conservan y se avisa aparte.
      if (tablero.querySelector('.cargando') || !estado.ultimoTablero) tablero.innerHTML = '<div class="aviso">' + esc(mensaje) + '</div>';
      else toast(sinSenal ? 'Sin señal: no se pudieron actualizar las cifras.' : mensaje);
      return;
    }
    estado.ultimaConsultaTablero = Date.now();
    pintarTablero(r.datos);
  }

  // =====================================================================
  // Zonas (compartidas por Registrar y Personas)
  // =====================================================================

  /** La lista de zonas se guarda en el teléfono para poder registrar sin señal (no tiene datos personales). */
  function zonasGuardadas() {
    try { return JSON.parse(localStorage.getItem(CLAVE_ZONAS) || 'null'); } catch (e) { return null; }
  }

  async function obtenerZonas() {
    if (estado.zonas) return estado.zonas;
    var r = await api('zonas', {});
    if (!r.ok) {
      var guardadas = zonasGuardadas();
      if (guardadas) return (estado.zonas = guardadas);
      if (r.error.codigo !== 'SIN_SESION') {
        toast(r.error.codigo === 'SIN_CONEXION'
          ? 'Sin señal: la lista de barrios y veredas se carga la primera vez que haya señal.'
          : r.error.mensaje);
      }
      return null;
    }
    estado.zonas = r.datos;
    try { localStorage.setItem(CLAVE_ZONAS, JSON.stringify(r.datos)); } catch (e) { /* sin espacio */ }
    return estado.zonas;
  }

  /** Deja la lista de zonas lista en el teléfono desde que entra, por si después se va la señal. */
  function precargarZonas() {
    if (!estado.zonas && navigator.onLine) obtenerZonas();
  }

  /** Barrios (y veredas cuando existan) con "Otro barrio" al final. */
  function opcionesZonas(zonas, textoVacio) {
    var opcion = function (z) { return '<option value="' + esc(z.id_zona) + '">' + esc(z.nombre) + '</option>'; };
    var barrios = zonas.filter(function (z) { return z.tipo === 'barrio'; });
    var veredas = zonas.filter(function (z) { return z.tipo === 'vereda'; });
    var otros = zonas.filter(function (z) { return z.tipo !== 'barrio' && z.tipo !== 'vereda'; });
    var cuerpo = veredas.length
      ? '<optgroup label="Barrios">' + barrios.map(opcion).join('') + '</optgroup>' +
        '<optgroup label="Veredas">' + veredas.map(opcion).join('') + '</optgroup>'
      : barrios.map(opcion).join('');
    return '<option value="">' + esc(textoVacio) + '</option>' + cuerpo + otros.map(opcion).join('');
  }

  function zonaPorId(id) {
    return (estado.zonas || []).filter(function (z) { return z.id_zona === id; })[0] || null;
  }

  // =====================================================================
  // Registrar persona
  // =====================================================================

  function errorCampo(campo, mensaje) {
    var el = document.querySelector('[data-error="' + campo + '"]');
    if (el) el.textContent = mensaje || '';
    var input = $('#form-registro [name="' + campo + '"]');
    if (input) input.setAttribute('aria-invalid', mensaje ? 'true' : 'false');
  }

  function limpiarErroresRegistro() {
    $$('#form-registro [data-error]').forEach(function (el) { el.textContent = ''; });
    $$('#form-registro [aria-invalid]').forEach(function (el) { el.setAttribute('aria-invalid', 'false'); });
    mostrarError('#reg-error', '');
  }

  function estadoCedula(texto, tipo) {
    var el = $('#estado-cedula');
    el.textContent = texto || '';
    el.className = 'estado-campo' + (tipo ? ' ' + tipo : '');
    $('#reg-cedula').setAttribute('aria-invalid', tipo === 'error' ? 'true' : 'false');
  }

  /** Registro de la cola de este usuario con esa cédula (sin contar el que se está corrigiendo). */
  function enCola(cedula) {
    return estado.pendientes.filter(function (p) {
      return p.cedula === cedula && !(estado.corrigiendo && estado.corrigiendo.id === p.id);
    })[0] || null;
  }

  var MENSAJE_EN_COLA = 'Esta cédula ya está en sus registros sin enviar.';

  var verificarCedula = debounce(async function (cedula) {
    if (cedula !== soloDigitos($('#reg-cedula').value)) return;
    if (enCola(cedula)) {
      estado.cedula = { valor: cedula, existe: true, verificada: true };
      estadoCedula(MENSAJE_EN_COLA, 'error');
      return;
    }
    if (!navigator.onLine) {
      estado.cedula = { valor: cedula, existe: false, verificada: false };
      estadoCedula('Sin señal: la cédula se verificará al enviar.', 'pendiente');
      return;
    }
    estadoCedula('Verificando…', 'pendiente');
    var r = await api('verificarCedula', { cedula: cedula });
    if (cedula !== soloDigitos($('#reg-cedula').value)) return; // El usuario siguió escribiendo.
    if (!r.ok) {
      estado.cedula = { valor: cedula, existe: false, verificada: false };
      estadoCedula(r.error.codigo === 'SIN_CONEXION' ? 'No se pudo verificar ahora. Se verificará al guardar.' : r.error.mensaje,
        r.error.codigo === 'DATOS_INVALIDOS' ? 'error' : 'pendiente');
      return;
    }
    estado.cedula = { valor: cedula, existe: r.datos.existe, verificada: true };
    if (r.datos.existe) {
      var texto = r.datos.mensaje;
      if (r.datos.registrada_por) texto += '. Registrada por ' + r.datos.registrada_por + '.';
      estadoCedula(texto, 'error');
    } else {
      estadoCedula('Cédula disponible', 'ok');
    }
  }, 500);

  function alEscribirCedula() {
    var input = $('#reg-cedula');
    var limpio = soloDigitos(input.value).slice(0, 10);
    if (input.value !== limpio) input.value = limpio;
    estado.cedula = { valor: limpio, existe: false, verificada: false };
    if (limpio.length >= 6) {
      estadoCedula('', '');
      verificarCedula(limpio);
    } else {
      estadoCedula(limpio.length ? 'La cédula debe tener entre 6 y 10 dígitos.' : '', '');
    }
  }

  function alCambiarZona() {
    var zona = zonaPorId($('#reg-zona').value);
    $('#campo-barrio-otro').hidden = !zona || zona.tipo !== 'otro';
    errorCampo('id_zona', '');
  }

  async function prepararRegistro() {
    var select = $('#reg-zona');
    if (!select.dataset.cargado) {
      var zonas = await obtenerZonas();
      if (zonas) {
        select.innerHTML = opcionesZonas(zonas, 'Seleccione el barrio');
        select.dataset.cargado = '1';
      }
    }
    if (rol() === 'ADMIN' && !estado.lideres) {
      var r = await api('lideresAsignables', {});
      if (!r.ok && !$('#reg-lider').options.length) $('#reg-lider').innerHTML = '<option value="">Yo (administrador)</option>';
      if (r.ok) {
        estado.lideres = r.datos;
        $('#reg-lider').innerHTML = '<option value="">Yo (administrador)</option>' + r.datos.map(function (l) {
          return '<option value="' + esc(l.id) + '">' + esc(l.nombre) + ' · ' + esc(NOMBRES_ROL[l.rol]) + '</option>';
        }).join('');
      }
    }
    $('#campo-lider').hidden = rol() !== 'ADMIN';
    if (estado.corrigiendo && !estado.corrigiendo.lleno) llenarCorreccion();
  }

  function datosRegistro() {
    var f = $('#form-registro');
    return {
      cedula: soloDigitos(f.cedula.value),
      nombre_completo: f.nombre_completo.value.trim().replace(/\s+/g, ' '),
      telefono: soloDigitos(f.telefono.value),
      id_zona: f.id_zona.value,
      barrio_otro: zonaPorId(f.id_zona.value) && zonaPorId(f.id_zona.value).tipo === 'otro' ? f.barrio_otro.value.trim() : '',
      lider_id: rol() === 'ADMIN' ? f.lider_id.value : '',
      autoriza_datos: f.autoriza_datos.checked
    };
  }

  /** Validación en el teléfono (el servidor vuelve a validar todo). */
  function validarRegistro(d) {
    var errores = {};
    if (!/^\d{6,10}$/.test(d.cedula)) errores.cedula = 'La cédula debe tener entre 6 y 10 dígitos.';
    else if (enCola(d.cedula)) errores.cedula = MENSAJE_EN_COLA;
    else if (estado.cedula.valor === d.cedula && estado.cedula.existe) errores.cedula = 'Esta cédula ya está registrada en la campaña.';
    if (d.nombre_completo.length < 5 || d.nombre_completo.split(' ').length < 2) errores.nombre_completo = 'Escriba el nombre completo (nombres y apellidos).';
    else if (/[0-9<>{}\[\]\\]/.test(d.nombre_completo)) errores.nombre_completo = 'El nombre tiene caracteres no permitidos.';
    if (!/^3\d{9}$/.test(d.telefono)) errores.telefono = 'El teléfono debe tener 10 dígitos y empezar por 3.';
    if (!d.id_zona) errores.id_zona = 'Seleccione un barrio o vereda de la lista.';
    if (!d.autoriza_datos) errores.autoriza_datos = 'El votante debe autorizar el tratamiento de sus datos.';
    return errores;
  }

  function reiniciarFormularioRegistro() {
    var f = $('#form-registro');
    var lider = f.lider_id.value;
    f.reset();
    f.lider_id.value = lider; // El administrador suele registrar varias para el mismo líder.
    estado.cedula = { valor: '', existe: false, verificada: false };
    estadoCedula('', '');
    alCambiarZona();
    limpiarErroresRegistro();
    f.cedula.focus();
  }

  async function enviarRegistro(ev) {
    ev.preventDefault();
    if (estado.enviando) return;
    limpiarErroresRegistro();
    var d = datosRegistro();
    var errores = validarRegistro(d);
    var campos = Object.keys(errores);
    if (campos.length) {
      campos.forEach(function (c) {
        if (c === 'cedula') estadoCedula(errores[c], 'error'); else errorCampo(c, errores[c]);
      });
      var primero = $('#form-registro [name="' + campos[0] + '"]');
      if (primero) primero.focus();
      return;
    }

    estado.enviando = true;
    var boton = $('#btn-registrar');
    boton.disabled = true;
    boton.textContent = 'Guardando…';
    var r = navigator.onLine
      ? await api('registrarPersona', d)
      : { ok: false, error: { codigo: 'SIN_CONEXION' } };
    if (!r.ok && r.error && r.error.codigo === 'SIN_CONEXION') {
      // Sin señal (o se cayó durante el envío): se guarda en el teléfono y se envía después.
      // Si el envío sí había llegado, al reenviarlo el servidor responde CEDULA_PROPIA y se toma como enviado.
      await guardarEnCola(d);
      estado.enviando = false;
      boton.disabled = false;
      boton.textContent = 'Registrar votante';
      return;
    }
    estado.enviando = false;
    boton.disabled = false;
    boton.textContent = 'Registrar votante';

    // Si hubo reintento y el primer envío sí llegó, el servidor responde que ya está en su lista.
    var exito = r.ok || (r.error && r.error.codigo === 'CEDULA_PROPIA' && r.intentos > 1);
    if (exito) {
      await terminarCorreccion();
      toast('Votante registrado');
      reiniciarFormularioRegistro();
      return;
    }
    var e = r.error || {};
    if (e.codigo === 'CEDULA_REPETIDA' || e.codigo === 'CEDULA_PROPIA') {
      estado.cedula = { valor: d.cedula, existe: true, verificada: true };
      estadoCedula(e.mensaje, 'error');
      $('#reg-cedula').focus();
    } else if (e.extra && e.extra.campo) {
      if (e.extra.campo === 'cedula') estadoCedula(e.mensaje, 'error'); else errorCampo(e.extra.campo, e.mensaje);
    } else if (e.codigo !== 'SESION_INVALIDA') {
      mostrarError('#reg-error', e.mensaje || 'No se pudo registrar. Intente de nuevo.');
    }
  }

  // =====================================================================
  // Personas
  // =====================================================================

  function filtrosPersonas() {
    var d = {
      buscar: $('#per-buscar').value.trim(),
      id_zona: $('#per-zona').value,
      filtro: $('#per-filtro').value,
      votacion: estado.votacion
    };
    if (estado.liderVotantes) d.lider_id = estado.liderVotantes.id;
    else if (esRolGestion()) {
      d.lider_id = $('#per-lider').value;
      if (rol() === 'ADMIN') d.coordinador_id = $('#per-coordinador').value;
    }
    return d;
  }

  /** Dato de la tarjeta del votante; si está vacío muestra "Falta". */
  function datoVotante(titulo, valor, clase) {
    return '<div' + (clase ? ' class="' + clase + '"' : '') + '><dt>' + esc(titulo) + '</dt><dd>' +
      (valor ? '<span title="' + esc(valor) + '">' + esc(valor) + '</span>' : '<span class="falta">Falta</span>') + '</dd></div>';
  }

  /** Botón de editar: si falta puesto o mesa dice qué completar (negro). */
  function botonEditar(p, compacto) {
    var texto = p.votacion === 'falta_puesto' ? 'Completar puesto' : (p.votacion === 'falta_mesa' ? 'Completar mesa' : 'Editar');
    var completar = p.votacion !== 'completo';
    var clase = completar ? 'boton boton-mini boton-completar' : 'boton boton-secundario boton-mini';
    var foco = p.votacion === 'falta_mesa' ? 'mesa' : (p.votacion === 'falta_puesto' ? 'puesto' : '');
    return '<button type="button" class="' + clase + (compacto ? ' boton-icono' : '') + '" data-editar-persona="' + esc(p.id) + '"' +
      (foco ? ' data-foco="' + foco + '"' : '') + ' title="' + esc(texto) + '" aria-label="' + esc(texto + ': ' + p.nombre_completo) + '">' +
      ICONO_EDITAR + (compacto ? '' : esc(texto)) + '</button>';
  }

  function botonWhatsApp(p, compacto) {
    return '<a class="boton boton-secundario boton-mini' + (compacto ? ' boton-icono' : '') + '" href="' + esc(enlaceWhatsApp(p.telefono)) +
      '" target="_blank" rel="noopener noreferrer" data-whatsapp="' + esc(p.id) + '" title="WhatsApp"' +
      ' aria-label="Escribir por WhatsApp a ' + esc(p.nombre_completo) + '">' + ICONO_WHATSAPP + (compacto ? '' : 'WhatsApp') + '</a>';
  }

  function itemPersona(p) {
    estado.itemsPersonas[p.id] = p;
    var lider = p.lider !== undefined && !estado.liderVotantes
      ? '<span class="votante-lider" title="' + esc(p.lider) + '">Líder: ' + esc(p.lider ? nombreCorto(p.lider) : 'Sin asignar') + '</span>'
      : '';
    return '<li class="tarjeta persona votante">' +
      '<div class="persona-cabecera"><strong>' + esc(p.nombre_completo) + '</strong>' + lider + '</div>' +
      '<dl class="datos-votante">' +
      datoVotante('Cédula', formatoCedula(p.cedula)) +
      datoVotante('Teléfono', formatoTelefono(p.telefono)) +
      datoVotante('Barrio', p.zona, 'dato-ancho') +
      datoVotante('Puesto de votación', p.puesto, 'dato-puesto') +
      datoVotante('Mesa', p.mesa, 'dato-mesa') +
      '</dl>' +
      '<div class="acciones-persona">' + botonWhatsApp(p) + botonEditar(p) + '</div></li>';
  }

  /** En computador (menú lateral) los votantes se ven en tabla. */
  function tablaVotantes(items) {
    var conLider = items.length && items[0].lider !== undefined && !estado.liderVotantes;
    var falta = '<span class="falta">Falta</span>';
    var filas = items.map(function (p) {
      estado.itemsPersonas[p.id] = p;
      return '<tr><td class="col-nombre" title="' + esc(p.nombre_completo) + '"><strong>' + esc(p.nombre_completo) + '</strong></td>' +
        '<td>' + esc(formatoCedula(p.cedula)) + '</td><td>' + esc(formatoTelefono(p.telefono)) + '</td>' +
        '<td class="col-texto" title="' + esc(p.zona) + '">' + esc(p.zona) + '</td>' +
        '<td class="col-texto col-puesto" title="' + esc(p.puesto) + '">' + (p.puesto ? esc(p.puesto) : falta) + '</td>' +
        '<td class="num">' + (p.mesa ? esc(p.mesa) : falta) + '</td>' +
        (conLider ? '<td class="col-texto" title="' + esc(p.lider) + '">' + esc(p.lider ? nombreCorto(p.lider) : 'Sin asignar') + '</td>' : '') +
        '<td class="col-acciones">' + botonWhatsApp(p, true) + botonEditar(p, true) + '</td></tr>';
    }).join('');
    return '<div class="tarjeta tabla-desplazable"><table class="tabla tabla-fija' + (conLider ? ' con-lider' : '') + '"><thead><tr>' +
      '<th>Nombre</th><th>Cédula</th><th>Teléfono</th><th>Barrio</th><th>Puesto de votación</th><th class="num">Mesa</th>' +
      (conLider ? '<th>Líder</th>' : '') + '<th><span class="oculto-visual">Acciones</span></th></tr></thead><tbody>' + filas + '</tbody></table></div>';
  }

  /** Los tres cuadros de Votantes: cantidades que también filtran la lista. */
  function pintarCuadros(conteos) {
    $$('#per-cuadros [data-votacion]').forEach(function (b) {
      var clave = b.getAttribute('data-votacion');
      b.querySelector('b').textContent = formatoNumero(conteos ? conteos[clave] : 0);
      var activo = estado.votacion === clave;
      b.classList.toggle('activo', activo);
      b.setAttribute('aria-pressed', activo ? 'true' : 'false');
    });
    $('#per-ver-todos').hidden = !estado.votacion;
  }

  function elegirVotacion(clave) {
    estado.votacion = estado.votacion === clave ? '' : clave;
    cargarPersonas(1);
  }

  // ---------- WhatsApp y edición de personas ----------

  var ICONO_WHATSAPP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l1.3-4A8 8 0 1 1 8 18.7z"/><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1-1.5-2-1-1 .8a4 4 0 0 1-2-2l.8-1-1-2z"/></svg>';
  var ICONO_EDITAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/></svg>';

  /** Chat uno a uno con la persona. Nunca envíos masivos. */
  function enlaceWhatsApp(telefono) {
    return 'https://wa.me/57' + soloDigitos(telefono);
  }

  /** Guarda el último contacto. Si no hay señal no pasa nada: el chat se abre igual. */
  function registrarContactoPersona(id) {
    if (navigator.onLine) api('registrarContacto', { id: id, medio: 'whatsapp' });
  }

  /** Copia un texto. En páginas sin https (pruebas) usa el método viejo. */
  async function copiarAlPortapapeles(texto) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(texto);
        return true;
      }
    } catch (e) { /* se intenta el método viejo */ }
    var area = document.createElement('textarea');
    area.value = texto;
    area.setAttribute('readonly', '');
    area.className = 'oculto-visual';
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    area.remove();
    return ok;
  }

  // ---------- Puestos de votación ----------

  /** Minúsculas y sin tildes, para buscar "san mar" y encontrar "San Martín". */
  function normalizar(texto) {
    return String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  async function obtenerPuestos() {
    if (estado.puestos) return estado.puestos;
    try { estado.puestos = JSON.parse(localStorage.getItem(CLAVE_PUESTOS) || 'null'); } catch (e) { estado.puestos = null; }
    var r = await api('puestos', {});
    if (r.ok) {
      estado.puestos = r.datos;
      try { localStorage.setItem(CLAVE_PUESTOS, JSON.stringify(r.datos)); } catch (e) { /* sin espacio */ }
    }
    return estado.puestos;
  }

  function nombrePuesto(id) {
    var p = (estado.puestos || []).filter(function (x) { return x.id_puesto === id; })[0];
    return p ? p.nombre : '';
  }

  function resaltar(nombre, consulta) {
    if (!consulta) return esc(nombre);
    var i = normalizar(nombre).indexOf(consulta);
    // normalizar() no cambia la longitud de un nombre sin espacios dobles, así que el índice sirve.
    if (i < 0 || normalizar(nombre).length !== nombre.length) return esc(nombre);
    return esc(nombre.slice(0, i)) + '<mark>' + esc(nombre.slice(i, i + consulta.length)) + '</mark>' + esc(nombre.slice(i + consulta.length));
  }

  function mostrarResultadosPuesto() {
    var entrada = $('#ep-puesto');
    var consulta = normalizar(entrada.value);
    var lista = $('#ep-puestos');
    var puestos = estado.puestos || [];
    var palabras = consulta ? consulta.split(' ') : [];
    var hallados = puestos.filter(function (p) {
      var n = normalizar(p.nombre);
      return palabras.every(function (w) { return n.indexOf(w) >= 0; });
    });
    lista.innerHTML = hallados.length
      ? hallados.map(function (p) {
        return '<li role="option" data-puesto="' + esc(p.id_puesto) + '" tabindex="-1">' + resaltar(p.nombre, palabras.length === 1 ? consulta : '') + '</li>';
      }).join('')
      : '<li class="sin-resultados">No hay puestos con ese nombre.</li>';
    lista.hidden = false;
    entrada.setAttribute('aria-expanded', 'true');
  }

  function cerrarResultadosPuesto() {
    $('#ep-puestos').hidden = true;
    $('#ep-puesto').setAttribute('aria-expanded', 'false');
  }

  function elegirPuesto(id) {
    $('#ep-id-puesto').value = id;
    $('#ep-puesto').value = nombrePuesto(id);
    errorEdicion('id_puesto', '');
    cerrarResultadosPuesto();
    $('#ep-mesa').focus();
  }

  function errorEdicion(campo, mensaje) {
    var p = $('[data-error-ep="' + campo + '"]');
    if (p) p.textContent = mensaje || '';
  }

  async function abrirEdicionPersona(id, foco) {
    var p = estado.itemsPersonas[id];
    if (!p) return;
    var f = $('#form-persona');
    f.reset();
    $$('[data-error-ep]').forEach(function (x) { x.textContent = ''; });
    $('#ep-error').hidden = true;
    cerrarResultadosPuesto();
    var zonas = await obtenerZonas();
    if (!zonas) { toast('Sin señal: no se pueden editar los datos ahora.'); return; }
    await obtenerPuestos();
    $('#ep-zona').innerHTML = opcionesZonas(zonas, 'Seleccione el barrio');
    f.cedula.value = p.cedula;
    f.nombre_completo.value = p.nombre_completo;
    f.telefono.value = p.telefono;
    f.id_zona.value = zonaPorId(p.id_zona) ? p.id_zona : '';
    f.barrio_otro.value = p.barrio_otro || '';
    $('#ep-id-puesto').value = p.id_puesto || '';
    $('#ep-puesto').value = p.id_puesto ? (nombrePuesto(p.id_puesto) || p.puesto || '') : '';
    $('#ep-mesa').value = p.mesa || '';
    $('#ep-consulta-texto').textContent = 'Al tocar, se copia la cédula ' + formatoCedula(p.cedula) + ' para pegarla en la Registraduría.';
    var esAdmin = rol() === 'ADMIN';
    f.cedula.readOnly = !esAdmin;
    $('#ep-cedula-ayuda').hidden = esAdmin;
    alCambiarZonaEdicion();
    $('#ep-titulo').textContent = 'Editar votante';
    $('#form-persona').dataset.id = id;
    $('#dlg-persona').showModal();
    // "Completar puesto" o "Completar mesa" llevan directo al campo que falta.
    var campoFoco = foco === 'puesto' ? $('#ep-puesto') : (foco === 'mesa' ? $('#ep-mesa') : null);
    if (campoFoco) {
      campoFoco.focus();
      campoFoco.scrollIntoView({ block: 'center' });
    }
  }

  function alCambiarZonaEdicion() {
    var zona = zonaPorId($('#ep-zona').value);
    $('#ep-campo-otro').hidden = !zona || zona.tipo !== 'otro';
    errorEdicion('id_zona', '');
  }

  async function guardarEdicionPersona(ev) {
    ev.preventDefault();
    var f = $('#form-persona');
    var zona = zonaPorId(f.id_zona.value);
    var d = {
      id: f.dataset.id,
      cedula: soloDigitos(f.cedula.value),
      nombre_completo: f.nombre_completo.value.trim().replace(/\s+/g, ' '),
      telefono: soloDigitos(f.telefono.value),
      id_zona: f.id_zona.value,
      barrio_otro: zona && zona.tipo === 'otro' ? f.barrio_otro.value.trim() : '',
      id_puesto: $('#ep-puesto').value.trim() ? $('#ep-id-puesto').value : '',
      mesa: soloDigitos($('#ep-mesa').value)
    };
    $$('[data-error-ep]').forEach(function (x) { x.textContent = ''; });
    $('#ep-error').hidden = true;
    var errores = {};
    if (!/^\d{6,10}$/.test(d.cedula)) errores.cedula = 'La cédula debe tener entre 6 y 10 dígitos.';
    if (d.nombre_completo.length < 5 || d.nombre_completo.split(' ').length < 2) errores.nombre_completo = 'Escriba el nombre completo (nombres y apellidos).';
    if (d.telefono.length === 12 && d.telefono.indexOf('57') === 0) d.telefono = d.telefono.slice(2);
    if (!/^3\d{9}$/.test(d.telefono)) errores.telefono = 'El teléfono debe tener 10 dígitos y empezar por 3.';
    if (!d.id_zona) errores.id_zona = 'Seleccione el barrio.';
    if ($('#ep-puesto').value.trim() && !d.id_puesto) errores.id_puesto = 'Seleccione un puesto de la lista.';
    if (d.mesa && (Number(d.mesa) < 1 || Number(d.mesa) > 999)) errores.mesa = 'La mesa debe ser un número entre 1 y 999.';
    else if (d.mesa && !d.id_puesto && !errores.id_puesto) errores.mesa = 'Seleccione primero el puesto de votación.';
    if (Object.keys(errores).length) {
      Object.keys(errores).forEach(function (k) { errorEdicion(k, errores[k]); });
      return;
    }
    var boton = $('#ep-guardar');
    boton.disabled = true;
    boton.textContent = 'Guardando…';
    var r = await api('editarPersona', d);
    boton.disabled = false;
    boton.textContent = 'Guardar cambios';
    if (!r.ok) {
      if (r.error.codigo === 'SIN_SESION') return;
      var campo = r.error.extra && r.error.extra.campo;
      if (campo && $('[data-error-ep="' + campo + '"]')) errorEdicion(campo, r.error.mensaje);
      else if (r.error.codigo === 'CEDULA_REPETIDA') errorEdicion('cedula', r.error.mensaje);
      else {
        $('#ep-error').textContent = r.error.codigo === 'SIN_CONEXION' ? 'Sin señal. Intente cuando vuelva la señal.' : r.error.mensaje;
        $('#ep-error').hidden = false;
      }
      return;
    }
    $('#dlg-persona').close();
    toast(r.datos.cambios.length ? 'Datos actualizados' : 'No hubo cambios');
    if (r.datos.cambios.length) cargarPersonas(estado.personas.pagina);
  }

  // ---------- Meta general (solo administrador) ----------

  function abrirMeta() {
    var t = estado.ultimoTablero;
    $('#meta-valor').value = t && t.general && t.general.meta ? String(t.general.meta) : '';
    $('[data-error-meta]').textContent = '';
    $('#dlg-meta').showModal();
    $('#meta-valor').focus();
  }

  async function guardarMeta(ev) {
    ev.preventDefault();
    var valor = soloDigitos($('#meta-valor').value);
    if (!valor || Number(valor) < 1) { $('[data-error-meta]').textContent = 'Escriba un número mayor que cero.'; return; }
    var boton = $('#meta-guardar');
    boton.disabled = true;
    var r = await api('guardarMetaGeneral', { meta: valor });
    boton.disabled = false;
    if (!r.ok) {
      $('[data-error-meta]').textContent = r.error.codigo === 'SIN_CONEXION' ? 'Sin señal. Intente cuando vuelva la señal.' : r.error.mensaje;
      return;
    }
    $('#dlg-meta').close();
    toast('Meta guardada: ' + formatoNumero(r.datos.meta) + ' votantes');
    cargarInicio();
  }

  var consultaPersonas = 0;
  async function cargarPersonas(pagina) {
    var lista = $('#per-lista');
    var tabla = $('#per-tabla');
    var id = ++consultaPersonas;
    $('#per-conteo').textContent = 'Cargando…';
    var datos = filtrosPersonas();
    datos.pagina = pagina || 1;
    pintarCuadros(estado.ultimosConteos);
    var r = await api('listarPersonas', datos);
    if (id !== consultaPersonas) return; // Llegó una consulta más reciente.
    if (!r.ok) {
      $('#per-conteo').textContent = '';
      var mensaje = r.error.codigo === 'SIN_CONEXION'
        ? 'Sin señal. La lista completa se ve cuando haya señal. Sus registros sin enviar aparecen arriba.'
        : r.error.mensaje;
      lista.innerHTML = '<li class="aviso">' + esc(mensaje) + '</li>';
      lista.hidden = false;
      tabla.hidden = true;
      $('#per-cuadros').hidden = true;
      $('#per-paginacion').hidden = true;
      return;
    }
    var d = r.datos;
    estado.personas = { pagina: d.pagina, paginas: d.paginas };
    estado.ultimosConteos = d.conteos;
    $('#per-cuadros').hidden = !d.conteos || !d.conteos.total;
    pintarCuadros(d.conteos);
    var base = d.conteos ? d.conteos.total : d.total;
    var texto = base === 1 ? '1 votante' : formatoNumero(base) + ' votantes';
    if (estado.votacion) texto = formatoNumero(d.total) + ' de ' + texto + ' ' + TEXTOS_VOTACION[estado.votacion];
    else if (base) texto += ' · toque un cuadro para filtrar';
    $('#per-conteo').textContent = texto;
    estado.itemsPersonas = {};
    var vacio = estado.votacion ? 'No hay votantes en este grupo.' : 'No hay votantes que coincidan con la búsqueda.';
    if (esAncho() && d.items.length) {
      tabla.innerHTML = tablaVotantes(d.items);
      tabla.hidden = false;
      lista.innerHTML = '';
      lista.hidden = true;
    } else {
      lista.innerHTML = d.items.length ? d.items.map(itemPersona).join('') : '<li class="aviso">' + esc(vacio) + '</li>';
      lista.hidden = false;
      tabla.innerHTML = '';
      tabla.hidden = true;
    }
    $('#per-paginacion').hidden = d.paginas <= 1;
    $('#per-pagina').textContent = 'Página ' + d.pagina + ' de ' + d.paginas;
    $('#per-anterior').disabled = d.pagina <= 1;
    $('#per-siguiente').disabled = d.pagina >= d.paginas;
  }

  /** Líderes y coordinadores para los filtros de Votantes (administrador y coordinadores). */
  async function cargarFiltrosLideres() {
    if (!esRolGestion() || estado.lideresFiltro) return;
    var r = await api('lideresVotacion', {});
    if (!r.ok) return;
    estado.lideresFiltro = r.datos;
    var orden = function (a, b) { return a.nombre.localeCompare(b.nombre, 'es', { numeric: true }); };
    var lideres = r.datos.lideres.slice().sort(orden);
    var actualL = $('#per-lider').value;
    $('#per-lider').innerHTML = '<option value="">Líderes</option>' + lideres.map(function (l) {
      return '<option value="' + esc(l.id) + '">' + esc(nombreCorto(l.nombre)) + (l.rol === 'COORDINADOR' ? ' (coordinador)' : '') + '</option>';
    }).join('');
    $('#per-lider').value = actualL;
    if (rol() === 'ADMIN') {
      var actualC = $('#per-coordinador').value;
      $('#per-coordinador').innerHTML = '<option value="">Coordinadores</option>' + r.datos.coordinadores.map(function (c) {
        return '<option value="' + esc(c.id) + '">' + esc(nombreCorto(c.nombre)) + '</option>';
      }).join('');
      $('#per-coordinador').value = actualC;
    }
  }

  /** Cabecera del líder elegido en Líderes, o el título normal de Votantes. */
  function pintarCabeceraVotantes() {
    var l = estado.liderVotantes;
    $('#per-lider-cabecera').hidden = !l;
    $('#per-titulo').hidden = !!l;
    $('#per-titulo').textContent = rol() === 'LIDER' ? 'Mis votantes' : 'Votantes';
    $('#per-campo-lider').hidden = !esRolGestion() || !!l;
    $('#per-campo-coordinador').hidden = rol() !== 'ADMIN' || !!l;
    if (!l) return;
    $('#per-volver').textContent = rol() === 'COORDINADOR' ? '‹ Mis líderes' : '‹ Líderes';
    $('#per-lider-nombre').textContent = l.nombre;
    var datos = [];
    if (l.cedula) datos.push('C.C. ' + formatoCedula(l.cedula));
    if (l.telefono) datos.push(formatoTelefono(l.telefono));
    if (l.rol === 'COORDINADOR') datos.push('Coordinador');
    else if (rol() === 'ADMIN' && l.coordinador) datos.push('Coord. ' + nombreCorto(l.coordinador));
    $('#per-lider-datos').textContent = datos.join(' · ');
    var wa = $('#per-lider-whatsapp');
    wa.hidden = !l.telefono;
    if (l.telefono) wa.href = enlaceWhatsApp(l.telefono);
  }

  /** Desde Líderes: muestra los votantes de un líder. */
  function abrirVotantesDeLider(lider) {
    estado.liderVotantes = lider;
    estado.votacion = '';
    estado.ultimosConteos = null;
    $('#per-buscar').value = '';
    irA('personas');
  }

  async function prepararPersonas() {
    actualizarPendientes();
    pintarCabeceraVotantes();
    var select = $('#per-zona');
    if (!select.dataset.cargado) {
      var zonas = await obtenerZonas();
      if (zonas) {
        var actual = select.value;
        select.innerHTML = opcionesZonas(zonas, 'Barrios');
        select.value = actual;
        select.dataset.cargado = '1';
      }
    }
    cargarPersonas(1);
    cargarFiltrosLideres();
  }

  // =====================================================================
  // Cambiar clave
  // =====================================================================

  function prepararClave() {
    var obligatoria = claveObligatoria();
    $('#form-clave').reset();
    mostrarError('#cla-error', '');
    $('#clave-titulo').textContent = obligatoria ? 'Cree su clave' : 'Cambiar clave';
    $('#clave-intro').hidden = !obligatoria;
    $('#cla-actual-etiqueta').textContent = obligatoria ? 'Clave temporal que le entregaron' : 'Clave actual';
    $('#clave-cancelar').hidden = obligatoria;
    $('#clave-salir').hidden = !obligatoria;
  }

  async function enviarClave(ev) {
    ev.preventDefault();
    var actual = $('#cla-actual').value;
    var nueva = $('#cla-nueva').value;
    if (!actual || !nueva) return mostrarError('#cla-error', 'Complete todos los campos.');
    if (nueva.length < 8 || !/[A-Za-z]/.test(nueva) || !/[0-9]/.test(nueva)) {
      return mostrarError('#cla-error', 'La clave nueva debe tener mínimo 8 caracteres, con al menos una letra y un número.');
    }
    if (nueva !== $('#cla-confirmar').value) return mostrarError('#cla-error', 'Las claves nuevas no coinciden.');
    var boton = ev.target.querySelector('button[type=submit]');
    boton.disabled = true;
    var r = await api('cambiarClave', { actual: actual, nueva: nueva });
    boton.disabled = false;
    if (!r.ok) return mostrarError('#cla-error', r.error.mensaje);
    guardarSesion(r.datos.token, r.datos.usuario);
    toast('Clave guardada');
    irA('inicio'); // Si faltan las condiciones de uso, pantallaPermitida lleva allá.
  }

  // =====================================================================
  // Conexión
  // =====================================================================

  function actualizarConexion() {
    var enLinea = navigator.onLine;
    var pendientes = estado.pendientes.filter(function (p) { return p.estado === 'pendiente'; }).length;
    var texto = (enLinea ? 'En línea' : 'Sin señal') +
      (pendientes ? ' · ' + pendientes + (pendientes === 1 ? ' pendiente' : ' pendientes') : '');
    ['#conexion', '#nav-conexion'].forEach(function (sel) {
      var el = $(sel);
      el.classList.toggle('sin-senal', !enLinea);
      el.querySelector('.texto').textContent = texto;
    });
  }

  // =====================================================================
  // Cola de registros sin señal
  // =====================================================================

  async function guardarEnCola(d) {
    var disponible = window.Cola && await window.Cola.disponible();
    if (!disponible || !estado.sesion) {
      mostrarError('#reg-error', 'No hay señal y este navegador no permite guardar en el teléfono. ' +
        'Intente de nuevo cuando tenga señal.');
      return false;
    }
    try {
      await window.Cola.agregar(estado.sesion.usuario.id, d);
    } catch (e) {
      mostrarError('#reg-error', 'No se pudo guardar en el teléfono. Revise el espacio disponible e intente de nuevo.');
      return false;
    }
    await terminarCorreccion();
    await actualizarPendientes();
    toast('Sin señal: quedó guardado en el teléfono. Se enviará cuando haya señal.');
    reiniciarFormularioRegistro();
    return true;
  }

  /** Lee la cola del usuario actual y actualiza indicador, Inicio y Personas. */
  async function actualizarPendientes() {
    var usuario = estado.sesion ? estado.sesion.usuario.id : null;
    var items = [];
    if (usuario && window.Cola) {
      try { items = await window.Cola.listar(usuario); } catch (e) { items = []; }
    }
    if (!estado.sesion || estado.sesion.usuario.id !== usuario) return; // Cambió la sesión mientras leía.
    estado.pendientes = items;
    pintarPendientes();
  }

  function textoCantidad(n, singular, plural) {
    return n === 1 ? '1 ' + singular : n + ' ' + plural;
  }

  function itemPendiente(p) {
    var d = p.datos || {};
    var rechazado = p.estado === 'rechazado';
    var acciones = rechazado
      ? '<button type="button" class="boton boton-secundario boton-chico" data-cola="corregir" data-id="' + esc(p.id) + '">Corregir</button>' +
        '<button type="button" class="boton boton-secundario boton-chico" data-cola="descartar" data-id="' + esc(p.id) + '">Descartar</button>'
      : '';
    return '<li class="tarjeta persona persona-' + (rechazado ? 'rechazada' : 'pendiente') + '">' +
      '<div class="persona-cabecera"><strong>' + esc(p.nombre_completo) + '</strong>' +
      '<span class="chips"><span class="chip ' + (rechazado ? 'chip-negro' : 'chip-borde chip-punteado') + '">' +
      (rechazado ? 'Rechazado' : 'Pendiente') + '</span></span></div>' +
      '<p class="persona-linea">C.C. ' + esc(formatoCedula(p.cedula)) + ' · ' + esc(formatoTelefono(d.telefono || '')) + '</p>' +
      '<p class="persona-linea">' + (rechazado ? esc(p.mensaje) : 'Guardado en el teléfono ' + esc(textoFechaCorta(p.creado))) + '</p>' +
      (acciones ? '<div class="acciones-usuario">' + acciones + '</div>' : '') +
      '</li>';
  }

  function textoFechaCorta(iso) {
    var f = new Date(iso);
    if (isNaN(f.getTime())) return '';
    return f.toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  }

  function pintarPendientes() {
    actualizarConexion();
    var items = estado.pendientes;
    var pendientes = items.filter(function (p) { return p.estado === 'pendiente'; });
    var rechazados = items.filter(function (p) { return p.estado === 'rechazado'; });

    // Inicio: resumen con botón para enviar.
    var bloque = $('#inicio-pendientes');
    if (!items.length) {
      bloque.hidden = true;
      bloque.innerHTML = '';
    } else {
      var partes = [];
      if (pendientes.length) partes.push(textoCantidad(pendientes.length, 'registro sin enviar', 'registros sin enviar'));
      if (rechazados.length) partes.push(textoCantidad(rechazados.length, 'rechazado', 'rechazados'));
      var detalle = rechazados.length
        ? 'Revise los rechazados en Votantes: puede corregirlos o descartarlos.'
        : (navigator.onLine ? 'Se están enviando.' : 'Se enviarán solos cuando vuelva la señal.');
      bloque.innerHTML = '<p class="aviso-titulo">' + esc(partes.join(' · ')) + '</p><p>' + esc(detalle) + '</p>' +
        '<div class="acciones-usuario">' +
        (pendientes.length ? '<button type="button" class="boton boton-primario boton-chico" data-cola="enviar">Enviar ahora</button>' : '') +
        '<a href="#personas" class="boton boton-secundario boton-chico">Ver en Votantes</a></div>';
      bloque.hidden = false;
    }

    // Personas: los de la cola van arriba de la lista.
    $('#per-pendientes').innerHTML = items.length
      ? '<h2 class="titulo-seccion">Sin enviar</h2><ul class="lista-personas">' + items.map(itemPendiente).join('') + '</ul>'
      : '';
  }

  var sincronizando = false;

  /**
   * Envía uno por uno los registros pendientes del usuario actual.
   * Se llama al abrir la app, al volver la señal, al volver a la app y con "Enviar ahora".
   */
  async function sincronizar(manual) {
    if (sincronizando || !estado.sesion || !window.Cola) return;
    if (claveObligatoria() || !estado.sesion.usuario.acepto_condiciones) return;
    if (!navigator.onLine) {
      if (manual) toast('Sin señal. Se enviarán cuando vuelva la señal.');
      return;
    }
    sincronizando = true;
    var token = estado.sesion.token;
    var enviados = 0;
    var rechazados = 0;
    var detenido = null;
    try {
      var items = (await window.Cola.listar(estado.sesion.usuario.id)).filter(function (p) { return p.estado === 'pendiente'; });
      for (var i = 0; i < items.length; i++) {
        var item = items[i];
        var r = await api('registrarPersona', item.datos, { modo: 'sin_senal', fecha_real: item.creado });
        if (!estado.sesion || estado.sesion.token !== token) break; // Cerró sesión o venció mientras enviaba.
        var codigo = r.ok ? 'OK' : (r.error && r.error.codigo) || '';
        if (r.ok || codigo === 'CEDULA_PROPIA') {
          // CEDULA_PROPIA: ya estaba en su lista (por ejemplo, un envío anterior sí llegó).
          await window.Cola.quitar(item.id);
          enviados++;
        } else if (codigo === 'CEDULA_REPETIDA' || codigo === 'DATOS_INVALIDOS' || codigo === 'SIN_PERMISO') {
          await window.Cola.actualizar(item.id, {
            estado: 'rechazado',
            mensaje: r.error.mensaje || 'El servidor no aceptó este registro.',
            campo: (r.error.extra && r.error.extra.campo) || (codigo === 'CEDULA_REPETIDA' ? 'cedula' : '')
          });
          rechazados++;
        } else {
          // Sin señal, servidor ocupado, límite de solicitudes o sesión: se intenta más tarde.
          detenido = codigo;
          break;
        }
        await actualizarPendientes();
      }
    } catch (e) {
      detenido = 'ERROR';
    } finally {
      sincronizando = false;
    }
    if (!estado.sesion || estado.sesion.token !== token) return;
    await actualizarPendientes();
    var mensajes = [];
    if (enviados) mensajes.push(textoCantidad(enviados, 'registro enviado', 'registros enviados'));
    if (rechazados) mensajes.push(textoCantidad(rechazados, 'rechazado: revíselo en Votantes', 'rechazados: revíselos en Votantes'));
    if (mensajes.length) toast(mensajes.join(' · '));
    else if (manual && detenido) toast('No se pudo enviar ahora. Se intentará de nuevo en un momento.');
    if (enviados && !$('#p-inicio').hidden) cargarInicio();
    if ((enviados || rechazados) && !$('#p-personas').hidden) cargarPersonas(1);
  }

  async function descartarPendiente(id) {
    var item = estado.pendientes.filter(function (p) { return p.id === id; })[0];
    if (!item) return;
    var ok = await confirmar('Descartar registro',
      'Se borrará del teléfono el registro de ' + item.nombre_completo + '. No se enviará.', 'Descartar');
    if (!ok) return;
    await window.Cola.quitar(id);
    await actualizarPendientes();
    toast('Registro descartado');
  }

  function corregirPendiente(id) {
    var item = estado.pendientes.filter(function (p) { return p.id === id; })[0];
    if (!item) return;
    estado.corrigiendo = { id: item.id, datos: item.datos, mensaje: item.mensaje, campo: item.campo, lleno: false };
    if (rutaActual() === 'registrar') prepararRegistro(); else irA('registrar');
  }

  /** Pasa los datos del registro rechazado al formulario para corregirlo. */
  function llenarCorreccion() {
    var c = estado.corrigiendo;
    var f = $('#form-registro');
    f.reset();
    limpiarErroresRegistro();
    ['cedula', 'nombre_completo', 'telefono', 'id_zona', 'barrio_otro'].forEach(function (k) {
      if (f[k] && c.datos[k] !== undefined) f[k].value = c.datos[k];
    });
    if (rol() === 'ADMIN' && c.datos.lider_id) f.lider_id.value = c.datos.lider_id;
    f.autoriza_datos.checked = !!c.datos.autoriza_datos;
    alCambiarZona();
    c.lleno = true;
    $('#reg-correccion-texto').textContent = c.mensaje || '';
    $('#reg-correccion').hidden = false;
    alEscribirCedula();
    if (c.campo && c.campo !== 'cedula') errorCampo(c.campo, c.mensaje);
    var campo = $('#form-registro [name="' + (c.campo || 'cedula') + '"]');
    if (campo) campo.focus();
  }

  /** El registro corregido ya se envió o quedó en la cola: se quita el rechazado. */
  async function terminarCorreccion() {
    var c = estado.corrigiendo;
    if (!c) return;
    estado.corrigiendo = null;
    $('#reg-correccion').hidden = true;
    try { await window.Cola.quitar(c.id); } catch (e) { /* ya no estaba */ }
    await actualizarPendientes();
  }

  function cancelarCorreccion() {
    estado.corrigiendo = null;
    $('#reg-correccion').hidden = true;
    reiniciarFormularioRegistro();
  }

  // =====================================================================
  // Instalar la app
  // =====================================================================

  var eventoInstalar = null;

  function esAppInstalada() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }

  function esIphone() {
    return /iphone|ipad|ipod/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  function pintarInstalar() {
    var bloque = $('#inicio-instalar');
    var oculto = false;
    try { oculto = localStorage.getItem(CLAVE_INSTALAR_OCULTO) === '1'; } catch (e) { /* sin acceso */ }
    if (!estado.sesion || esAppInstalada() || oculto || (!eventoInstalar && !esIphone())) {
      bloque.hidden = true;
      return;
    }
    var cuerpo = eventoInstalar
      ? '<p>Instálela en este teléfono: abre más rápido y se puede usar sin señal.</p>' +
        '<div class="acciones-usuario"><button type="button" class="boton boton-primario boton-chico" data-instalar="si">Instalar app</button>' +
        '<button type="button" class="boton boton-secundario boton-chico" data-instalar="no">Ahora no</button></div>'
      : '<p>En el iPhone, abra esta página en Safari, toque <strong>Compartir</strong> (el cuadro con la flecha hacia arriba) ' +
        'y luego <strong>Agregar a pantalla de inicio</strong>. Así se puede usar sin señal.</p>' +
        '<div class="acciones-usuario"><button type="button" class="boton boton-secundario boton-chico" data-instalar="no">Entendido</button></div>';
    bloque.innerHTML = '<p class="aviso-titulo">Instale la app</p>' + cuerpo;
    bloque.hidden = false;
  }

  async function instalar() {
    if (!eventoInstalar) return;
    var evento = eventoInstalar;
    eventoInstalar = null;
    evento.prompt();
    try { await evento.userChoice; } catch (e) { /* la persona cerró el aviso */ }
    pintarInstalar();
  }

  function registrarServiceWorker() {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
    navigator.serviceWorker.register('sw.js').then(function (reg) {
      // Al abrir la app con señal se busca una versión nueva.
      if (navigator.onLine) reg.update().catch(function () { /* sin señal */ });
    }).catch(function () { /* el navegador no lo permite: la app funciona igual con señal */ });
  }

  // =====================================================================
  // Arranque
  // =====================================================================

  function iniciar() {
    $$('[data-config]').forEach(function (el) {
      el.textContent = (window.CONFIG && window.CONFIG[el.getAttribute('data-config')]) || '';
    });

    $('#form-ingreso').addEventListener('submit', enviarIngreso);
    $('#ing-cedula').addEventListener('input', function (e) { e.target.value = soloDigitos(e.target.value).slice(0, 10); });
    $('#form-condiciones').addEventListener('submit', enviarCondiciones);
    $('#acepto').addEventListener('change', function (e) { $('#btn-aceptar').disabled = !e.target.checked; });

    $('#form-registro').addEventListener('submit', enviarRegistro);
    $('#reg-cedula').addEventListener('input', alEscribirCedula);
    $('#reg-telefono').addEventListener('input', function (e) {
      e.target.value = soloDigitos(e.target.value).slice(0, 10);
      errorCampo('telefono', '');
    });
    $('#reg-nombre').addEventListener('input', function () { errorCampo('nombre_completo', ''); });
    $('#reg-zona').addEventListener('change', alCambiarZona);
    $('#ep-zona').addEventListener('change', alCambiarZonaEdicion);
    $('#ep-telefono').addEventListener('input', function (e) { e.target.value = soloDigitos(e.target.value).slice(0, 12); });
    $('#form-persona').addEventListener('submit', guardarEdicionPersona);
    $('#ep-cancelar').addEventListener('click', function () { $('#dlg-persona').close(); });
    $('#form-meta').addEventListener('submit', guardarMeta);
    $('#meta-cancelar').addEventListener('click', function () { $('#dlg-meta').close(); });
    $('#meta-valor').addEventListener('input', function (e) { e.target.value = soloDigitos(e.target.value); });
    ['#per-lista', '#per-tabla'].forEach(function (sel) {
      $(sel).addEventListener('click', function (e) {
        var wa = e.target.closest('[data-whatsapp]');
        if (wa) { registrarContactoPersona(wa.getAttribute('data-whatsapp')); return; }
        var ed = e.target.closest('[data-editar-persona]');
        if (ed) abrirEdicionPersona(ed.getAttribute('data-editar-persona'), ed.getAttribute('data-foco'));
      });
    });
    $('#per-cuadros').addEventListener('click', function (e) {
      var b = e.target.closest('[data-votacion]');
      if (b) elegirVotacion(b.getAttribute('data-votacion'));
    });
    $('#per-ver-todos').addEventListener('click', function () { estado.votacion = ''; cargarPersonas(1); });
    $('#per-volver').addEventListener('click', function () { estado.liderVotantes = null; irA('lideres'); });
    $('#per-lider').addEventListener('change', function () { cargarPersonas(1); });
    $('#per-coordinador').addEventListener('change', function () { cargarPersonas(1); });
    // Al entrar a Votantes desde el menú se ven todos (no solo los del último líder elegido).
    $('#navegacion').addEventListener('click', function (e) {
      if (e.target.closest('[data-nav="personas"]')) { estado.liderVotantes = null; estado.votacion = ''; }
    });
    $('#inicio-tablero').addEventListener('click', function (e) {
      if (e.target.closest('[data-cambiar-meta]')) abrirMeta();
      if (e.target.closest('[data-ir-votantes]')) { estado.liderVotantes = null; estado.votacion = ''; }
    });
    // Puesto de votación: buscador con la lista de la Registraduría de Turbo.
    $('#ep-puesto').addEventListener('input', function () {
      $('#ep-id-puesto').value = '';
      errorEdicion('id_puesto', '');
      mostrarResultadosPuesto();
    });
    $('#ep-puesto').addEventListener('focus', function () { if (!$('#ep-id-puesto').value) mostrarResultadosPuesto(); });
    $('#ep-puesto').addEventListener('keydown', function (e) {
      var opciones = $$('#ep-puestos [data-puesto]');
      if (e.key === 'Enter' && !$('#ep-puestos').hidden && opciones.length) {
        e.preventDefault();
        elegirPuesto(opciones[0].getAttribute('data-puesto'));
      } else if (e.key === 'ArrowDown' && opciones.length) {
        e.preventDefault();
        opciones[0].focus();
      } else if (e.key === 'Escape' && !$('#ep-puestos').hidden) {
        e.preventDefault();
        e.stopPropagation();
        cerrarResultadosPuesto();
      }
    });
    $('#ep-puestos').addEventListener('mousedown', function (e) { e.preventDefault(); }); // No pierde el foco antes del clic.
    $('#ep-puestos').addEventListener('click', function (e) {
      var li = e.target.closest('[data-puesto]');
      if (li) elegirPuesto(li.getAttribute('data-puesto'));
    });
    $('#ep-puestos').addEventListener('keydown', function (e) {
      var li = e.target.closest('[data-puesto]');
      if (!li) return;
      if (e.key === 'Enter') { e.preventDefault(); elegirPuesto(li.getAttribute('data-puesto')); }
      else if (e.key === 'ArrowDown' && li.nextElementSibling) { e.preventDefault(); li.nextElementSibling.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); (li.previousElementSibling || $('#ep-puesto')).focus(); }
    });
    $('#ep-puesto').addEventListener('blur', function () {
      setTimeout(function () { if (!$('#ep-puestos').contains(document.activeElement)) cerrarResultadosPuesto(); }, 150);
    });
    $('#ep-mesa').addEventListener('input', function (e) { e.target.value = soloDigitos(e.target.value).slice(0, 3); errorEdicion('mesa', ''); });
    // Consultar en la Registraduría: copia la cédula (la página no la recibe en el enlace) y abre la consulta.
    $('#ep-consultar').href = URL_CONSULTA_PUESTO;
    $('#ep-consultar').addEventListener('click', function () {
      var cedula = soloDigitos($('#ep-cedula').value);
      if (!cedula) return;
      copiarAlPortapapeles(cedula).then(function (ok) {
        toast(ok ? 'Cédula ' + cedula + ' copiada. Péguela en la Registraduría.' : 'Escriba la cédula ' + cedula + ' en la Registraduría.');
      });
    });
    $('#reg-autoriza').addEventListener('change', function () { errorCampo('autoriza_datos', ''); });

    $('#per-buscar').addEventListener('input', debounce(function () { cargarPersonas(1); }, 400));
    $('#per-zona').addEventListener('change', function () { cargarPersonas(1); });
    $('#per-filtro').addEventListener('change', function () { cargarPersonas(1); });
    $('#per-anterior').addEventListener('click', function () { cargarPersonas(estado.personas.pagina - 1); });
    $('#per-siguiente').addEventListener('click', function () { cargarPersonas(estado.personas.pagina + 1); });

    $('#form-clave').addEventListener('submit', enviarClave);
    $('#btn-actualizar').addEventListener('click', function () { cargarInicio(true); });

    document.addEventListener('click', function (e) {
      var t = e.target.closest('[data-cerrar-sesion], [data-abrir-privacidad], [data-ver-clave], [data-ver-todos], [data-tabla], [data-cola], [data-instalar]');
      if (!t) return;
      if (t.hasAttribute('data-cola')) {
        var accionCola = t.getAttribute('data-cola');
        if (accionCola === 'enviar') sincronizar(true);
        else if (accionCola === 'descartar') descartarPendiente(t.getAttribute('data-id'));
        else if (accionCola === 'corregir') corregirPendiente(t.getAttribute('data-id'));
      } else if (t.hasAttribute('data-instalar')) {
        if (t.getAttribute('data-instalar') === 'si') instalar();
        else {
          try { localStorage.setItem(CLAVE_INSTALAR_OCULTO, '1'); } catch (err) { /* sin acceso */ }
          pintarInstalar();
        }
      } else if (t.hasAttribute('data-tabla')) {
        ordenarTabla(t.getAttribute('data-tabla'), t.getAttribute('data-campo'));
      } else if (t.hasAttribute('data-ver-todos')) {
        var bloque = t.parentElement;
        var ocultos = bloque.querySelectorAll('[data-extra]');
        var mostrar = ocultos.length && ocultos[0].hidden;
        Array.prototype.forEach.call(ocultos, function (li) { li.hidden = !mostrar; });
        t.textContent = mostrar ? 'Ver menos' : 'Ver todos (' + bloque.querySelectorAll('li').length + ')';
      } else if (t.hasAttribute('data-cerrar-sesion')) cerrarSesion();
      else if (t.hasAttribute('data-abrir-privacidad')) { e.preventDefault(); $('#dlg-privacidad').showModal(); }
      else {
        var input = document.getElementById(t.getAttribute('data-ver-clave'));
        var ver = input.type === 'password';
        input.type = ver ? 'text' : 'password';
        t.textContent = ver ? 'Ocultar' : 'Ver';
        t.setAttribute('aria-label', ver ? 'Ocultar clave' : 'Mostrar clave');
      }
    });

    window.addEventListener('hashchange', function () { mostrarPantalla(rutaActual()); });
    window.addEventListener('scroll', alDesplazar, { passive: true });
    // Si se llega al menú con el teclado estando escondido, se muestra.
    $('#navegacion').addEventListener('focusin', mostrarMenuInferior);
    // Al pasar de celular a computador (o girar una tableta), se vuelve a dibujar el tablero.
    var alCambiarAncho = function () {
      if (estado.ultimoTablero && !$('#p-inicio').hidden) pintarTablero(estado.ultimoTablero);
    };
    if (CONSULTA_ANCHO.addEventListener) CONSULTA_ANCHO.addEventListener('change', alCambiarAncho);
    else if (CONSULTA_ANCHO.addListener) CONSULTA_ANCHO.addListener(alCambiarAncho);
    alIniciar.forEach(function (fn) { fn(); });
    window.addEventListener('online', function () { actualizarConexion(); pintarPendientes(); sincronizar(); ponerAlDiaTablero(); });
    window.addEventListener('offline', function () { actualizarConexion(); pintarPendientes(); });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') { sincronizar(); ponerAlDiaTablero(); }
    });
    // Por si el teléfono dice que hay señal pero el envío falló: se reintenta cada minuto mientras haya pendientes.
    setInterval(function () {
      if (estado.pendientes.some(function (p) { return p.estado === 'pendiente'; })) sincronizar();
    }, REINTENTO_COLA_MS);
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      eventoInstalar = e;
      pintarInstalar();
    });
    window.addEventListener('appinstalled', function () {
      eventoInstalar = null;
      pintarInstalar();
      toast('App instalada. Ábrala desde la pantalla de inicio.');
    });
    $('#reg-correccion-cancelar').addEventListener('click', cancelarCorreccion);
    actualizarConexion();
    registrarServiceWorker();

    cargarSesion();
    if (estado.sesion) actualizarPendientes();
    if (!window.Api.configurada()) mostrarError('#ing-error', 'Falta configurar la URL de la API en config.js.');
    mostrarPantalla(rutaActual());
  }

  var alIniciar = [];

  /** Funciones compartidas con otras pantallas (usuarios.js). */
  window.App = {
    $: $,
    $$: $$,
    esc: esc,
    api: api,
    toast: toast,
    irA: irA,
    rol: rol,
    estado: estado,
    soloDigitos: soloDigitos,
    formatoCedula: formatoCedula,
    formatoTelefono: formatoTelefono,
    formatoNumero: formatoNumero,
    nombreCorto: nombreCorto,
    esAncho: function () { return esAncho(); },
    textoDia: textoDia,
    debounce: debounce,
    mostrarError: mostrarError,
    confirmar: confirmar,
    NOMBRES_ROL: NOMBRES_ROL,
    barraVotacion: barraVotacion,
    aplicarAnchos: aplicarAnchos,
    normalizar: normalizar,
    enlaceWhatsApp: enlaceWhatsApp,
    abrirVotantesDeLider: abrirVotantesDeLider,
    /** Registra una pantalla: fn se llama cada vez que se muestra. */
    registrarPantalla: function (nombre, fn) { pantallasExtra[nombre] = fn; },
    alIniciar: function (fn) { alIniciar.push(fn); },
    alLimpiar: function (fn) { alLimpiar.push(fn); }
  };

  document.addEventListener('DOMContentLoaded', iniciar);
})();
