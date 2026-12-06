/* Bridge the original Flash save/reload protocol to the browser. */
class GameSyncController {
    constructor(player, options) {
        this.player = player;
        this.clientId = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
            ? crypto.randomUUID()
            : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
        this.options = options;
        this.ready = false;
        this.flashReady = false;
        this.initialSaveConfirmed = false;
        this.pending = 0;
        this.syncing = false;
        this.testCash = options.testCash;
        this.originalFetch = window.fetch.bind(window);
        this.statusNode = document.getElementById('save-status');
        this.detailNode = document.getElementById('save-detail');
        this.button = document.getElementById('sync-game');
        this.recoverButton = document.getElementById('recover-save');
        this.recoverButton.addEventListener('click', () => {
            if (window.confirm('Se volverá a cargar la última partida guardada. Las acciones que el servidor no pudo guardar se perderán. ¿Continuar?')) location.reload();
        });
        this.timer = null;
        this.waiter = null;
        window.fetch = (input, init) => this.observeFetch(input, init);
        window.flashInitialized = () => {
            this.flashReady = true;
            this.updateReadiness();
        };
        window.leveledUp = () => {};
        window.SocialPoint = {FlashApi: () => null};
        window.getCrossData = window.updateCrossData = () => null;
        window.gotoBuy = window.gotoBuyWithOfferBuilding = () => {
            if (this.testCash) this.sync(true);
            else this.setStatus('warning', 'Compras reales no disponibles', 'El administrador puede habilitar compras de prueba.');
        };
        for (const name of ['askForAchievementPermission', 'askInstallApplication', 'bookmarDialog', 'gotoAdVideo', 'gotoGifts',
            'gotoInitialGifts', 'gotoInitialInvite', 'gotoNeighbors', 'likeDialog', 'openGame', 'openSpecialGiftFromFlash',
            'sendFbMessage', 'share_newtown', 'showFeed', 'showFeedItemFound', 'showFeedSEHire', 'showPopupInvite',
            'showPopupInviteTournament', 'showPopupSEHelpCollect', 'showPopupSEHelpNest', 'showPopupSEHelpPotion', 'showPopupSEHelpSocialItem']) {
            window[name] = () => this.setStatus('warning', 'Función social no disponible', 'Puedes continuar jugando con tu partida guardada.');
        }
        document.getElementById('sync-form').addEventListener('submit', event => {
            event.preventDefault();
            this.sync(this.testCash);
        });
        window.addEventListener('offline', () => this.setStatus('error', 'Sin conexión', 'No cierres la partida hasta recuperar la conexión y guardar.'));
        window.addEventListener('pageshow', event => {
            if (event.persisted) location.reload();
        });
        this.button.disabled = true;
        const mobilePolling = window.matchMedia('(max-width: 700px), (pointer: coarse)').matches;
        this.pollTimer = window.setInterval(() => { if (!document.hidden && !this.pending && !this.syncing) this.refreshState(); }, mobilePolling ? 120000 : 90000);
    }
    setPlayer(player) {
        this.player = player;
        this.flashReady = false;
        this.updateReadiness();
    }
    updateReadiness() {
        this.ready = this.flashReady && this.initialSaveConfirmed;
        this.button.disabled = !this.ready || this.syncing;
        if (this.flashReady && !this.initialSaveConfirmed) {
            this.setStatus('saving', 'Preparando el primer guardado…', 'La sincronización estará disponible cuando el servidor confirme las acciones iniciales.');
        }
    }
    setStatus(kind, title, detail = '') {
        if (kind === 'error' && this.failed) this.recoverButton.hidden = false;
        this.statusNode.dataset.state = kind;
        this.statusNode.textContent = title;
        this.detailNode.textContent = detail;
    }
    applyState(state) {
        if (!state) return;
        const changedMode = this.testCash !== state.test_cash;
        this.testCash = state.test_cash;
        const banner = document.getElementById('test-mode-banner');
        banner.hidden = !this.testCash;
        document.getElementById('server-cash').textContent = Number(state.cash).toLocaleString('es');
        document.getElementById('save-version').textContent = state.version;
        if (changedMode && this.ready && !this.syncing) this.scheduleSync();
        this.lastState = state;
    }
    async observeFetch(input, init) {
        const url = new URL(input instanceof Request ? input.url : String(input), location.href);
        const isGame = url.origin === location.origin && url.pathname.startsWith(this.options.gamePrefix);
        const command = isGame && url.pathname.endsWith('/command.php');
        if (command) {
            const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
            headers.set('X-Game-Generation', String(this.options.generation ?? 0));
            headers.set('X-Game-Client', this.clientId);
            init = {...init, headers};
        }
        if (command) {
            this.pending++;
            this.setStatus('saving', 'Guardando acciones…', 'Espera la confirmación antes de cerrar la partida.');
        }
        try {
            const response = await this.originalFetch(input, init);
            if (isGame && !response.ok) {
                this.failed = true;
                this.recoverButton.hidden = false;
                this.setStatus('error', command ? 'No se pudo guardar' : 'No se pudo cargar la partida', response.status === 401 ? 'La sesión terminó. Vuelve a iniciar sesión.' : 'Sincroniza la partida antes de seguir comprando.');
                this.failed = true;
                return response;
            }
            // Ruffle already decodes the full player save. Only inspect a copy
            // during the explicit reload flow whose promise needs that result.
            if (command || (isGame && this.waiter && url.pathname.endsWith('/get_player_info.php'))) {
                try {
                    const data = await response.clone().json();
                    if (command && data.result === 'success') {
                        this.initialSaveConfirmed = true;
                        this.updateReadiness();
                        this.failed = false;
                        this.recoverButton.hidden = true;
                        this.applyState(data.state);
                        const time = new Date().toLocaleTimeString('es', {hour: '2-digit', minute: '2-digit', second: '2-digit'});
                        if (data.warnings?.length) {
                            this.setStatus('warning', 'Guardado con avisos', 'Algunas acciones del juego original aún no están implementadas. Consulta el diagnóstico del administrador.');
                        } else {
                            this.setStatus('saved', `Guardado a las ${time}`, 'Tus acciones fueron confirmadas por el servidor.');
                        }
                        if (data.sync_cash && !this.applyCash(data.state?.cash)) this.scheduleSync();
                    } else if (command && data.result !== 'success') {
                        this.failed = true;
                        this.setStatus('error', 'El juego rechazó el guardado', 'No cierres la partida hasta sincronizar.');
                    } else if (!command && data.playerInfo?.pid === this.options.userId) {
                        if (this.waiter) {
                            this.waiter.resolve();
                            this.waiter = null;
                        }
                    }
                } catch (error) {
                    console.error('Game response could not be read', error);
                    this.failed = true;
                    this.setStatus('error', 'Respuesta de guardado no válida', 'No cierres el juego hasta sincronizar la partida.');
                }
            }
            return response;
        } catch (error) {
            if (isGame) {
                this.failed = true;
                this.setStatus('error', 'Conexión interrumpida', 'El guardado no está confirmado. Recupera la conexión y sincroniza.');
            }
            throw error;
        } finally {
            if (command) this.pending--;
        }
    }
    nativeCall(name, ...args) {
        try {
            const api = typeof this.player.ruffle === 'function' ? this.player.ruffle() : this.player;
            return api.callExternalInterface(name, ...args);
        } catch (_) { return null; }
    }
    applyCash(amount) {
        return Number.isFinite(amount) && this.nativeCall('applyServerCash', amount) === true;
    }
    async flushWithoutReloadingScene() {
        const deadline = Date.now() + 25000;
        while (Date.now() < deadline) {
            const state = this.nativeCall('readGameSettings');
            if (state?.ready && !state.pendingCommands && !state.sending && !this.pending) return;
            this.nativeCall('flushPendingCommands');
            await new Promise(resolve => window.setTimeout(resolve, 150));
        }
        throw new Error('Las acciones pendientes no se confirmaron. No cierres la partida todavía.');
    }
    scheduleSync() {
        window.clearTimeout(this.timer);
        if (!this.ready || this.syncing || this.failed) return;
        this.timer = window.setTimeout(() => {
            if (this.pending) this.scheduleSync();
            else this.sync(false);
        }, 1200);
    }
    async refreshState(strict = false) {
        try {
            const response = await this.originalFetch('/api/game-state', {credentials: 'same-origin', cache: 'no-store'});
            if (!response.ok) throw new Error('No se pudo comprobar la partida guardada.');
            this.applyState((await response.json()).state);
        } catch (error) { if (strict) throw error; }
    }
    async sync(refill = false) {
        if (this.syncing) return false;
        if (this.failed) {
            this.setStatus('error', 'Hay acciones sin confirmar', 'Puedes esperar un reintento de conexión o recuperar el último guardado.');
            return false;
        }
        if (!this.ready) {
            this.setStatus('warning', 'El juego todavía está cargando', 'Espera a que termine de cargar para sincronizar.');
            return false;
        }
        this.syncing = true;
        this.button.disabled = true;
        window.clearTimeout(this.timer);
        this.setStatus('saving', 'Sincronizando partida…', 'Guardando acciones pendientes y actualizando el saldo dentro del juego.');
        try {
            const native = this.nativeCall('readGameSettings');
            const preserveScene = native?.ready;
            if (preserveScene) await this.flushWithoutReloadingScene();
            if (refill) {
                const body = new URLSearchParams({csrf: this.options.csrf});
                const response = await this.originalFetch('/test-cash/refill', {method: 'POST', credentials: 'same-origin', body,
                    headers: {Accept: 'application/json'}});
                if (!response.ok) throw new Error('El servidor no autorizó la recarga de cash.');
                this.applyState((await response.json()).state);
            }
            if (preserveScene) {
                await this.refreshState(true);
                if (!this.lastState || !this.applyCash(this.lastState.cash)) throw new Error('No se pudo actualizar el saldo del cliente.');
                this.failed = false;
                this.setStatus('saved', 'Partida sincronizada', 'Acciones confirmadas y saldo actualizado sin recargar el mapa ni interrumpir construcciones.');
                return true;
            }
            const completed = new Promise((resolve, reject) => {
                this.waiter = {resolve, reject};
            });
            const timeout = window.setTimeout(() => this.waiter?.reject(new Error('No se recibió la partida actualizada. Si estás en una batalla, vuelve al imperio y sincroniza.')), 25000);
            try {
                const api = typeof this.player.ruffle === 'function' ? this.player.ruffle() : this.player;
                if (typeof api.callExternalInterface !== 'function') throw new Error('El reproductor no ofrece la conexión de sincronización.');
                // This callback flushes Flash's own command queue before requesting the save.
                api.callExternalInterface('forceReloadInfo');
                await completed;
            } finally {
                window.clearTimeout(timeout);
                this.waiter = null;
            }
            this.failed = false;
            await this.refreshState();
            this.setStatus('saved', 'Partida sincronizada', 'El juego recibió de nuevo el saldo y la partida del servidor.');
            return true;
        } catch (error) {
            this.setStatus('error', 'Sincronización no confirmada', error.message);
            return false;
        } finally {
            this.syncing = false;
            this.button.disabled = false;
        }
    }
}
window.GameSyncController = GameSyncController;


;(function installResilientNetworkLayer() {
  if (window.__RESILIENT_SYNC_INSTALLED__) return;
  window.__RESILIENT_SYNC_INSTALLED__ = true;
  const PROTECTED = ["/command.php", "/get_player_info.php", "/get_game_config.php"];
  const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);
  const originalFetch = window.fetch.bind(window);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function keepAlive() {
    try {
      const r = await originalFetch("/api/ping", { credentials: "same-origin", cache: "no-store" });
      if (!r.ok) return;
      const d = await r.json().catch(() => null);
      if (d && d.game_generation) window.__GAME_GENERATION__ = String(d.game_generation);
    } catch (_) {}
  }

  window.fetch = async function (input, init = {}) {
    const url = typeof input === "string" ? input : (input && input.url) || "";
    if (!PROTECTED.some((p) => url.includes(p))) return originalFetch(input, init);

    for (let attempt = 0; attempt <= 5; attempt++) {
      try {
        const headers = new Headers(init.headers || {});
        if (window.__GAME_GENERATION__ && !headers.has("X-Game-Generation")) {
          headers.set("X-Game-Generation", window.__GAME_GENERATION__);
        }
        const res = await originalFetch(input, { ...init, headers, credentials: "same-origin" });
        if (res.status === 409 && attempt < 5) {
          await keepAlive();
          await sleep(400);
          continue;
        }
        if (!RETRYABLE.has(res.status) || attempt === 5) return res;
      } catch (err) {
        if (attempt === 5) throw err;
      }
      await sleep(Math.min(8000, 400 * Math.pow(2, attempt) + Math.floor(Math.random() * 200)));
    }
  };

  setInterval(() => { if (document.visibilityState === "visible") keepAlive(); }, 25000);
})();
