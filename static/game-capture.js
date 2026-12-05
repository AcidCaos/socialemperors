/* Download a PNG of the visible game, without keeping a copy of each frame. */
(function () {
    function findCanvas(root) {
        if (!root) return null;
        if (typeof HTMLCanvasElement !== 'undefined' && root instanceof HTMLCanvasElement) return root;
        const direct = root.querySelector ? root.querySelector('canvas') : null;
        if (direct) return direct;
        const nodes = root.querySelectorAll ? root.querySelectorAll('*') : [];
        for (const node of nodes) {
            if (node.shadowRoot) {
                const canvas = findCanvas(node.shadowRoot);
                if (canvas) return canvas;
            }
        }
        return null;
    }

    function copyRenderedFrame(canvas) {
        const sample = document.createElement('canvas');
        sample.width = sample.height = 32;
        const sampleContext = sample.getContext('2d', {willReadFrequently: true});
        if (!sampleContext) {
            return Promise.reject(new Error('El navegador no permite leer el lienzo.'));
        }

        return new Promise((resolve, reject) => {
            let frameRequest = 0;
            const timeout = window.setTimeout(() => {
                window.cancelAnimationFrame(frameRequest);
                reject(new Error('No se encontró un fotograma del juego.'));
            }, 2000);

            function copyFrame() {
                try {
                    // Ruffle's WebGL buffer may be cleared after compositing.
                    // Read it in the animation callback, after the player draws.
                    sampleContext.clearRect(0, 0, sample.width, sample.height);
                    sampleContext.drawImage(canvas, 0, 0, sample.width, sample.height);
                    const data = sampleContext.getImageData(0, 0, sample.width, sample.height).data;
                    const pixels = new Uint32Array(data.buffer);
                    let hasAlpha = false;
                    for (let i = 3; i < data.length; i += 4) {
                        if (data[i] !== 0) {
                            hasAlpha = true;
                            break;
                        }
                    }
                    if (!hasAlpha || !pixels.some(pixel => pixel !== pixels[0])) {
                        frameRequest = window.requestAnimationFrame(copyFrame);
                        return;
                    }

                    const image = document.createElement('canvas');
                    image.width = canvas.width;
                    image.height = canvas.height;
                    const outputContext = image.getContext('2d');
                    if (!outputContext) throw new Error('El navegador no permite crear el lienzo de captura.');
                    outputContext.drawImage(canvas, 0, 0);
                    window.clearTimeout(timeout);
                    resolve(image);
                } catch (error) {
                    window.clearTimeout(timeout);
                    reject(error);
                }
            }

            frameRequest = window.requestAnimationFrame(copyFrame);
        });
    }

    function canvasToPngBlob(image) {
        if (typeof image.toBlob === 'function') {
            return new Promise(resolve => image.toBlob(resolve, 'image/png'));
        }
        const parts = image.toDataURL('image/png').split(',');
        const bytes = atob(parts[1] || '');
        const buffer = new Uint8Array(bytes.length);
        for (let i = 0; i < bytes.length; i++) buffer[i] = bytes.charCodeAt(i);
        return Promise.resolve(new Blob([buffer], {type: 'image/png'}));
    }

    async function captureEmpire(event) {
        const button = event.currentTarget;
        const canvas = window.socialEmpiresPlayer?.shadowRoot?.querySelector('canvas')
            || findCanvas(window.socialEmpiresPlayer)
            || findCanvas(document.getElementById('ruffle'));
        const mapReady = window.gameSettings?.nativeState?.mapReady;
        let message = 'Capturar imperio';
        window.clearTimeout(button._resetCaptureLabel);
        button.disabled = true;
        button.textContent = 'Preparando captura…';

        try {
            if (!canvas?.width || !canvas.height || mapReady === false) {
                message = 'Espera a que cargue el imperio';
                return;
            }
            if (window.socialEmpiresPlayer && window.socialEmpiresPlayer.isPlaying === false) {
                message = 'Reanuda el juego para capturar';
                return;
            }

            const image = await copyRenderedFrame(canvas);
            const png = await canvasToPngBlob(image);
            if (!png?.size) throw new Error('No se pudo generar el PNG.');

            const filename = `social-empires-${new Date().toISOString().slice(0, 10)}.png`;
            const url = URL.createObjectURL(png);
            const link = document.createElement('a');
            if ('download' in link) {
                link.href = url;
                link.download = filename;
                document.body.appendChild(link);
                link.click();
                link.remove();
            } else {
                window.open(url, '_blank');
            }
            window.setTimeout(() => URL.revokeObjectURL(url), 30000);
        } catch (error) {
            console.error('Empire capture failed', error);
            message = 'No se pudo capturar. Reintenta.';
        } finally {
            button.disabled = false;
            button.textContent = message;
            if (message !== 'Capturar imperio') {
                button._resetCaptureLabel = window.setTimeout(() => {
                    button.textContent = 'Capturar imperio';
                }, 2500);
            }
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        for (const button of document.querySelectorAll('[data-capture-empire]')) {
            button.addEventListener('click', captureEmpire);
        }
    });
})();
