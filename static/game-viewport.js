class GameViewport {
    constructor(frame) {
        this.frame = frame;
        this.button = document.getElementById('fullscreen');
        this.setting = document.getElementById('setting-fullscreen');
        this.fallback = false;

        this.button.addEventListener('click', () => this.setExpanded(!this.expanded));
        this.setting.addEventListener('change', () => {
            this.setting.closest('dialog').close();
            this.setExpanded(this.setting.checked);
        });
        for (const event of ['fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange', 'MSFullscreenChange']) {
            document.addEventListener(event, () => this.update());
        }
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && this.fallback && !document.getElementById('settings-dialog').open) {
                this.setExpanded(false);
            }
        });
    }

    get fullscreenElement() {
        return document.fullscreenElement || document.webkitFullscreenElement
            || document.webkitCurrentFullScreenElement || document.mozFullScreenElement || document.msFullscreenElement;
    }

    get expanded() {
        return this.fallback || this.fullscreenElement === this.frame;
    }

    async setExpanded(expand) {
        this.button.disabled = true;
        try {
            if (expand) {
                const request = this.frame.requestFullscreen || this.frame.webkitRequestFullscreen
                    || this.frame.webkitRequestFullScreen || this.frame.mozRequestFullScreen || this.frame.msRequestFullscreen;
                if (request) {
                    await request.call(this.frame);
                } else {
                    this.fallback = true;
                }
            } else if (this.fullscreenElement === this.frame) {
                const exit = document.exitFullscreen || document.webkitExitFullscreen
                    || document.webkitCancelFullScreen || document.mozCancelFullScreen || document.msExitFullscreen;
                if (exit) await exit.call(document);
            } else {
                this.fallback = false;
            }
        } catch (error) {
            // Fullscreen can be denied by the browser or an embedding page.
            // A fixed game viewport still lets the player use the space.
            if (expand && !this.fullscreenElement) this.fallback = true;
            else console.warn('Could not change game fullscreen', error);
        } finally {
            this.button.disabled = false;
            this.update();
        }
    }

    update() {
        this.frame.classList.toggle('is-expanded', this.expanded);
        document.body.classList.toggle('game-expanded', this.expanded);
        this.button.textContent = this.expanded ? 'Salir de pantalla completa' : 'Pantalla completa';
        this.button.setAttribute('aria-pressed', String(this.expanded));
        this.setting.checked = this.expanded;
    }
}

window.GameViewport = GameViewport;
