/**
 * usuarios.js
 * Gestión de usuarios: lista, crear, desactivar o reactivar, restablecer clave y mover líderes.
 * El backend vuelve a validar cada permiso; aquí solo se ocultan las acciones no permitidas.
 */
(function () {
  'use strict';

  var A = window.App;
  var $ = A.$;
  var esc = A.esc;

  var datos = { lista: [], coordinadores: null, consulta: 0 };

  // =====================================================================
  // Lista
  // =====================================================================

  function filtros() {
    return {
      buscar: $('#usu-buscar').value.trim(),
      rol: A.rol() === 'ADMIN' ? $('#usu-rol').value : '',
      estado: $('#usu-estado').value
    };
  }

  function chipsUsuario(u) {
    var chips = ['<span class="chip">' + esc(A.NOMBRES_ROL[u.rol] || u.rol) + '</span>'];
    if (!u.activo) chips.push('<span class="chip chip-negro">Inactivo</span>');
    if (u.bloqueado) chips.push('<span class="chip chip-borde">Bloqueado</span>');
    if (u.activo && u.debe_cambiar_clave) chips.push('<span class="chip chip-borde">Clave temporal sin cambiar</span>');
    return chips.join('');
  }

  function itemUsuario(u) {
    var lineas = ['C.C. ' + esc(A.formatoCedula(u.cedula)) + (u.telefono ? ' · Tel. ' + esc(A.formatoTelefono(u.telefono)) : '')];
    if (u.rol === 'LIDER') {
      var partes = [];
      if (A.rol() === 'ADMIN') partes.push('Coordinador: ' + esc(u.coordinador ? A.nombreCorto(u.coordinador) : 'Sin coordinador'));
      partes.push(A.formatoNumero(u.personas) + (u.personas === 1 ? ' persona' : ' personas'));
      partes.push('Último registro: ' + esc(A.textoDia(u.ultimo_registro)));
      lineas.push(partes.join(' · '));
    }
    var acciones = '';
    if (u.gestionable) {
      var botones = [
        '<button type="button" class="boton boton-secundario boton-chico" data-accion="clave" data-id="' + esc(u.id) + '">Restablecer clave</button>',
        u.activo
          ? '<button type="button" class="boton boton-secundario boton-chico" data-accion="desactivar" data-id="' + esc(u.id) + '">Desactivar</button>'
          : '<button type="button" class="boton boton-secundario boton-chico" data-accion="reactivar" data-id="' + esc(u.id) + '">Reactivar</button>'
      ];
      if (A.rol() === 'ADMIN' && u.rol === 'LIDER' && u.activo) {
        botones.push('<button type="button" class="boton boton-secundario boton-chico" data-accion="mover" data-id="' + esc(u.id) + '">Mover</button>');
      }
      acciones = '<div class="acciones-usuario">' + botones.join('') + '</div>';
    }
    // Solo el administrador recibe la clave temporal, y solo mientras el usuario no la haya cambiado.
    var clave = u.clave_temporal
      ? '<div class="clave-caja"><span><span class="clave-etiqueta">Clave temporal</span><code>' + esc(u.clave_temporal) + '</code></span>' +
        '<button type="button" class="boton boton-secundario boton-mini" data-accion="copiar-clave" data-clave="' + esc(u.clave_temporal) + '">Copiar</button></div>'
      : '';
    return '<li class="tarjeta usuario' + (u.activo ? '' : ' usuario-inactivo') + '">' +
      '<div class="persona-cabecera"><strong>' + esc(u.nombre) + '</strong><span class="chips">' + chipsUsuario(u) + '</span></div>' +
      lineas.map(function (l) { return '<p class="persona-linea">' + l + '</p>'; }).join('') +
      clave + acciones + '</li>';
  }

  async function cargarLista() {
    var id = ++datos.consulta;
    $('#usu-conteo').textContent = 'Cargando…';
    var r = await A.api('usuarios', filtros());
    if (id !== datos.consulta) return;
    if (!r.ok) {
      $('#usu-conteo').textContent = '';
      if (r.error.codigo !== 'SIN_SESION') $('#usu-lista').innerHTML = '<li class="aviso">' + esc(r.error.mensaje) + '</li>';
      return;
    }
    datos.lista = r.datos;
    $('#usu-conteo').textContent = r.datos.length === 1 ? '1 usuario' : A.formatoNumero(r.datos.length) + ' usuarios';
    $('#usu-lista').innerHTML = r.datos.length
      ? r.datos.map(itemUsuario).join('')
      : '<li class="aviso">' + (A.rol() === 'COORDINADOR' && !filtros().buscar
        ? 'Todavía no tiene líderes. Toque "Crear usuario" para darle acceso al primero.'
        : 'No hay usuarios que coincidan con la búsqueda.') + '</li>';
  }

  function prepararLista() {
    $('#usu-campo-filtro-rol').hidden = A.rol() !== 'ADMIN';
    cargarLista();
  }

  function buscarEnLista(id) {
    return datos.lista.filter(function (u) { return u.id === id; })[0];
  }

  /** Lo que cambia otras pantallas: selector de líderes al registrar y tablero. */
  function despuesDeCambio() {
    A.estado.lideres = null;
    A.estado.ultimoTablero = null;
  }

  // =====================================================================
  // Diálogos
  // =====================================================================

  var confirmar = A.confirmar;

  function mensajeAcceso(u, clave) {
    var url = location.origin + location.pathname;
    return 'Hola ' + u.nombre.split(' ')[0] + ', ya tienes acceso a la plataforma de la campaña.\n' +
      'Ingresa en: ' + url + '\n' +
      'Cédula: ' + u.cedula + '\n' +
      'Clave temporal: ' + clave + '\n' +
      'Al entrar, la app te pedirá crear tu propia clave.';
  }

  /** Copia al portapapeles. Si el navegador no deja usar navigator.clipboard, usa el método antiguo. */
  async function copiarTexto(texto, mensaje) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(texto);
      } else {
        var area = document.createElement('textarea');
        area.value = texto;
        area.setAttribute('readonly', '');
        area.className = 'oculto-visual';
        document.body.appendChild(area);
        area.select();
        var ok = document.execCommand('copy');
        document.body.removeChild(area);
        if (!ok) throw new Error('copia');
      }
      A.toast(mensaje);
    } catch (e) {
      A.toast('No se pudo copiar. Anote la clave.');
    }
  }

  function mostrarCredenciales(titulo, u, clave) {
    $('#cred-titulo').textContent = titulo;
    $('#cred-texto').textContent = 'Entregue estos datos a ' + u.nombre + '.';
    $('#cred-cedula').textContent = A.formatoCedula(u.cedula);
    $('#cred-clave').textContent = clave;
    var mensaje = mensajeAcceso(u, clave);
    var wa = $('#cred-whatsapp');
    if (u.telefono) {
      wa.href = 'https://wa.me/57' + encodeURIComponent(u.telefono) + '?text=' + encodeURIComponent(mensaje);
      wa.hidden = false;
    } else {
      wa.hidden = true;
    }
    $('#cred-copiar').onclick = function () { copiarTexto(mensaje, 'Datos copiados'); };
    $('#cred-copiar-clave').onclick = function () { copiarTexto(clave, 'Clave copiada'); };
    $('#cred-ayuda').textContent = 'Al ingresar con esta clave, el sistema le pide crear una nueva.' +
      (A.rol() === 'ADMIN' ? ' Mientras no la cambie, usted la puede volver a ver en Usuarios.' : ' Si se pierde, use "Restablecer clave".');
    $('#cred-listo').onclick = function () { $('#dlg-credenciales').close(); };
    $('#dlg-credenciales').showModal();
  }

  async function obtenerCoordinadores(forzar) {
    if (datos.coordinadores && !forzar) return datos.coordinadores;
    var r = await A.api('usuarios', { rol: 'COORDINADOR', estado: 'activos' });
    datos.coordinadores = r.ok ? r.datos : [];
    return datos.coordinadores;
  }

  function opcionesCoordinadores(lista, seleccionado, excluir) {
    return '<option value="">Seleccione un coordinador</option>' + lista
      .filter(function (c) { return c.id !== excluir; })
      .map(function (c) {
        return '<option value="' + esc(c.id) + '"' + (c.id === seleccionado ? ' selected' : '') + '>' + esc(c.nombre) + '</option>';
      }).join('');
  }

  async function moverLider(u) {
    var lista = await obtenerCoordinadores(true);
    var dlg = $('#dlg-mover');
    $('#mover-texto').textContent = u.nombre + (u.coordinador ? ' está con ' + u.coordinador + '.' : ' no tiene coordinador.') +
      ' Sus personas se mueven con él.';
    $('#mover-coordinador').innerHTML = opcionesCoordinadores(lista, '', u.coordinador_id);
    A.mostrarError('#mover-error', '');
    $('#mover-cancelar').onclick = function () { dlg.close(); };
    $('#mover-aceptar').onclick = async function () {
      var destino = $('#mover-coordinador').value;
      if (!destino) return A.mostrarError('#mover-error', 'Seleccione el nuevo coordinador.');
      this.disabled = true;
      var r = await A.api('moverLider', { id: u.id, coordinador_id: destino });
      this.disabled = false;
      if (!r.ok) return A.mostrarError('#mover-error', r.error.mensaje);
      dlg.close();
      A.toast(u.nombre + ' ahora está con ' + r.datos.coordinador);
      despuesDeCambio();
      cargarLista();
    };
    dlg.showModal();
  }

  async function alTocarAccion(boton) {
    if (boton.getAttribute('data-accion') === 'copiar-clave') return copiarTexto(boton.getAttribute('data-clave'), 'Clave copiada');
    var u = buscarEnLista(boton.getAttribute('data-id'));
    if (!u) return;
    var accion = boton.getAttribute('data-accion');

    if (accion === 'mover') return moverLider(u);

    if (accion === 'clave') {
      var ok = await confirmar('Restablecer clave',
        'Se generará una clave temporal nueva para ' + u.nombre + '. Su clave actual deja de servir y se cierran sus sesiones abiertas.',
        'Restablecer');
      if (!ok) return;
      boton.disabled = true;
      var r = await A.api('restablecerClave', { id: u.id });
      boton.disabled = false;
      if (!r.ok) return A.toast(r.error.mensaje);
      mostrarCredenciales('Clave restablecida', r.datos.usuario, r.datos.clave_temporal);
      cargarLista();
      return;
    }

    var activar = accion === 'reactivar';
    var texto = activar
      ? u.nombre + ' podrá volver a ingresar a la plataforma.'
      : u.nombre + ' no podrá ingresar y su sesión se cierra de inmediato. Sus personas registradas se conservan.' +
        (u.rol === 'COORDINADOR' ? ' Sus líderes siguen activos; puede moverlos a otro coordinador.' : '');
    var confirmado = await confirmar(activar ? 'Reactivar usuario' : 'Desactivar usuario', texto, activar ? 'Reactivar' : 'Desactivar');
    if (!confirmado) return;
    boton.disabled = true;
    var res = await A.api('cambiarEstadoUsuario', { id: u.id, activo: activar });
    boton.disabled = false;
    if (!res.ok) return A.toast(res.error.mensaje);
    A.toast(activar ? 'Usuario reactivado' : 'Usuario desactivado');
    if (u.rol === 'COORDINADOR') datos.coordinadores = null;
    despuesDeCambio();
    cargarLista();
  }

  // =====================================================================
  // Crear usuario
  // =====================================================================

  function errorCampo(campo, mensaje) {
    var el = document.querySelector('[data-error-usuario="' + campo + '"]');
    if (el) el.textContent = mensaje || '';
    var input = $('#form-usuario [name="' + campo + '"]');
    if (input && input.type !== 'radio') input.setAttribute('aria-invalid', mensaje ? 'true' : 'false');
  }

  function limpiarErrores() {
    ['rol', 'cedula', 'nombre', 'telefono', 'coordinador_id'].forEach(function (c) { errorCampo(c, ''); });
    A.mostrarError('#usu-error', '');
  }

  function rolElegido() {
    if (A.rol() !== 'ADMIN') return 'LIDER';
    var marcado = document.querySelector('#form-usuario [name=rol]:checked');
    return marcado ? marcado.value : 'LIDER';
  }

  function alCambiarRol() {
    $('#usu-campo-coordinador').hidden = !(A.rol() === 'ADMIN' && rolElegido() === 'LIDER');
  }

  async function prepararCrear() {
    $('#form-usuario').reset();
    limpiarErrores();
    var esAdmin = A.rol() === 'ADMIN';
    $('#usu-grupo-rol').hidden = !esAdmin;
    alCambiarRol();
    if (esAdmin) {
      var lista = await obtenerCoordinadores(true);
      $('#usu-coordinador').innerHTML = opcionesCoordinadores(lista, '', '');
    }
  }

  function validar(d) {
    var e = {};
    if (!/^\d{6,10}$/.test(d.cedula)) e.cedula = 'La cédula debe tener entre 6 y 10 dígitos.';
    if (d.nombre.length < 5 || d.nombre.split(' ').length < 2) e.nombre = 'Escriba el nombre completo (nombres y apellidos).';
    if (!/^3\d{9}$/.test(d.telefono)) e.telefono = 'El celular debe tener 10 dígitos y empezar por 3.';
    if (A.rol() === 'ADMIN' && d.rol === 'LIDER' && !d.coordinador_id) e.coordinador_id = 'Seleccione el coordinador del líder.';
    return e;
  }

  async function enviarCrear(ev) {
    ev.preventDefault();
    limpiarErrores();
    var f = $('#form-usuario');
    var d = {
      rol: rolElegido(),
      cedula: A.soloDigitos(f.cedula.value),
      nombre: f.nombre.value.trim().replace(/\s+/g, ' '),
      telefono: A.soloDigitos(f.telefono.value),
      coordinador_id: f.coordinador_id.value
    };
    var errores = validar(d);
    var campos = Object.keys(errores);
    if (campos.length) {
      campos.forEach(function (c) { errorCampo(c, errores[c]); });
      var primero = $('#form-usuario [name="' + campos[0] + '"]');
      if (primero) primero.focus();
      return;
    }
    var boton = $('#btn-crear-usuario');
    boton.disabled = true;
    boton.textContent = 'Creando…';
    var r = await A.api('crearUsuario', d);
    boton.disabled = false;
    boton.textContent = 'Crear usuario';
    if (!r.ok) {
      var e = r.error || {};
      if (e.extra && e.extra.campo) errorCampo(e.extra.campo, e.mensaje);
      else if (e.codigo !== 'SIN_SESION') A.mostrarError('#usu-error', e.mensaje || 'No se pudo crear el usuario.');
      return;
    }
    if (d.rol === 'COORDINADOR') datos.coordinadores = null;
    despuesDeCambio();
    A.irA('usuarios');
    mostrarCredenciales('Usuario creado', r.datos.usuario, r.datos.clave_temporal);
  }

  // =====================================================================
  // Arranque
  // =====================================================================

  A.registrarPantalla('usuarios', prepararLista);
  A.registrarPantalla('usuario-nuevo', prepararCrear);

  A.alLimpiar(function () {
    datos = { lista: [], coordinadores: null, consulta: datos.consulta + 1 };
    $('#usu-lista').innerHTML = '';
    $('#usu-conteo').textContent = '';
    $('#usu-buscar').value = '';
    $('#usu-rol').value = '';
    $('#usu-estado').value = 'activos';
    $('#form-usuario').reset();
  });

  A.alIniciar(function () {
    $('#usu-buscar').addEventListener('input', A.debounce(cargarLista, 400));
    $('#usu-rol').addEventListener('change', cargarLista);
    $('#usu-estado').addEventListener('change', cargarLista);
    $('#usu-lista').addEventListener('click', function (e) {
      var b = e.target.closest('[data-accion]');
      if (b) alTocarAccion(b);
    });
    $('#form-usuario').addEventListener('submit', enviarCrear);
    Array.prototype.forEach.call(document.querySelectorAll('#form-usuario [name=rol]'), function (r) {
      r.addEventListener('change', function () { alCambiarRol(); errorCampo('coordinador_id', ''); });
    });
    ['cedula', 'telefono'].forEach(function (n) {
      $('#form-usuario [name=' + n + ']').addEventListener('input', function (e) {
        e.target.value = A.soloDigitos(e.target.value).slice(0, 10);
        errorCampo(n, '');
      });
    });
    $('#form-usuario [name=nombre]').addEventListener('input', function () { errorCampo('nombre', ''); });
  });
})();
