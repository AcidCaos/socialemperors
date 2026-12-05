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

    get expanded() {
        return this.fallback || this.fullscreenElement === this.frame;
    }

    onFullscreenChange() {
        if (this.fullscreenElement === this.frame) {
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
                    if (this.fullscreenElement === this.frame) {
                        this.nativeFullscreen = true;
                        this.fallback = false;
                    }
                }
            } else {
                this.fallback = false;
                if (this.fullscreenElement === this.frame) {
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
            if (expand && this.fullscreenElement !== this.frame) this.fallback = true;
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
