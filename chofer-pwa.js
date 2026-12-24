// El acceso por código también funciona si aún no se ha instalado el SQL de rutas.
(() => {
    const porId = id => document.getElementById(id);
    const formulario = porId('form-login');
    const acceder = porId('abrir-acceso');
    const listado = porId('rutas-publicas');
    const instalar = document.querySelectorAll('.instalar-chofer');
    const independiente = matchMedia('(display-mode: standalone)');
    let propuesta;
    let instalada = false;

    if ('serviceWorker' in navigator && window.isSecureContext && location.protocol !== 'file:') {
        navigator.serviceWorker.register('./chofer-sw.js', {scope:location.pathname})
            .catch(() => console.warn('No se pudo registrar la app de Chofer.'));
    }

    function botonesInstalacion() {
        const oculta = instalada || independiente.matches || navigator.standalone === true;
        instalar.forEach(boton => boton.hidden = oculta);
    }
    window.addEventListener('beforeinstallprompt', evento => {
        evento.preventDefault();
        propuesta = evento;
        botonesInstalacion();
    });
    window.addEventListener('appinstalled', () => {
        propuesta = null;
        instalada = true;
        porId('ayuda-instalar').close();
        botonesInstalacion();
    });
    independiente.addEventListener?.('change', botonesInstalacion);
    botonesInstalacion();
    instalar.forEach(boton => boton.addEventListener('click', async () => {
        if (propuesta) {
            const evento = propuesta;
            propuesta = null;
            try {
                await evento.prompt();
                return;
            } catch { /* Los menús del navegador siguen disponibles. */ }
        }
        const apple = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
            (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        porId('pasos-instalar').textContent =
            !window.isSecureContext || location.protocol === 'file:'
            ? 'Abre el enlace HTTPS de Chofer en tu navegador para instalar la app.'
            : apple
            ? 'Abre esta página en Safari, toca Compartir y elige Agregar a pantalla de inicio. Confirma con Agregar.'
            : 'Abre esta página en Chrome o Edge. En el menú del navegador, elige Instalar aplicación o Agregar a la pantalla principal. Si ya la instalaste, busca Chofer entre tus aplicaciones.';
        porId('ayuda-instalar').showModal();
    }));

    function desplegar(abierto) {
        formulario.hidden = !abierto;
        acceder.setAttribute('aria-expanded', String(abierto));
        acceder.textContent = abierto ? 'Cancelar' : 'Acceder con código';
        if (abierto) porId('input-codigo').focus();
        else {
            formulario.reset();
            porId('debug-error-login').style.display = 'none';
        }
    }
    acceder.hidden = false;
    desplegar(false);
    acceder.addEventListener('click', () => {
        if (!porId('btn-login-submit').disabled) desplegar(formulario.hidden);
    });

    function mensaje(texto) {
        const p = document.createElement('p');
        p.textContent = texto;
        listado.replaceChildren(p);
    }
    let activo = false;
    let temporizador;
    let solicitud;
    function detenerRutas() {
        activo = false;
        clearTimeout(temporizador);
        solicitud?.abort();
        solicitud = null;
    }
    async function consultar() {
        clearTimeout(temporizador);
        if (!activo || document.hidden || solicitud) return;
        if (!navigator.onLine) return mensaje('Sin conexión. Vuelve a conectarte para ver las rutas.');
        const control = new AbortController();
        solicitud = control;
        const limite = setTimeout(() => control.abort(), 12000);
        try {
            const {data,error} = await supabaseClient.rpc('rpc_choferes_en_ruta').abortSignal(control.signal);
            if (solicitud !== control) return;
            if (error || !Array.isArray(data)) throw new Error();
            if (!data.length) return mensaje('No hay choferes en ruta en este momento.');
            const lista = document.createElement('ul');
            for (const {nombre} of data) {
                const item = document.createElement('li');
                const estado = document.createElement('span');
                item.textContent = nombre || 'Chofer';
                estado.textContent = 'En ruta';
                item.append(estado);
                lista.append(item);
            }
            if (lista.outerHTML !== listado.innerHTML) listado.replaceChildren(lista);
        } catch {
            if (solicitud === control) mensaje('No se pudieron consultar las rutas. Puedes acceder con tu código.');
        } finally {
            clearTimeout(limite);
            if (solicitud === control) {
                solicitud = null;
                temporizador = setTimeout(consultar, 30000);
            }
        }
    }
    function mostrarRutas() {
        activo = true;
        consultar();
    }
    document.addEventListener('visibilitychange', consultar);
    window.addEventListener('online', consultar);
    window.addEventListener('offline', () => {
        if (!activo) return;
        detenerRutas();
        mostrarRutas();
    });
    window.choferPwa = {mostrarRutas, detenerRutas};
    if (!window.supabase) {
        acceder.hidden = true;
        formulario.hidden = true;
        mensaje('No se pudo conectar. Comprueba tu conexión y vuelve a intentarlo.');
        const recargar = document.createElement('button');
        recargar.textContent = 'Reintentar';
        recargar.onclick = () => location.reload();
        listado.append(recargar);
    }
})();
