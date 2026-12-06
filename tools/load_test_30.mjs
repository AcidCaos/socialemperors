const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:5050";
const TOTAL_USERS = 30;
const CONCURRENT_ATTACKERS = 10;

async function timedRequest(path, options = {}) {
  const start = performance.now();
  try {
    const res = await fetch(`${BASE_URL}${path}`, options);
    return { ok: res.ok, status: res.status, ms: performance.now() - start };
  } catch (err) {
    return { ok: false, status: 0, ms: performance.now() - start, error: err.message };
  }
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] || 0;
}

async function run() {
  const pings = await Promise.all(Array.from({ length: TOTAL_USERS }, () => timedRequest("/api/ping")));
  const attacks = await Promise.all(
    Array.from({ length: CONCURRENT_ATTACKERS }, () =>
      timedRequest("/api/attacks/launch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ defender_id: "target_demo_1" })
      })
    )
  );
  const all = [...pings, ...attacks];
  const errors = all.filter((r) => r.status >= 500 || r.status === 0);
  const latencies = all.map((r) => r.ms);
  console.table({
    total_requests: all.length,
    errores_5xx_o_red: errors.length,
    p50_ms: percentile(latencies, 50).toFixed(1),
    p95_ms: percentile(latencies, 95).toFixed(1)
  });
  if (errors.length > 0) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });