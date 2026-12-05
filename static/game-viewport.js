class GameViewport {
    constructor(frame) {
        this.frame = frame;
        this.viewport = frame ? frame.querySelector('.game-viewport') : null;
        this.surface = document.getElementById('game-surface');
        this.button = document.getElementById('fullscreen');
        this.setting = document.getElementById('setting-fullscreen');
        this.fallback = false;
        this.nativeFullscreen = false;
        this.fitQueued = 0;

        this.button.addEventListener('click', () => this.setExpanded(!this.expanded));
        this.setting.addEventListener('change', () => {
            const dialog = this.setting.closest('dialog');
            if (dialog) {
                if (typeof dialog.close === 'function' && dialog.open) dialog.close();
                else dialog.removeAttribute('open');
            }
            this.setExpanded(this.setting.checked);
        });
        for (const event of ['fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange', 'MSFullscreenChange']) {
            document.addEventListener(event, () => this.onFullscreenChange());
        }
        for (const event of ['fullscreenerror', 'webkitfullscreenerror', 'mozfullscreenerror', 'MSFullscreenError']) {
            document.addEventListener(event, () => {
                if (this.nativeFullscreen) return;
                this.update();
            });
        }
        document.addEventListener('keydown', event => {
            const dialog = document.getElementById('settings-dialog');
            if (event.key === 'Escape' && this.fallback && !dialog?.open) {
                this.setExpanded(false);
            }
        });
        const scheduleFit = () => this.scheduleFit();
        window.addEventListener('resize', scheduleFit);
        window.addEventListener('orientationchange', scheduleFit);
        if (window.visualViewport) {
            window.visualViewport.addEventListener('resize', scheduleFit);
        }
        if (typeof ResizeObserver === 'function' && this.viewport) {
            this.observer = new ResizeObserver(scheduleFit);
            this.observer.observe(this.viewport);
        }
        this.update();
    }

    get fullscreenElement() {
        return document.fullscreenElement || document.webkitFullscreenElement
            || document.webkitCurrentFullScreenElement || document.mozFullScreenElement || document.msFullscreenElement || null;
    }

    get fullscreenEnabled() {
        const flag = document.fullscreenEnabled ?? document.webkitFullscreenEnabled
            ?? document.mozFullScreenEnabled ?? document.msFullscreenEnabled;
        return flag !== false;
    }

    get gameFullscreenActive() {
        const element = this.fullscreenElement;
        return element === this.frame || Boolean(element && this.frame.contains(element));
    }

    get expanded() {
        // Ruffle's in-game expand control fullscreenes the <ruffle-player>
        // itself, while our toolbar fullscreenes #game-frame.
        return this.fallback || this.gameFullscreenActive;
    }

    updateFullscreenExit() {
        const target = this.fullscreenElement;
        const shadow = target && target !== this.frame && this.frame.contains(target)
            ? target.shadowRoot : null;
        if (!shadow) {
            if (this.fullscreenExitButton) this.fullscreenExitButton.remove();
            this.fullscreenExitButton = null;
            return;
        }
        if (!shadow.getElementById('social-empires-fullscreen-fit')) {
            const style = document.createElement('style');
            style.id = 'social-empires-fullscreen-fit';
            style.textContent = `
                :host(:fullscreen) #container,
                :host(:-webkit-full-screen) #container {
                    top: 50% !important; left: 50% !important; right: auto !important; bottom: auto !important;
                    width: min(100vw, 126.6667vh) !important;
                    height: min(100vh, 78.9474vw) !important;
                    transform: translate(-50%, -50%) !important;
                }
                @supports (height: 100dvh) {
                    :host(:fullscreen) #container,
                    :host(:-webkit-full-screen) #container {
                        width: min(100vw, 126.6667dvh) !important;
                        height: min(100dvh, 78.9474vw) !important;
                    }
                }
            `;
            shadow.prepend(style);
        }
        if (this.fullscreenExitButton && this.fullscreenExitButton.getRootNode() === shadow) return;
        if (this.fullscreenExitButton) this.fullscreenExitButton.remove();
        const button = document.createElement('button');
        button.type = 'button';
        button.id = 'game-fullscreen-exit';
        button.textContent = 'Salir de pantalla completa';
        button.setAttribute('aria-label', 'Salir de pantalla completa');
        button.style.cssText = 'position:fixed;top:max(12px,env(safe-area-inset-top));right:max(12px,env(safe-area-inset-right));z-index:2147483647;min-height:44px;padding:10px 14px;border:1px solid #779457;border-radius:8px;background:#203526;color:#f0f4e9;font:600 14px system-ui,sans-serif;cursor:pointer;';
        button.addEventListener('click', () => this.setExpanded(false));
        shadow.appendChild(button);
        this.fullscreenExitButton = button;
    }

    onFullscreenChange() {
        if (this.gameFullscreenActive) {
            this.nativeFullscreen = true;
            this.fallback = false;
        } else if (this.nativeFullscreen) {
            this.nativeFullscreen = false;
            this.fallback = false;
        }
        this.update();
    }

    async setExpanded(expand) {
        this.button.disabled = true;
        try {
            if (expand) {
                const request = this.frame.requestFullscreen || this.frame.webkitRequestFullscreen
                    || this.frame.webkitRequestFullScreen || this.frame.mozRequestFullScreen || this.frame.msRequestFullscreen;
                // Expand immediately via CSS fallback; native fullscreen takes over if granted.
                this.fallback = true;
                this.update();
                if (request && this.fullscreenEnabled) {
                    let result;
                    try {
                        result = request.length >= 1 && request === this.frame.requestFullscreen
                            ? request.call(this.frame, {navigationUI: 'hide'})
                            : request.call(this.frame);
                    } catch (_) {
                        result = request.call(this.frame);
                    }
                    if (result && typeof result.then === 'function') {
                        await result;
                    }
                    if (this.gameFullscreenActive) {
                        this.nativeFullscreen = true;
                        this.fallback = false;
                    }
                }
            } else {
                this.fallback = false;
                if (this.gameFullscreenActive) {
                    this.nativeFullscreen = false;
                    const exit = document.exitFullscreen || document.webkitExitFullscreen
                        || document.webkitCancelFullScreen || document.mozCancelFullScreen || document.msExitFullscreen;
                    if (exit) {
                        const result = exit.call(document);
                        if (result && typeof result.then === 'function') await result;
                    }
                }
            }
        } catch (error) {
            // Fullscreen can be denied by the browser or an embedding page.
            // A fixed game viewport still lets the player use the space.
            if (expand && !this.gameFullscreenActive) this.fallback = true;
            else console.warn('Could not change game fullscreen', error);
        } finally {
            this.button.disabled = false;
            this.update();
        }
    }

    scheduleFit() {
        if (this.fitQueued) return;
        this.fitQueued = window.requestAnimationFrame(() => {
            this.fitQueued = 0;
            this.fit();
        });
    }

    fit() {
        if (!this.viewport || !this.surface) return;
        const compactLandscape = window.matchMedia && window.matchMedia('(orientation: landscape) and (max-height: 600px)').matches;
        if (!this.expanded && !compactLandscape) {
            this.surface.style.removeProperty('--game-fit-width');
            this.surface.style.removeProperty('--game-fit-height');
            return;
        }
        const width = this.viewport.clientWidth;
        const height = this.viewport.clientHeight;
        if (width > 0 && height > 0) {
            const fitWidth = Math.max(1, Math.floor(Math.min(width, height * 760 / 600)));
            const fitHeight = Math.max(1, Math.floor(fitWidth * 600 / 760));
            this.surface.style.setProperty('--game-fit-width', `${fitWidth}px`);
            this.surface.style.setProperty('--game-fit-height', `${fitHeight}px`);
        }
    }

    update() {
        const isExpanded = this.expanded;
        this.updateFullscreenExit();
        this.frame.classList.toggle('is-expanded', isExpanded);
        document.documentElement.classList.toggle('game-expanded', isExpanded);
        document.body.classList.toggle('game-expanded', isExpanded);
        this.button.textContent = isExpanded ? 'Salir de pantalla completa' : 'Pantalla completa';
        this.button.setAttribute('aria-pressed', String(isExpanded));
        this.setting.checked = isExpanded;
        this.fit();
        this.scheduleFit();
    }
}

window.GameViewport = GameViewport;
