/* Download a PNG of the currently visible Ruffle game canvas locally. */
(function () {
    function findCanvas(root) {
        if (!root) return null;
        if (typeof HTMLCanvasElement !== 'undefined' && root instanceof HTMLCanvasElement) return root;
        const direct = root.querySelector && root.querySelector('canvas');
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

    function captureEmpire() {
        const button = document.getElementById('capture-empire');
        const canvas = findCanvas(document.getElementById('game-frame')) ||
            findCanvas(window.socialEmpiresPlayer);
        if (!canvas || !canvas.width || !canvas.height) {
            button.textContent = 'Carga el juego primero';
            window.setTimeout(() => { button.textContent = 'Capturar imperio'; }, 2200);
            return;
        }
        try {
            const output = document.createElement('canvas');
            output.width = canvas.width;
            output.height = canvas.height;
            const context = output.getContext('2d', {willReadFrequently: false});
            if (!context) throw new Error('El navegador no permite crear el lienzo de captura');
            context.drawImage(canvas, 0, 0);
            output.toBlob(blob => {
                if (!blob) {
                    button.textContent = 'El navegador bloqueó la captura';
                    window.setTimeout(() => { button.textContent = 'Capturar imperio'; }, 2600);
                    return;
                }
                const url = URL.createObjectURL(blob);
                const link = document.createElement('a');
                link.href = url;
                link.download = `social-empires-${new Date().toISOString().slice(0, 10)}.png`;
                document.body.appendChild(link);
                link.click();
                link.remove();
                window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            }, 'image/png', 1);
        } catch (error) {
            console.error('Empire capture failed', error);
            button.textContent = 'Captura no disponible';
            window.setTimeout(() => { button.textContent = 'Capturar imperio'; }, 2200);
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        const button = document.getElementById('capture-empire');
        if (button) button.addEventListener('click', captureEmpire);
    });
})();
