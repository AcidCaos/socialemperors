export default {
    async scheduled(_controller, env) {
        const response = await fetch(env.RENDER_LIVENESS_URL, {
            cache: 'no-store',
            redirect: 'error',
            signal: AbortSignal.timeout(90_000),
        });
        if (response.status !== 204) {
            await response.body?.cancel();
            throw new Error(`Liveness check returned HTTP ${response.status}`);
        }
    },
};
