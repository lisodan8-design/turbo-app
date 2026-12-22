/**
 * mapa.js
 * Pantalla Mapa: barrios de Turbo sobre OpenStreetMap (en escala de grises), pintados según
 * cuántas personas hay registradas en cada uno. Solo conteos por barrio: nunca se dibujan
 * personas ni ubicaciones.
 * Polígonos: datos/zonas.geojson (mismo id_zona de la hoja Zonas). Conteos: acción "mapa" de la API.
 */
(function () {
  'use strict';

  var A = window.App;
  var $ = A.$;
  var esc = A.esc;

  var CENTRO_TURBO = [8.095, -76.728];
  var TONOS = ['#e4e4e4', '#b3b3b3', '#7a7a7a', '#3d3d3d']; // De pocas a muchas personas.
  var LIMITE_LISTA = 5;

  var m = {
    mapa: null,
    capa: null,
    geojson: null,
    conteos: null,     // id_zona → { personas, lideres, nombre }
    capas: {},         // id_zona → polígono de Leaflet
    pasos: [],         // Límites superiores de cada tono.
    listaAbierta: false
  };

  function formatoPersonas(n) {
    return n === 1 ? '1 persona' : A.formatoNumero(n) + ' personas';
  }

  // ---------- Datos ----------

  async function cargarGeojson() {
    if (m.geojson) return m.geojson;
    try {
      var r = await fetch('datos/zonas.geojson');
      if (!r.ok) throw new Error(r.status);
      m.geojson = await r.json();
    } catch (e) {
      m.geojson = null;
    }
    return m.geojson;
  }

  /** Cuatro tonos en partes iguales hasta el barrio con más personas. */
  function calcularPasos(maximo) {
    var paso = Math.max(1, Math.ceil(maximo / TONOS.length));
    return TONOS.map(function (t, i) { return paso * (i + 1); });
  }

  function tono(n) {
    if (!n) return null;
    for (var i = 0; i < m.pasos.length; i++) if (n <= m.pasos[i]) return TONOS[i];
    return TONOS[TONOS.length - 1];
  }

  function estilo(feature) {
    var c = m.conteos ? m.conteos[feature.properties.id_zona] : null;
    var n = c ? c.personas : 0;
    var relleno = tono(n);
    // El relleno gris dice cuántas personas hay; el color del borde solo distingue un barrio de otro.
    return {
      color: feature.properties.color || '#111111',
      weight: 2.5,
      opacity: 1,
      dashArray: null,
      fillColor: relleno || '#ffffff',
      fillOpacity: relleno ? 0.78 : 0.55
    };
  }

  function contenidoPopup(idZona, nombre) {
    var c = m.conteos ? m.conteos[idZona] : null;
    var html = '<strong class="popup-titulo">' + esc(nombre) + '</strong>';
    if (!m.conteos) return html + '<span class="popup-linea">Sin cifras: no hay señal.</span>';
    html += '<span class="popup-linea">' + esc(formatoPersonas(c ? c.personas : 0)) + '</span>';
    if (A.rol() !== 'LIDER' && c && c.lideres) {
      html += '<span class="popup-linea">' + (c.lideres === 1 ? '1 líder trabaja aquí' : c.lideres + ' líderes trabajan aquí') + '</span>';
    }
    return html;
  }

  // ---------- Mapa ----------

  function crearMapa() {
    if (m.mapa || !window.L) return;
    m.mapa = L.map('mapa', { zoomControl: true, attributionControl: true, minZoom: 11, maxZoom: 18 })
      .setView(CENTRO_TURBO, 14);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      className: 'mapa-teselas',
      // OpenStreetMap pide saber desde qué sitio se usa; solo se envía el dominio, nunca la ruta.
      referrerPolicy: 'strict-origin-when-cross-origin',
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>'
    }).addTo(m.mapa);
    m.mapa.attributionControl.setPrefix(false);
  }

  function dibujarPoligonos() {
    if (!m.mapa || !m.geojson) return;
    if (m.capa) {
      m.capa.setStyle(estilo);
      m.capa.eachLayer(function (capa) {
        var p = capa.feature.properties;
        capa.setPopupContent(contenidoPopup(p.id_zona, p.nombre));
      });
      return;
    }
    m.capas = {};
    m.capa = L.geoJSON(m.geojson, {
      style: estilo,
      onEachFeature: function (feature, capa) {
        var p = feature.properties;
        m.capas[p.id_zona] = capa;
        capa.bindPopup(contenidoPopup(p.id_zona, p.nombre), { closeButton: true, autoPanPadding: [20, 20] });
        capa.bindTooltip(p.nombre, { sticky: true, direction: 'top', className: 'mapa-etiqueta' });
      }
    }).addTo(m.mapa);
    m.mapa.fitBounds(m.capa.getBounds(), { padding: [8, 8] });
  }

  // ---------- Leyenda y lista ----------

  function pintarLeyenda() {
    var cont = $('#mapa-leyenda');
    if (!m.conteos) { cont.innerHTML = ''; return; }
    var partes = ['<span class="leyenda-titulo">Personas:</span>',
      '<span class="leyenda-item"><i class="leyenda-cero"></i>0</span>'];
    var desde = 1;
    m.pasos.forEach(function (hasta, i) {
      var texto = desde === hasta ? A.formatoNumero(desde) : A.formatoNumero(desde) + ' a ' + A.formatoNumero(hasta);
      partes.push('<span class="leyenda-item"><i data-tono="' + i + '"></i>' + esc(texto) + '</span>');
      desde = hasta + 1;
    });
    partes.push('<span class="leyenda-nota">El color del borde solo distingue un barrio de otro.</span>');
    cont.innerHTML = partes.join('');
    Array.prototype.forEach.call(cont.querySelectorAll('[data-tono]'), function (i) {
      i.style.background = TONOS[Number(i.getAttribute('data-tono'))];
    });
  }

  function pintarLista(zonas, total) {
    var cont = $('#mapa-lista');
    if (!zonas) { cont.innerHTML = ''; return; }
    var conPersonas = zonas.filter(function (z) { return z.personas > 0; });
    if (!conPersonas.length) {
      cont.innerHTML = '<div class="tarjeta"><h2>Barrios con más personas</h2><p class="suave">Todavía no hay personas registradas.</p></div>';
      return;
    }
    var items = conPersonas.map(function (z, i) {
      var conPoligono = !!m.capas[z.id_zona];
      var detalle = [];
      if (A.rol() !== 'LIDER') detalle.push(z.lideres === 1 ? '1 líder' : z.lideres + ' líderes');
      if (!conPoligono) detalle.push('sin polígono en el mapa');
      return '<li class="rk-item' + (i < 3 ? ' rk-destacado' : '') + '"' + (i >= LIMITE_LISTA && !m.listaAbierta ? ' hidden' : '') + '>' +
        '<span class="rk-pos">' + (i + 1) + '</span><div class="rk-cuerpo"><div class="rk-fila">' +
        (conPoligono
          ? '<button type="button" class="rk-nombre enlace-barrio" data-ver-barrio="' + esc(z.id_zona) + '">' + esc(z.nombre) + '</button>'
          : '<span class="rk-nombre">' + esc(z.nombre) + '</span>') +
        '<span class="rk-valor">' + esc(A.formatoNumero(z.personas)) + '</span></div>' +
        (detalle.length ? '<span class="rk-detalle">' + esc(detalle.join(' · ')) + '</span>' : '') + '</div></li>';
    });
    var boton = conPersonas.length > LIMITE_LISTA
      ? '<button type="button" class="boton-texto ver-todos" data-mapa-ver-todos>' +
        (m.listaAbierta ? 'Ver menos' : 'Ver los ' + conPersonas.length + ' barrios') + '</button>'
      : '';
    cont.innerHTML = '<div class="tarjeta ranking-bloque"><h2>Barrios con más personas</h2>' +
      '<p class="suave mapa-total">' + esc(formatoPersonas(total)) + ' en total</p>' +
      '<ol class="ranking">' + items.join('') + '</ol>' + boton + '</div>';
  }

  function verBarrio(idZona) {
    var capa = m.capas[idZona];
    if (!capa || !m.mapa) return;
    m.mapa.fitBounds(capa.getBounds(), { maxZoom: 16, padding: [30, 30] });
    capa.openPopup();
    // Sube hasta el mapa sin que quede tapado por la barra superior.
    var arriba = $('#mapa').getBoundingClientRect().top + window.pageYOffset - 70;
    window.scrollTo({ top: Math.max(0, arriba), behavior: 'smooth' });
  }

  // ---------- Pantalla ----------

  var ultimaLista = null;

  async function prepararMapa() {
    var aviso = $('#mapa-aviso');
    aviso.innerHTML = '';
    if (!window.L) {
      aviso.innerHTML = '<div class="aviso">No se pudo cargar el mapa. Cierre y abra la app.</div>';
      return;
    }
    crearMapa();
    // El contenedor estaba oculto: Leaflet necesita volver a medirlo.
    setTimeout(function () { if (m.mapa) m.mapa.invalidateSize(); }, 0);
    var geo = await cargarGeojson();
    if (!geo) aviso.innerHTML = '<div class="aviso">No se pudieron cargar los barrios del mapa.</div>';

    var r = await A.api('mapa', {});
    if ($('#p-mapa').hidden) return;
    if (r.ok) {
      m.conteos = {};
      var maximo = 0;
      r.datos.zonas.forEach(function (z) {
        m.conteos[z.id_zona] = z;
        if (z.personas > maximo) maximo = z.personas;
      });
      m.pasos = calcularPasos(maximo);
      ultimaLista = r.datos;
    } else if (r.error.codigo === 'SIN_CONEXION') {
      aviso.innerHTML = '<div class="aviso">Sin señal: el mapa muestra los barrios, pero las cifras se ven cuando vuelva la señal.</div>';
    } else if (r.error.codigo !== 'SIN_SESION') {
      aviso.innerHTML = '<div class="aviso">' + esc(r.error.mensaje) + '</div>';
    }
    dibujarPoligonos();
    m.mapa.invalidateSize();
    pintarLeyenda();
    pintarLista(ultimaLista && m.conteos ? ultimaLista.zonas : null, ultimaLista ? ultimaLista.total : 0);
  }

  A.registrarPantalla('mapa', prepararMapa);

  A.alIniciar(function () {
    $('#mapa-lista').addEventListener('click', function (e) {
      var b = e.target.closest('[data-ver-barrio]');
      if (b) return verBarrio(b.getAttribute('data-ver-barrio'));
      if (e.target.closest('[data-mapa-ver-todos]')) {
        m.listaAbierta = !m.listaAbierta;
        pintarLista(ultimaLista.zonas, ultimaLista.total);
      }
    });
  });

  // Al cerrar sesión se borran las cifras (el siguiente usuario puede tener otro rol).
  A.alLimpiar(function () {
    m.conteos = null;
    m.pasos = [];
    ultimaLista = null;
    m.listaAbierta = false;
    if (m.mapa) m.mapa.closePopup();
    if (m.capa) m.capa.setStyle(estilo);
    $('#mapa-leyenda').innerHTML = '';
    $('#mapa-lista').innerHTML = '';
    $('#mapa-aviso').innerHTML = '';
  });
})();
