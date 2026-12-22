/**
 * app.js
 * Navegación, sesión y pantallas principales: ingreso, clave obligatoria, condiciones,
 * inicio (tablero), registro de personas, lista de personas y cambio de clave.
 * También la cola de registros sin señal (con cola.js), el indicador de conexión y la instalación de la app.
 * Expone window.App con funciones compartidas por otras pantallas (usuarios.js).
 */
(function () {
  'use strict';

  var CLAVE_SESION = 'campana_sesion';
  var CLAVE_ZONAS = 'campana_zonas';
  var CLAVE_INSTALAR_OCULTO = 'campana_instalar_oculto';
  var REINTENTO_COLA_MS = 60000;
  var INTERVALO_TABLERO_MS = 60000; // Inicio se actualiza solo cada minuto (administrador y coordinadores).
  var NOMBRES_ROL = { ADMIN: 'Administrador', COORDINADOR: 'Coordinador', LIDER: 'Líder' };
  var PANTALLAS_CON_NAV = ['inicio', 'registrar', 'mapa', 'personas', 'clave', 'usuarios', 'usuario-nuevo'];
  var PANTALLAS_GESTION = ['usuarios', 'usuario-nuevo'];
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

  function formatoCedula(c) {
    return String(c || '').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  function formatoTelefono(t) {
    t = String(t || '');
    return t.length === 10 ? t.slice(0, 3) + ' ' + t.slice(3, 6) + ' ' + t.slice(6) : t;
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
    $('#per-zona').innerHTML = '<option value="">Todas las zonas</option>';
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
    $('#grupo-barrio').hidden = true;
    $('#grupo-vereda').hidden = true;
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
    $$('[data-nav]').forEach(function (a) {
      var activo = a.getAttribute('data-nav') === navActivo;
      a.classList.toggle('activo', activo);
      if (activo) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    window.scrollTo(0, 0);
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
    if (col.tipo === 'nombre') return '<strong>' + esc(v) + '</strong>';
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
    { campo: 'personas', titulo: 'Personas', tipo: 'num' },
    { campo: 'meta', titulo: 'Meta', tipo: 'num' },
    { campo: 'porcentaje', titulo: 'Avance', tipo: 'avance' },
    { campo: 'hoy', titulo: 'Hoy', tipo: 'num' },
    { campo: 'semana', titulo: 'Semana', tipo: 'num' },
    { campo: 'inactivos', titulo: 'Inactivos', tipo: 'num' }
  ];

  function columnasLideres(conCoordinador) {
    var cols = [
      { campo: 'posicion', titulo: '#', tipo: 'pos' },
      { campo: 'nombre', titulo: 'Líder', tipo: 'nombre' }
    ];
    if (conCoordinador) cols.push({ campo: 'coordinador', titulo: 'Coordinador', tipo: 'texto' });
    return cols.concat([
      { campo: 'personas', titulo: 'Personas', tipo: 'num' },
      { campo: 'porcentaje', titulo: 'Avance', tipo: 'avance' },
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

  function tarjetaAvance(titulo, valor, meta, porcentaje, detalle) {
    var tieneMeta = meta > 0;
    return '<div class="tarjeta avance">' +
      '<div class="avance-cabecera"><span class="avance-titulo">' + esc(titulo) + '</span>' +
      (tieneMeta ? '<span class="avance-porcentaje">' + esc(formatoPorcentaje(porcentaje)) + '</span>' : '') + '</div>' +
      '<p class="avance-cifra"><strong>' + esc(formatoNumero(valor)) + '</strong>' +
      (tieneMeta ? ' de ' + esc(formatoNumero(meta)) : ' <span class="suave">sin meta definida</span>') + '</p>' +
      (tieneMeta ? barra(porcentaje, titulo + ': ' + formatoPorcentaje(porcentaje)) : '') +
      (detalle ? '<p class="avance-detalle">' + esc(detalle) + '</p>' : '') +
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
      var detalle = [];
      if (f.porcentaje !== null && f.porcentaje !== undefined) detalle.push(formatoPorcentaje(f.porcentaje));
      detalle.push('Hoy ' + formatoNumero(f.hoy));
      if (f.lideres_activos !== undefined) detalle.push(f.lideres_activos === 1 ? '1 líder' : f.lideres_activos + ' líderes');
      if (conCoordinador && f.coordinador) detalle.push(f.coordinador);
      var destacado = f.posicion <= 3 && f.personas > 0 ? ' rk-destacado' : '';
      return '<li class="rk-item' + destacado + '"><span class="rk-pos">' + f.posicion + '</span><div class="rk-cuerpo">' +
        '<div class="rk-fila"><span class="rk-nombre">' + esc(f.nombre) + '</span>' +
        '<span class="rk-valor">' + esc(formatoNumero(f.personas)) + (f.meta ? ' / ' + esc(formatoNumero(f.meta)) : '') + '</span></div>' +
        (f.meta ? barra(f.porcentaje, f.nombre + ': ' + formatoPorcentaje(f.porcentaje), true) : '') +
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
      return '<li><strong>' + esc(x.nombre) + '</strong>: ' + esc(texto) +
        (conCoordinador && x.coordinador ? ' · ' + esc(x.coordinador) : '') + '</li>';
    });
    var lista = listaExpandible(items, LIMITE_AVISOS, 'Ver todos');
    return '<div class="aviso aviso-inactivos"><p class="aviso-titulo">' + esc(titulo) + '</p>' +
      '<ul class="lista-avisos">' + lista.html + '</ul>' + lista.boton + '</div>';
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
      kpis += tarjetaAvance('Mis personas', t.propio.personas, t.propio.meta, t.propio.porcentaje, detalleDiaSemana(t.propio));
    } else if (t.rol === 'COORDINADOR') {
      resumen = t.equipo;
      tituloSerie = 'Registros de mi equipo por día';
      kpis += tarjetaAvance('Personas de mi equipo', t.equipo.personas, t.equipo.meta, t.equipo.porcentaje,
        ancho ? '' : detalleDiaSemana(t.equipo) + ' · ' + (t.equipo.lideres_activos === 1 ? '1 líder activo' : t.equipo.lideres_activos + ' líderes activos'));
      if (ancho) kpis += tarjetaCifra(formatoNumero(t.equipo.lideres_activos), 'líderes activos', '');
      avisos = bloqueInactivos(t.inactivos, false);
      rankings = ancho
        ? tablaOrdenable('lideres', 'Mis líderes', columnasLideres(false), t.ranking_lideres)
        : bloqueRanking('Ranking de mis líderes', t.ranking_lideres, false);
    } else {
      resumen = t.general;
      tituloSerie = 'Registros por día';
      kpis += tarjetaAvance('Personas registradas', t.general.personas, t.general.meta, t.general.porcentaje, ancho ? '' : detalleDiaSemana(t.general));
      kpis += tarjetaAvance('Líderes activos', t.lideres.activos, t.lideres.meta, t.lideres.porcentaje, '');
      avisos = bloqueInactivos(t.inactivos, true);
      rankings = ancho
        ? tablaOrdenable('coordinadores', 'Coordinadores', COLUMNAS_COORDINADORES, t.ranking_coordinadores) +
          tablaOrdenable('lideres', 'Líderes', columnasLideres(true), t.ranking_lideres)
        : bloqueRanking('Ranking de coordinadores', t.ranking_coordinadores, false) +
          bloqueRanking('Ranking de líderes', t.ranking_lideres, true);
    }
    if (ancho && resumen) kpis += tarjetaCifra(formatoNumero(resumen.hoy), 'registros hoy', formatoNumero(resumen.semana) + ' esta semana');

    var serie = tarjetaSerie(t.serie_dias, tituloSerie);
    if (ancho) {
      var lateral = avisos || '<div class="aviso aviso-ok"><p class="aviso-titulo">Sin alertas</p><p>Todos los líderes han registrado en los últimos 7 días.</p></div>';
      $('#inicio-tablero').innerHTML = '<div class="kpis kpis-' + (t.rol === 'LIDER' ? 2 : 4) + '">' + kpis + '</div>' +
        '<div class="fila-doble">' + serie + '<div class="columna-alertas"><h2 class="titulo-seccion">Alertas</h2>' + lateral + '</div></div>';
      $('#inicio-avisos').innerHTML = '';
    } else {
      $('#inicio-tablero').innerHTML = kpis + serie;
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
        ? 'Sin señal. Las cifras se actualizan cuando vuelva la señal. Puede seguir registrando personas: quedan guardadas en el teléfono.'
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

  function opcionesZonas(zonas, textoVacio) {
    var barrios = zonas.filter(function (z) { return z.tipo !== 'vereda'; });
    var veredas = zonas.filter(function (z) { return z.tipo === 'vereda'; });
    var grupo = function (etiqueta, lista) {
      if (!lista.length) return '';
      return '<optgroup label="' + esc(etiqueta) + '">' + lista.map(function (z) {
        return '<option value="' + esc(z.id_zona) + '">' + esc(z.nombre) + '</option>';
      }).join('') + '</optgroup>';
    };
    return '<option value="">' + esc(textoVacio) + '</option>' + grupo('Barrios', barrios) + grupo('Veredas', veredas);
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
    var id = $('#reg-zona').value;
    var zona = (estado.zonas || []).filter(function (z) { return z.id_zona === id; })[0];
    $('#grupo-barrio').hidden = !zona || zona.tipo === 'vereda';
    $('#grupo-vereda').hidden = !zona || zona.tipo !== 'vereda';
    errorCampo('id_zona', '');
  }

  async function prepararRegistro() {
    var select = $('#reg-zona');
    if (!select.dataset.cargado) {
      var zonas = await obtenerZonas();
      if (zonas) {
        select.innerHTML = opcionesZonas(zonas, 'Seleccione barrio o vereda');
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
      tipo_via: f.tipo_via.value,
      numero_via: f.numero_via.value.trim(),
      placa: f.placa.value.trim(),
      complemento: f.complemento.value.trim(),
      referencia_rural: f.referencia_rural.value.trim(),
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
    if (!d.autoriza_datos) errores.autoriza_datos = 'La persona debe autorizar el tratamiento de sus datos.';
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
      boton.textContent = 'Registrar persona';
      return;
    }
    estado.enviando = false;
    boton.disabled = false;
    boton.textContent = 'Registrar persona';

    // Si hubo reintento y el primer envío sí llegó, el servidor responde que ya está en su lista.
    var exito = r.ok || (r.error && r.error.codigo === 'CEDULA_PROPIA' && r.intentos > 1);
    if (exito) {
      await terminarCorreccion();
      toast('Persona registrada');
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
    return {
      buscar: $('#per-buscar').value.trim(),
      id_zona: $('#per-zona').value,
      filtro: $('#per-filtro').value
    };
  }

  function itemPersona(p) {
    var verif = p.verificacion && p.verificacion !== 'sin verificar'
      ? '<span class="chip chip-borde">' + esc(p.verificacion.charAt(0).toUpperCase() + p.verificacion.slice(1)) + '</span>'
      : '';
    var lineas = [
      'C.C. ' + esc(formatoCedula(p.cedula)) + ' · ' + esc(formatoTelefono(p.telefono)),
      esc(p.zona) + (p.direccion ? ' · ' + esc(p.direccion) : '')
    ];
    if (p.lider !== undefined) lineas.push('Líder: ' + esc(p.lider || 'Sin asignar'));
    return '<li class="tarjeta persona">' +
      '<div class="persona-cabecera"><strong>' + esc(p.nombre_completo) + '</strong>' +
      '<span class="chips"><span class="chip">Enviado</span>' + verif + '</span></div>' +
      lineas.map(function (l) { return '<p class="persona-linea">' + l + '</p>'; }).join('') +
      '</li>';
  }

  var consultaPersonas = 0;
  async function cargarPersonas(pagina) {
    var lista = $('#per-lista');
    var id = ++consultaPersonas;
    $('#per-conteo').textContent = 'Cargando…';
    var datos = filtrosPersonas();
    datos.pagina = pagina || 1;
    var r = await api('listarPersonas', datos);
    if (id !== consultaPersonas) return; // Llegó una consulta más reciente.
    if (!r.ok) {
      $('#per-conteo').textContent = '';
      var mensaje = r.error.codigo === 'SIN_CONEXION'
        ? 'Sin señal. La lista completa se ve cuando haya señal. Sus registros sin enviar aparecen arriba.'
        : r.error.mensaje;
      lista.innerHTML = '<li class="aviso">' + esc(mensaje) + '</li>';
      $('#per-paginacion').hidden = true;
      return;
    }
    var d = r.datos;
    estado.personas = { pagina: d.pagina, paginas: d.paginas };
    $('#per-conteo').textContent = d.total === 1 ? '1 persona' : formatoNumero(d.total) + ' personas';
    lista.innerHTML = d.items.length
      ? d.items.map(itemPersona).join('')
      : '<li class="aviso">No hay personas que coincidan con la búsqueda.</li>';
    $('#per-paginacion').hidden = d.paginas <= 1;
    $('#per-pagina').textContent = 'Página ' + d.pagina + ' de ' + d.paginas;
    $('#per-anterior').disabled = d.pagina <= 1;
    $('#per-siguiente').disabled = d.pagina >= d.paginas;
  }

  async function prepararPersonas() {
    actualizarPendientes();
    var select = $('#per-zona');
    if (!select.dataset.cargado) {
      var zonas = await obtenerZonas();
      if (zonas) {
        var actual = select.value;
        select.innerHTML = opcionesZonas(zonas, 'Todas las zonas');
        select.value = actual;
        select.dataset.cargado = '1';
      }
    }
    cargarPersonas(1);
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
        ? 'Revise los rechazados en Personas: puede corregirlos o descartarlos.'
        : (navigator.onLine ? 'Se están enviando.' : 'Se enviarán solos cuando vuelva la señal.');
      bloque.innerHTML = '<p class="aviso-titulo">' + esc(partes.join(' · ')) + '</p><p>' + esc(detalle) + '</p>' +
        '<div class="acciones-usuario">' +
        (pendientes.length ? '<button type="button" class="boton boton-primario boton-chico" data-cola="enviar">Enviar ahora</button>' : '') +
        '<a href="#personas" class="boton boton-secundario boton-chico">Ver en Personas</a></div>';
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
    if (rechazados) mensajes.push(textoCantidad(rechazados, 'rechazado: revíselo en Personas', 'rechazados: revíselos en Personas'));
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
    ['cedula', 'nombre_completo', 'telefono', 'id_zona', 'tipo_via', 'numero_via', 'placa', 'complemento', 'referencia_rural'].forEach(function (k) {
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
    textoDia: textoDia,
    debounce: debounce,
    mostrarError: mostrarError,
    confirmar: confirmar,
    NOMBRES_ROL: NOMBRES_ROL,
    /** Registra una pantalla: fn se llama cada vez que se muestra. */
    registrarPantalla: function (nombre, fn) { pantallasExtra[nombre] = fn; },
    alIniciar: function (fn) { alIniciar.push(fn); },
    alLimpiar: function (fn) { alLimpiar.push(fn); }
  };

  document.addEventListener('DOMContentLoaded', iniciar);
})();
