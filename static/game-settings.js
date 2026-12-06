class GameSettingsController {
    constructor(player, config) {
        this.player = player;
        this.csrf = config.csrf;
        this.preferences = {...config.preferences};
        this.dialog = document.getElementById('settings-dialog');
        this.message = document.getElementById('settings-status');
        this.applied = false;
        this.appliedAfterReady = false;
        this.saveQueue = Promise.resolve();
        document.getElementById('settings-open').addEventListener('click', () => this.openDialog());
        document.getElementById('settings-close').addEventListener('click', () => this.closeDialog());
        this.bindZoomControls();
        this.dialog.addEventListener('close', () => this.native('resumeTutorialInput'));
        this.dialog.addEventListener('click', event => {
            if (event.target !== this.dialog || event.detail === 0) return;
            const box = this.dialog.getBoundingClientRect();
            if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) {
                this.closeDialog();
            }
        });
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && this.dialog.hasAttribute('open') && typeof this.dialog.showModal !== 'function') {
                this.closeDialog();
            }
        });
        for (const input of this.dialog.querySelectorAll('[data-preference]')) {
            const key = input.dataset.preference;
            input.addEventListener('change', () => {
                const value = input.type === 'checkbox' ? input.checked : input.type === 'range' ? Number(input.value) : input.value;
                this.saveQueue = this.saveQueue.then(() => this.save(key, value));
            });
        }
        document.getElementById('battle-order').addEventListener('mousedown', event => event.preventDefault());
        document.getElementById('battle-order').addEventListener('click', () => {
            this.player.tabIndex = 0;
            this.player.focus({preventScroll: true});
            if (!document.hidden) {
                if (typeof this.player.play === 'function') this.player.play();
            }
            const result = this.native('orderBattleArmy');
            document.getElementById('battle-help-status').textContent = result?.ordered > 0
                ? `Orden de ataque enviada a ${result.ordered} unidades. Puedes seguir controlándolas desde el mapa.`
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
            this.closeDialog();
            if (await window.gameSync.sync(false)) location.reload();
        });
        this.render();
        this.applyVisuals();
        const mobilePolling = window.matchMedia('(max-width: 700px), (pointer: coarse)').matches;
        this.timer = window.setInterval(() => {
            if (!document.hidden) this.checkNative();
        }, mobilePolling ? 3500 : 2200);
    }
    setPlayer(player) {
        this.player = player;
        this.applied = false;
        this.appliedAfterReady = false;
        this.initialFlushAt = 0;
    }
    openDialog() {
        if (typeof this.dialog.showModal === 'function') {
            if (!this.dialog.open) this.dialog.showModal();
        } else {
            this.dialog.setAttribute('open', '');
        }
    }
    closeDialog() {
        if (typeof this.dialog.close === 'function') {
            if (this.dialog.open) this.dialog.close();
        } else if (this.dialog.hasAttribute('open')) {
            this.dialog.removeAttribute('open');
            this.native('resumeTutorialInput');
        }
    }
    bindZoomControls() {
        for (const button of document.querySelectorAll('[data-game-zoom]')) {
            button.addEventListener('mousedown', event => event.preventDefault());
            button.addEventListener('click', () => this.native('zoomMap', Number(button.dataset.gameZoom)));
        }
        const surface = document.getElementById('game-surface');
        let wheelTravel = 0;
        let lastWheel = 0;
        surface.addEventListener('wheel', event => {
            // Handle the wheel once. Ruffle rounds small trackpad deltas to zero.
            event.stopPropagation();
            if (event.metaKey || event.altKey) return;
            if (!event.ctrlKey && Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
            event.preventDefault();
            const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 120 : 1);
            if (!delta) return;
            if (event.timeStamp - lastWheel > 160 || Math.sign(wheelTravel) !== Math.sign(delta)) wheelTravel = 0;
            lastWheel = event.timeStamp;
            wheelTravel += delta;
            const threshold = event.ctrlKey ? 12 : 36;
            if (Math.abs(wheelTravel) >= threshold) {
                this.native('zoomMap', wheelTravel < 0 ? 1 : -1);
                wheelTravel = 0;
            }
        }, {capture: true, passive: false});

        const touchPointers = new Set();
        const clearTouches = () => touchPointers.clear();
        window.addEventListener('blur', clearTouches);
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) clearTouches();
        });
        surface.addEventListener('pointerdown', event => {
            if (event.pointerType !== 'touch') return;
            if (event.isPrimary && touchPointers.size > 0) touchPointers.clear();
            touchPointers.add(event.pointerId);
            if (!event.isPrimary) event.stopPropagation();
        }, true);
        surface.addEventListener('pointermove', event => {
            if (event.pointerType === 'touch' && (!event.isPrimary || touchPointers.size > 1)) event.stopPropagation();
        }, true);
        const releaseTouch = event => {
            if (event.pointerType !== 'touch') return;
            touchPointers.delete(event.pointerId);
            // The primary release still reaches Ruffle to finish any active drag.
            if (!event.isPrimary) event.stopPropagation();
        };
        surface.addEventListener('pointerup', releaseTouch, true);
        surface.addEventListener('pointercancel', releaseTouch, true);

        const distance = touches => Math.hypot(touches[0].clientX - touches[1].clientX,
            touches[0].clientY - touches[1].clientY);
        let previous = 0;
        let gestureScale = 1;
        surface.addEventListener('touchstart', event => {
            if (event.touches.length <= 1 && touchPointers.size > 1) touchPointers.clear();
            previous = event.touches.length === 2 ? distance(event.touches) : 0;
        }, {passive: true});
        surface.addEventListener('touchmove', event => {
            if (!previous || event.touches.length !== 2) return;
            event.preventDefault();
            const current = distance(event.touches);
            if (Math.abs(current - previous) >= 24) {
                this.native('zoomMap', current > previous ? 1 : -1);
                previous = current;
            }
        }, {passive: false});
        const reset = event => {
            if (!event.touches || event.touches.length === 0) touchPointers.clear();
            if (!event.touches || event.touches.length < 2) previous = 0;
        };
        surface.addEventListener('touchend', reset, {passive: true});
        surface.addEventListener('touchcancel', reset, {passive: true});

        // Prevent Safari trackpad/iOS native page pinch while mapping gesture scale to map zoom.
        surface.addEventListener('gesturestart', event => {
            event.preventDefault();
            gestureScale = 1;
        }, {passive: false});
        surface.addEventListener('gesturechange', event => {
            event.preventDefault();
            if (typeof event.scale !== 'number' || !event.scale) return;
            if (event.scale / gestureScale >= 1.12) {
                this.native('zoomMap', 1);
                gestureScale = event.scale;
            } else if (event.scale / gestureScale <= 0.89) {
                this.native('zoomMap', -1);
                gestureScale = event.scale;
            }
        }, {passive: false});
        surface.addEventListener('gestureend', () => { gestureScale = 1; }, {passive: true});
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
        // The battle bridge only needs polling while the Flash client is in an
        // attack map. Avoid crossing ExternalInterface on every settings tick
        // during ordinary village play.
        const battle = state.mode === 3 ? this.native('readBattleState') : null;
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
