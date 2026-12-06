(function initSocialBridge() {
  async function apiPost(url, payload) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  window.SocialBridge = {
    addFriend: (username) => apiPost("/api/friends/request", { username }),
    respondFriend: (requesterId, action) =>
      apiPost("/api/friends/respond", { requester_id: requesterId, action }),
    attackFriend: (defenderId) => apiPost("/api/attacks/launch", { defender_id: defenderId })
  };

  function mountAttackButton() {
    const host = document.getElementById("game-frame");
    if (!host || document.getElementById("se-attack-btn")) return;

    const btn = document.createElement("button");
    btn.id = "se-attack-btn";
    btn.textContent = "Atacar Amigo";
    Object.assign(btn.style, {
      position: "absolute", top: "10px", right: "10px", zIndex: "50",
      padding: "8px 12px", borderRadius: "8px", border: "none",
      background: "#b91c1c", color: "#fff", fontWeight: "700", cursor: "pointer"
    });

    btn.addEventListener("click", async () => {
      const defenderId = prompt("Ingresá el ID del imperio amigo a atacar:");
      if (!defenderId) return;
      btn.disabled = true;
      try {
        await window.SocialBridge.attackFriend(defenderId.trim());
        alert("Ataque iniciado correctamente.");
      } catch (err) {
        alert(`No se pudo atacar: ${err.message}`);
      } finally {
        btn.disabled = false;
      }
    });

    host.style.position = "relative";
    host.appendChild(btn);
  }

  document.addEventListener("DOMContentLoaded", mountAttackButton);
})();