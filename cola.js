/**
 * Cola de registros hechos sin señal, guardada en el teléfono (IndexedDB).
 * Solo guarda los registros pendientes o rechazados del usuario: nunca la base de datos.
 * Al cerrar sesión se borra todo (Cola.borrarTodo).
 *
 * Cada elemento: { id, usuario_id, cedula, nombre_completo, datos, creado,
 *                  estado: 'pendiente' | 'rechazado', mensaje, campo }
 */
(function () {
  'use strict';

  var NOMBRE_BD = 'turbo2027';
  var ALMACEN = 'pendientes';
  var promesaBd = null;

  function abrir() {
    if (promesaBd) return promesaBd;
    promesaBd = new Promise(function (resolver, rechazar) {
      if (!window.indexedDB) return rechazar(new Error('Sin IndexedDB'));
      var solicitud;
      try { solicitud = indexedDB.open(NOMBRE_BD, 1); } catch (e) { return rechazar(e); }
      solicitud.onupgradeneeded = function () {
        var bd = solicitud.result;
        if (!bd.objectStoreNames.contains(ALMACEN)) {
          var almacen = bd.createObjectStore(ALMACEN, { keyPath: 'id' });
          almacen.createIndex('usuario_id', 'usuario_id', { unique: false });
        }
      };
      solicitud.onsuccess = function () { resolver(solicitud.result); };
      solicitud.onerror = function () { rechazar(solicitud.error); };
      solicitud.onblocked = function () { rechazar(new Error('IndexedDB bloqueada')); };
    });
    promesaBd.catch(function () { promesaBd = null; });
    return promesaBd;
  }

  /** Ejecuta fn(almacen) en una transacción y resuelve con el resultado de la solicitud que devuelva. */
  function transaccion(modo, fn) {
    return abrir().then(function (bd) {
      return new Promise(function (resolver, rechazar) {
        var tx = bd.transaction(ALMACEN, modo);
        var resultado;
        var solicitud = fn(tx.objectStore(ALMACEN));
        if (solicitud) solicitud.onsuccess = function () { resultado = solicitud.result; };
        tx.oncomplete = function () { resolver(resultado); };
        tx.onerror = function () { rechazar(tx.error); };
        tx.onabort = function () { rechazar(tx.error || new Error('Transacción cancelada')); };
      });
    });
  }

  function idLocal() {
    var bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    return 'P' + Date.now().toString(36) + Array.prototype.map.call(bytes, function (b) {
      return ('0' + b.toString(16)).slice(-2);
    }).join('');
  }

  function disponible() {
    return abrir().then(function () { return true; }, function () { return false; });
  }

  function agregar(usuarioId, datos) {
    var item = {
      id: idLocal(),
      usuario_id: usuarioId,
      cedula: datos.cedula,
      nombre_completo: datos.nombre_completo,
      datos: datos,
      creado: new Date().toISOString(),
      estado: 'pendiente',
      mensaje: '',
      campo: ''
    };
    return transaccion('readwrite', function (a) { return a.add(item); }).then(function () { return item; });
  }

  function listar(usuarioId) {
    return transaccion('readonly', function (a) {
      return a.index('usuario_id').getAll(usuarioId);
    }).then(function (items) {
      return (items || []).sort(function (x, y) { return x.creado < y.creado ? -1 : x.creado > y.creado ? 1 : 0; });
    });
  }

  function obtener(id) {
    return transaccion('readonly', function (a) { return a.get(id); });
  }

  function actualizar(id, cambios) {
    return obtener(id).then(function (item) {
      if (!item) return null;
      Object.keys(cambios).forEach(function (k) { item[k] = cambios[k]; });
      return transaccion('readwrite', function (a) { return a.put(item); }).then(function () { return item; });
    });
  }

  function quitar(id) {
    return transaccion('readwrite', function (a) { return a.delete(id); });
  }

  function borrarTodo() {
    return transaccion('readwrite', function (a) { return a.clear(); }).catch(function () { /* sin IndexedDB */ });
  }

  window.Cola = {
    disponible: disponible,
    agregar: agregar,
    listar: listar,
    obtener: obtener,
    actualizar: actualizar,
    quitar: quitar,
    borrarTodo: borrarTodo
  };
})();
