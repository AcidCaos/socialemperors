class GameSettingsController {
    constructor(player, config) {
        this.player = player;
        this.csrf = config.csrf;
        this.preferences = {...config.preferences};
        this.dialog = document.getElementById('settings-dialog');
        this.message = document.getElementById('settings-status');
        this.applied = false;
        this.saveQueue = Promise.resolve();
        document.getElementById('settings-open').addEventListener('click', () => this.dialog.showModal());
        document.getElementById('settings-close').addEventListener('click', () => this.dialog.close());
        // Ruffle does not consistently forward wheel events to legacy Flash in
        // every browser. Bridge the browser wheel to the game's public zoom
        // callback so Chrome, Firefox and Edge behave the same way.
        document.getElementById('game-frame').addEventListener('wheel', event => {
            if (event.target.closest('button, input, select, dialog')) return;
            event.preventDefault();
            const delta = event.deltaY < 0 ? 1 : -1;
            this.native('zoomMap', {delta});
        }, {passive: false});
        let pinchDistance = 0;
        const frame = document.getElementById('game-frame');
        frame.addEventListener('touchstart', event => {
            if (event.touches.length === 2) {
                pinchDistance = Math.hypot(event.touches[0].clientX - event.touches[1].clientX,
                    event.touches[0].clientY - event.touches[1].clientY);
            }
        }, {passive: true});
        frame.addEventListener('touchmove', event => {
            if (event.touches.length !== 2 || !pinchDistance) return;
            const next = Math.hypot(event.touches[0].clientX - event.touches[1].clientX,
                event.touches[0].clientY - event.touches[1].clientY);
            if (Math.abs(next - pinchDistance) > 24) {
                event.preventDefault();
                this.native('zoomMap', {delta: next > pinchDistance ? 1 : -1});
                pinchDistance = next;
            }
        }, {passive: false});
        frame.addEventListener('touchend', () => { pinchDistance = 0; }, {passive: true});
        this.dialog.addEventListener('close', () => this.native('resumeTutorialInput'));
        this.dialog.addEventListener('click', event => {
            const box = this.dialog.getBoundingClientRect();
            if (event.target === this.dialog && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)) this.dialog.close();
        });
        for (const input of this.dialog.querySelectorAll('[data-preference]')) {
            const key = input.dataset.preference;
            input.addEventListener('change', () => {
                const value = input.type === 'checkbox' ? input.checked : input.type === 'range' ? Number(input.value) : input.value;
                this.saveQueue = this.saveQueue.then(() => this.save(key, value));
            });
        }
        document.getElementById('setting-fullscreen').addEventListener('change', async event => {
            try {
                this.dialog.close();
                if (event.target.checked) await document.getElementById('game-frame').requestFullscreen();
                else if (document.fullscreenElement) await document.exitFullscreen();
            } catch (_) { this.message.textContent = 'El navegador no permitió cambiar la pantalla completa.'; }
            event.target.checked = Boolean(document.fullscreenElement);
        });
        document.addEventListener('fullscreenchange', () => {
            document.getElementById('setting-fullscreen').checked = Boolean(document.fullscreenElement);
        });
        if (!document.documentElement.requestFullscreen) document.getElementById('setting-fullscreen').disabled = true;
        document.getElementById('battle-order').addEventListener('mousedown', event => event.preventDefault());
        document.getElementById('battle-order').addEventListener('click', () => {
            this.player.tabIndex = 0;
            this.player.focus({preventScroll: true});
            const runtime = typeof this.player.ruffle === 'function' ? this.player.ruffle() : this.player;
            if (!document.hidden) {
                if (typeof runtime.resume === 'function') runtime.resume();
                else if (typeof runtime.play === 'function') runtime.play();
            }
            const result = this.native('orderBattleArmy');
            document.getElementById('battle-help-status').textContent = result?.ordered > 0
                ? `Orden de ataque enviada a ${result.ordered} unidades. Puedes seguir controlándolas con el ratón.`
                : result?.reason === 'no_enemy' ? 'No quedan enemigos disponibles.'
                : 'No se pudo dar la orden. Inicia la batalla y comprueba que hay unidades con una ruta libre.';
        });
        document.getElementById('disable-visuals').addEventListener('click', () => {
            this.saveQueue = this.saveQueue.then(() => this.save({weather: false, dayNight: false, snow: false}));
        });
        document.getElementById('save-settings').addEventListener('click', () => {
            const values = {};
            for (const input of this.dialog.querySelectorAll('[data-preference]')) {
                values[input.dataset.preference] = input.type === 'checkbox' ? input.checked : input.type === 'range' ? Number(input.value) : input.value;
            }
            this.saveQueue = this.saveQueue.then(() => this.save(values));
        });
        document.getElementById('tutorial-villager-help').addEventListener('click', () => this.helpVillager());
        document.getElementById('apply-language').addEventListener('click', async () => {
            this.dialog.close();
            if (await window.gameSync.sync(false)) location.reload();
        });
        this.render();
        this.applyVisuals();
        const mobilePolling = window.matchMedia('(max-width: 700px), (pointer: coarse)').matches;
        this.timer = window.setInterval(() => {
            if (!document.hidden) this.checkNative();
        }, mobilePolling ? 2600 : 1500);
    }
    native(name, ...args) {
        try {
            const api = typeof this.player.ruffle === 'function' ? this.player.ruffle() : this.player;
            return api.callExternalInterface(name, ...args);
        } catch (_) { return null; }
    }
    render() {
        for (const input of this.dialog.querySelectorAll('[data-preference]')) {
            const value = this.preferences[input.dataset.preference];
            if (input.type === 'checkbox') input.checked = value;
            else input.value = value;
        }
        document.getElementById('volume-value').textContent = this.preferences.volume + '%';
    }
    applyVisuals() {
        const frame = document.getElementById('game-frame');
        frame.classList.toggle('weather-enabled', this.preferences.weather);
        frame.classList.toggle('night-cycle-enabled', this.preferences.dayNight);
        frame.classList.toggle('snow-enabled', this.preferences.snow);
    }
    checkNative() {
        const state = this.native('readGameSettings');
        if (!state?.ready) return;
        this.nativeState = state;
        if (state.mapReady && window.gameSync?.flashReady && !window.gameSync.initialSaveConfirmed && Date.now() - (this.initialFlushAt || 0) > 5000) {
            this.initialFlushAt = Date.now();
            this.native('flushPendingCommands');
        }
        if (window.gameSync?.ready) this.native('setBrowserReady');
        if (!this.applied || window.gameSync?.ready && !this.appliedAfterReady) {
            this.applyNative();
            this.appliedAfterReady = Boolean(window.gameSync?.ready && this.applied);
        }
        document.getElementById('tutorial-help').hidden = !(window.gameSync?.ready && state.tutorial && (state.step === 3 || state.step === 2 && state.maxPopulation > 0 && state.population >= state.maxPopulation));
        const battle = this.native('readBattleState');
        document.getElementById('battle-help').hidden = !battle?.active;
        document.getElementById('battle-order').disabled = !battle?.canOrder;
        document.getElementById('apply-language').disabled = !window.gameSync?.ready;
    }
    applyNative() {
        const result = this.native('applyGameSettings', this.preferences);
        this.applied = Boolean(result?.ready);
        if (this.applied) this.nativeState = result;
        return this.applied;
    }
    async save(key, value) {
        const previous = {...this.preferences};
        this.message.textContent = 'Guardando ajustes…';
        try {
            const response = await fetch('/api/preferences', {method: 'POST', credentials: 'same-origin',
                headers: {'Content-Type': 'application/json', 'X-CSRF-Token': this.csrf}, body: JSON.stringify(typeof key === 'object' ? key : {[key]: value})});
            if (!response.ok) throw new Error('No se pudieron guardar los ajustes. Revisa la conexión o vuelve a iniciar sesión.');
            this.preferences = (await response.json()).preferences;
            this.render();
            this.applyVisuals();
            const applied = this.applyNative();
            this.message.textContent = applied ? 'Ajustes guardados.' : 'Ajustes guardados. Se aplicarán cuando termine de cargar el juego.';
            if (key === 'language') {
                document.getElementById('apply-language').hidden = false;
                this.message.textContent = 'Idioma guardado. Pulsa «Aplicar idioma» para guardar la partida y volver a abrirla.';
            }
        } catch (error) {
            this.preferences = previous;
            this.render();
            this.applyVisuals();
            this.message.textContent = error.message;
        }
    }
    helpVillager() {
        const ok = this.native('selectTutorialVillager');
        const status = document.getElementById('tutorial-help-status');
        status.textContent = ok ? 'Aldeano seleccionado. Continúa con el movimiento indicado en el juego.' : 'No se encontró un aldeano disponible. Espera a que termine su entrenamiento.';
        this.checkNative();
    }
}
window.GameSettingsController = GameSettingsController;
