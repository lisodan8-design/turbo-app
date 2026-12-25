/**
 * lideres.js
 * Pantalla Líderes (administrador y coordinadores): cada líder con sus votantes y los datos
 * de votación (completos, falta la mesa, falta el puesto), solo cantidades.
 * Al tocar un líder se abre Votantes con los votantes de ese líder.
 * Los datos vienen de la acción lideresVotacion: el servidor solo devuelve lo que el usuario puede ver.
 */
(function () {
  'use strict';

  var App = window.App;
  if (!App) return;
  var $ = App.$;
  var $$ = App.$$;
  var esc = App.esc;

  var datos = null;        // Última respuesta: { lideres, coordinadores }
  var orden = 'votantes';  // votantes, faltantes o nombre
  var consulta = 0;

  function faltantes(l) { return l.falta_mesa + l.falta_puesto; }

  function ordenar(lista) {
    var porNombre = function (a, b) { return a.nombre.localeCompare(b.nombre, 'es', { numeric: true }); };
    return lista.slice().sort(function (a, b) {
      if (orden === 'nombre') return porNombre(a, b);
      if (orden === 'faltantes') return faltantes(b) - faltantes(a) || b.total - a.total || porNombre(a, b);
      return b.total - a.total || porNombre(a, b);
    });
  }

  function filtrados() {
    var texto = App.normalizar($('#lid-buscar').value);
    var palabras = texto ? texto.split(' ') : [];
    return ordenar((datos ? datos.lideres : []).filter(function (l) {
      var n = App.normalizar(l.nombre);
      return palabras.every(function (w) { return n.indexOf(w) >= 0; });
    }));
  }

  function detalle(l) {
    var partes = [];
    if (App.rol() === 'ADMIN' && l.coordinador && l.rol !== 'COORDINADOR') partes.push('Coord. ' + App.nombreCorto(l.coordinador));
    if (l.rol === 'COORDINADOR') partes.push('Coordinador');
    if (!l.activo) partes.push('Inactivo');
    if (l.total) {
      partes.push(App.formatoNumero(l.completos) + ' completos', App.formatoNumero(l.falta_mesa) + ' falta mesa', App.formatoNumero(l.falta_puesto) + ' falta puesto');
    } else {
      partes.push('Todavía no ha registrado votantes');
    }
    return partes.join(' · ');
  }

  function tarjeta(l) {
    var total = l.total === 1 ? '1 votante' : App.formatoNumero(l.total) + ' votantes';
    return '<li><button type="button" class="tarjeta tarjeta-lider" data-lider="' + esc(l.id) + '">' +
      '<span class="lider-cabecera"><strong title="' + esc(l.nombre) + '">' + esc(App.nombreCorto(l.nombre)) + '</strong>' +
      '<span class="lider-total">' + esc(total) + ' <span aria-hidden="true">›</span></span></span>' +
      '<span class="lider-detalle">' + esc(detalle(l)) + '</span>' +
      App.barraVotacion(l, false) + '</button></li>';
  }

  /** En computador: tabla con las mismas cifras. */
  function tabla(lista) {
    var conCoord = App.rol() === 'ADMIN';
    var filas = lista.map(function (l) {
      return '<tr><td><button type="button" class="enlace enlace-lider" data-lider="' + esc(l.id) + '" title="' + esc(l.nombre) + '">' +
        esc(App.nombreCorto(l.nombre)) + '</button>' + (l.rol === 'COORDINADOR' ? ' <span class="suave">(coordinador)</span>' : '') +
        (!l.activo ? ' <span class="suave">(inactivo)</span>' : '') + '</td>' +
        (conCoord ? '<td>' + esc(l.coordinador ? App.nombreCorto(l.coordinador) : '') + '</td>' : '') +
        '<td class="num"><strong>' + esc(App.formatoNumero(l.total)) + '</strong></td>' +
        '<td class="num">' + esc(App.formatoNumero(l.completos)) + '</td>' +
        '<td class="num">' + esc(App.formatoNumero(l.falta_mesa)) + '</td>' +
        '<td class="num">' + esc(App.formatoNumero(l.falta_puesto)) + '</td>' +
        '<td class="col-barra">' + App.barraVotacion(l, false) + '</td></tr>';
    }).join('');
    return '<div class="tarjeta tabla-desplazable"><table class="tabla tabla-lideres"><thead><tr><th>Líder</th>' +
      (conCoord ? '<th>Coordinador</th>' : '') +
      '<th class="num">Votantes</th><th class="num">Completos</th><th class="num">Falta mesa</th><th class="num">Falta puesto</th>' +
      '<th>Datos de votación</th></tr></thead><tbody>' + filas + '</tbody></table></div>';
  }

  function pintar() {
    var lista = filtrados();
    var cont = $('#lid-lista');
    var suma = lista.reduce(function (a, l) {
      return { total: a.total + l.total, completos: a.completos + l.completos, falta_mesa: a.falta_mesa + l.falta_mesa, falta_puesto: a.falta_puesto + l.falta_puesto };
    }, { total: 0, completos: 0, falta_mesa: 0, falta_puesto: 0 });
    $('#lid-resumen').innerHTML = lista.length
      ? '<p class="conteo">' + esc((lista.length === 1 ? '1 líder' : App.formatoNumero(lista.length) + ' líderes') + ' · ' +
        App.formatoNumero(suma.total) + ' votantes · ' + App.formatoNumero(faltantes(suma)) + ' sin puesto o mesa') + '</p>'
      : '';
    if (!lista.length) {
      cont.innerHTML = '<div class="aviso">' + esc(datos && datos.lideres.length ? 'No hay líderes con ese nombre.' : 'Todavía no hay líderes.') + '</div>';
      return;
    }
    cont.innerHTML = App.esAncho() ? tabla(lista) : '<ul class="lista-lideres">' + lista.map(tarjeta).join('') + '</ul>';
    App.aplicarAnchos(cont);
  }

  async function cargar() {
    var id = ++consulta;
    var cont = $('#lid-lista');
    if (!datos) cont.innerHTML = '<div class="tarjeta cargando alto-avance"></div>';
    var pedido = {};
    if (App.rol() === 'ADMIN') pedido.coordinador_id = $('#lid-coordinador').value;
    var r = await App.api('lideresVotacion', pedido);
    if (id !== consulta) return;
    if (!r.ok) {
      if (r.error.codigo === 'SIN_SESION') return;
      var mensaje = r.error.codigo === 'SIN_CONEXION' ? 'Sin señal. La lista de líderes se ve cuando haya señal.' : r.error.mensaje;
      if (datos) App.toast(mensaje); else cont.innerHTML = '<div class="aviso">' + esc(mensaje) + '</div>';
      return;
    }
    datos = r.datos;
    if (App.rol() === 'ADMIN') {
      var select = $('#lid-coordinador');
      var actual = select.value;
      select.innerHTML = '<option value="">Coordinadores</option>' + r.datos.coordinadores.map(function (c) {
        return '<option value="' + esc(c.id) + '">' + esc(App.nombreCorto(c.nombre)) + '</option>';
      }).join('');
      select.value = actual;
    }
    pintar();
  }

  function alMostrar() {
    var esCoord = App.rol() === 'COORDINADOR';
    $('#lid-titulo').textContent = esCoord ? 'Mis líderes' : 'Líderes';
    $('#lid-fila-coordinador').hidden = App.rol() !== 'ADMIN';
    cargar();
  }

  function abrir(id) {
    var l = (datos ? datos.lideres : []).filter(function (x) { return x.id === id; })[0];
    if (l) App.abrirVotantesDeLider(l);
  }

  App.registrarPantalla('lideres', alMostrar);
  App.alLimpiar(function () {
    datos = null;
    orden = 'votantes';
    $('#lid-buscar').value = '';
    $('#lid-coordinador').innerHTML = '<option value="">Coordinadores</option>';
    $('#lid-lista').innerHTML = '';
    $('#lid-resumen').innerHTML = '';
    $$('#lid-orden [data-orden]').forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-orden') === 'votantes' ? 'true' : 'false'); });
  });

  App.alIniciar(function () {
    $('#lid-buscar').addEventListener('input', App.debounce(pintar, 200));
    $('#lid-coordinador').addEventListener('change', cargar);
    $('#lid-orden').addEventListener('click', function (e) {
      var b = e.target.closest('[data-orden]');
      if (!b) return;
      orden = b.getAttribute('data-orden');
      $$('#lid-orden [data-orden]').forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
      pintar();
    });
    $('#lid-lista').addEventListener('click', function (e) {
      var b = e.target.closest('[data-lider]');
      if (b) abrir(b.getAttribute('data-lider'));
    });
  });
})();
