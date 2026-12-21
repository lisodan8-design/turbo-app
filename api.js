/**
 * Cliente de la API de Apps Script.
 * Todas las solicitudes son POST con Content-Type text/plain para evitar la
 * verificación previa de CORS. El cuerpo es JSON como texto.
 */
(function () {
  'use strict';

  var ESPERAS_MS = [1000, 2500, 5000];
  var TIEMPO_MAXIMO_MS = 30000;
  var CODIGOS_REINTENTO = ['OCUPADO'];

  function apiConfigurada() {
    var url = (window.CONFIG && window.CONFIG.API_URL) || '';
    return /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url) && url.indexOf('PEGUE_AQUI') < 0;
  }

  function dormir(ms) {
    return new Promise(function (r) { setTimeout(r, ms); });
  }

  /** Datos de contexto para la Actividad. extra permite marcar envíos de la cola sin señal. */
  function meta(extra) {
    var m = {
      modo: 'en_linea',
      fecha_real: new Date().toISOString(),
      dispositivo: (navigator.userAgent || '').slice(0, 200)
    };
    if (extra) Object.keys(extra).forEach(function (k) { m[k] = extra[k]; });
    return m;
  }

  async function enviar(cuerpo) {
    var control = new AbortController();
    var temporizador = setTimeout(function () { control.abort(); }, TIEMPO_MAXIMO_MS);
    try {
      var resp = await fetch(window.CONFIG.API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: cuerpo,
        redirect: 'follow',
        credentials: 'omit',
        signal: control.signal
      });
      if (!resp.ok) {
        return { ok: false, error: { codigo: resp.status === 429 || resp.status >= 500 ? 'OCUPADO' : 'HTTP', mensaje: 'Error del servidor (' + resp.status + ').' } };
      }
      return await resp.json();
    } finally {
      clearTimeout(temporizador);
    }
  }

  /**
   * Llama una acción de la API.
   * metaExtra (opcional): { modo: 'sin_senal', fecha_real } para registros de la cola.
   * Devuelve siempre { ok, datos?, error?, intentos } y nunca lanza excepciones.
   */
  async function llamar(accion, datos, token, metaExtra) {
    if (!apiConfigurada()) {
      return { ok: false, intentos: 0, error: { codigo: 'SIN_CONFIGURAR', mensaje: 'Falta configurar la URL de la API en config.js.' } };
    }
    var cuerpo = JSON.stringify({ accion: accion, token: token || '', datos: datos || {}, meta: meta(metaExtra) });
    var ultimo = null;
    for (var intento = 0; intento <= ESPERAS_MS.length; intento++) {
      try {
        var r = await enviar(cuerpo);
        r.intentos = intento + 1;
        if (r.ok || !r.error || CODIGOS_REINTENTO.indexOf(r.error.codigo) < 0) return r;
        ultimo = r;
      } catch (e) {
        ultimo = {
          ok: false,
          error: { codigo: 'SIN_CONEXION', mensaje: 'No hay conexión con el servidor. Revise su señal e intente de nuevo.' }
        };
      }
      if (!navigator.onLine) break;
      if (intento < ESPERAS_MS.length) await dormir(ESPERAS_MS[intento]);
    }
    ultimo.intentos = intento + 1;
    return ultimo;
  }

  window.Api = { llamar: llamar, configurada: apiConfigurada };
})();
