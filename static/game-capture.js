/* Download a PNG of the visible game, without keeping a copy of each frame. */
(function () {
    function copyRenderedFrame(canvas) {
        const sample = document.createElement('canvas');
        sample.width = sample.height = 16;
        const sampleContext = sample.getContext('2d', {willReadFrequently: true});

        return new Promise((resolve, reject) => {
            let frameRequest;
            const timeout = window.setTimeout(() => {
                window.cancelAnimationFrame(frameRequest);
                reject(new Error('No se encontró un fotograma del juego.'));
            }, 1500);

            function copyFrame() {
                try {
                    // Ruffle's WebGL buffer may be cleared after compositing.
                    // Read it in the animation callback, after the player draws.
                    sampleContext.clearRect(0, 0, sample.width, sample.height);
                    sampleContext.drawImage(canvas, 0, 0, sample.width, sample.height);
                    const pixels = new Uint32Array(sampleContext.getImageData(0, 0, sample.width, sample.height).data.buffer);
                    if (!pixels.some(pixel => pixel !== pixels[0])) {
                        frameRequest = window.requestAnimationFrame(copyFrame);
                        return;
                    }

                    const image = document.createElement('canvas');
                    image.width = canvas.width;
                    image.height = canvas.height;
                    image.getContext('2d').drawImage(canvas, 0, 0);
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

    async function captureEmpire(event) {
        const button = event.currentTarget;
        const canvas = window.socialEmpiresPlayer?.shadowRoot?.querySelector('canvas');
        const mapReady = window.gameSettings?.nativeState?.mapReady;
        let message = 'Capturar imperio';
        button.disabled = true;
        button.textContent = 'Preparando captura…';

        try {
            if (!canvas?.width || !canvas.height || mapReady === false) {
                message = 'Espera a que cargue el imperio';
                return;
            }

            const image = await copyRenderedFrame(canvas);
            const png = await new Promise(resolve => image.toBlob(resolve, 'image/png'));
            if (!png?.size) throw new Error('No se pudo generar el PNG.');

            const url = URL.createObjectURL(png);
            const link = document.createElement('a');
            link.href = url;
            link.download = `social-empires-${new Date().toISOString().slice(0, 10)}.png`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 30000);
        } catch (error) {
            console.error('Empire capture failed', error);
            message = 'No se pudo capturar. Reintenta.';
        } finally {
            button.disabled = false;
            button.textContent = message;
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        for (const button of document.querySelectorAll('[data-capture-empire]')) {
            button.addEventListener('click', captureEmpire);
        }
    });
})();
