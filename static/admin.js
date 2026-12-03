for (const node of document.querySelectorAll('time')) {
    let date;
    if (node.dataset.epoch) date = new Date(Number(node.dataset.epoch) * 1000);
    else if (node.dataset.local) {
        let value = node.dataset.local.replace(' ', 'T');
        if (!/(Z|[+-]\d\d:\d\d)$/.test(value)) value += 'Z';
        date = new Date(value);
    }
    if (date && !Number.isNaN(date.valueOf())) node.textContent = date.toLocaleString('es', {dateStyle: 'short', timeStyle: 'short'});
}
for (const form of document.querySelectorAll('form[data-confirm]')) {
    form.addEventListener('submit', event => {
        if (!window.confirm(form.dataset.confirm)) event.preventDefault();
    });
}
document.getElementById('copy-diagnostics').addEventListener('click', async () => {
    const data = document.getElementById('diagnostics-data').textContent;
    const result = document.getElementById('copy-result');
    try {
        await navigator.clipboard.writeText(JSON.stringify(JSON.parse(data), null, 2));
        result.textContent = 'Diagnóstico copiado. No contiene contraseñas ni claves de conexión.';
    } catch (_) {
        const field = document.getElementById('diagnostic-fallback');
        field.hidden = false; field.value = data; field.focus(); field.select();
        result.textContent = 'Selecciona y copia el diagnóstico de este campo.';
    }
});
