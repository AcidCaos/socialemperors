import { CONFIG } from '../../config';
import type { AudioEngine } from '../../engine/audio/AudioEngine';
import type { IsoCamera } from '../../engine/scene/IsoCamera';
import type { NetworkClient } from '../net/NetworkClient';
import { useGameStore } from '../state/useGameStore';
import {
  computePopulation,
  PROTECTED_TOWN_HALL_IDS,
  resourceLabel,
} from '../systems/economy';
import type { CatalogItem } from '../types';
import { t } from './i18n';

function esc(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function thumbImg(filename: string | null | undefined, alt: string): string {
  if (!filename) return `<div class="thumb-placeholder" aria-hidden="true">🏰</div>`;
  return `<img src="${CONFIG.thumbBase}/${encodeURIComponent(filename)}" alt="${esc(alt)}" loading="lazy" onerror="this.outerHTML='<div class=\\'thumb-placeholder\\' aria-hidden=\\'true\\'>🏰</div>'" />`;
}

export class GameUI {
  private storeSearch = '';
  private storeCategory = 0;
  private trainSearch = '';
  private authMode: 'login' | 'register' = 'login';
  private socialTab: 'neighbors' | 'leaderboard' | 'alliances' = 'neighbors';

  constructor(
    private root: HTMLElement,
    private camera: IsoCamera,
    private audio: AudioEngine,
    private network: NetworkClient,
  ) {
    useGameStore.subscribe(() => this.render());
    this.render();
  }

  private render(): void {
    const s = useGameStore.getState();
    const pop = computePopulation(s.village.items, s.catalogMap);
    const xpPct = Math.min(100, Math.round((s.village.xp / Math.max(1, s.village.level * 150)) * 100));
    const selected = s.selectedUid
      ? s.village.items.find((i) => i.uid === s.selectedUid) ?? null
      : null;
    const selectedMeta = selected ? s.catalogMap.get(selected.itemId) : undefined;

    this.root.innerHTML = `
      <header class="hud-top" role="region" aria-label="Recursos del imperio">
        <div class="hud-brand">
          <div class="level-badge" aria-label="${t(s.locale, 'level')} ${s.village.level}">${s.village.level}</div>
          <div class="empire-meta">
            <div class="empire-name">${esc(s.village.name)}</div>
            <div class="xp-bar" title="XP ${s.village.xp}/${s.village.level * 150}">
              <div class="xp-fill" style="width:${xpPct}%"></div>
            </div>
          </div>
        </div>

        <div class="hud-resources">
          <span class="res-pill gold" title="Oro">🪙 <b>${s.village.gold.toLocaleString()}</b></span>
          <span class="res-pill wood" title="Madera">🪵 <b>${s.village.wood.toLocaleString()}</b></span>
          <span class="res-pill stone" title="Piedra">🪨 <b>${s.village.stone.toLocaleString()}</b></span>
          <span class="res-pill food" title="Comida">🌾 <b>${s.village.food.toLocaleString()}</b></span>
          <span class="res-pill cash" title="Cash">💎 <b>${s.village.cash}</b></span>
          <span class="res-pill pop" title="Población">👥 <b>${pop.used}/${pop.cap}</b></span>
        </div>

        <div class="hud-utils">
          <span class="status-dot ${s.wsOnline ? 'on' : ''}" title="${s.wsOnline ? t(s.locale, 'online') : t(s.locale, 'offline')}">
            ${s.wsOnline ? `● ${s.onlineCount}` : '○'}
          </span>
          <button class="icon-btn" data-action="music" aria-label="Música" title="Música">🎵</button>
          <button class="icon-btn" data-action="night" aria-label="Día/Noche" title="Día/Noche">${s.nightMode ? '☀️' : '🌙'}</button>
          <button class="icon-btn" data-action="locale" aria-label="Idioma" title="ES/EN">${s.locale.toUpperCase()}</button>
          <button class="pill-btn ${s.user ? 'auth-on' : ''}" data-action="panel" data-panel="auth">
            ${s.user ? esc(s.user.username) : t(s.locale, 'account')}
          </button>
        </div>
      </header>

      ${
        s.visitingName
          ? `<button class="return-home-btn" data-action="return-home">← ${t(s.locale, 'returnHome')}</button>`
          : ''
      }

      ${
        s.placementItem
          ? `<div class="placement-banner" role="status">
              <span>🔨 <b>${esc(s.placementItem.name)}</b> — ${t(s.locale, 'placeHint')}</span>
              <button class="mini-btn" data-action="rotate">R</button>
              <button class="mini-btn danger" data-action="cancel-place">${t(s.locale, 'close')}</button>
            </div>`
          : ''
      }

      ${selected && selectedMeta && !s.placementItem ? this.renderInspector(selected.uid, selected.level, selected.hp, selectedMeta, s.locale) : ''}

      ${s.toast ? `<div class="toast" role="alert">${esc(s.toast)}</div>` : ''}

      <nav class="hud-dock" aria-label="Acciones principales">
        <button class="dock-btn ${s.activePanel === 'store' ? 'active' : ''}" data-action="panel" data-panel="store"><span>🏗️</span>${t(s.locale, 'store')}</button>
        <button class="dock-btn ${s.activePanel === 'train' ? 'active' : ''}" data-action="panel" data-panel="train"><span>⚔️</span>${t(s.locale, 'train')}</button>
        <button class="dock-btn ${s.activePanel === 'missions' ? 'active' : ''}" data-action="panel" data-panel="missions"><span>📜</span>${t(s.locale, 'missions')}</button>
        <button class="dock-btn ${s.activePanel === 'battle' ? 'active' : ''}" data-action="panel" data-panel="battle"><span>🛡️</span>${t(s.locale, 'battle')}</button>
        <button class="dock-btn ${s.activePanel === 'social' ? 'active' : ''}" data-action="open-social"><span>🏆</span>${t(s.locale, 'social')}</button>
        <button class="dock-btn ${s.activePanel === 'chat' ? 'active' : ''}" data-action="panel" data-panel="chat"><span>💬</span>${t(s.locale, 'chat')}</button>
        <button class="dock-btn" data-action="expand"><span>🗺️</span>${t(s.locale, 'expand')}</button>
        <button class="dock-btn" data-action="center"><span>🎯</span>${t(s.locale, 'center')}</button>
      </nav>

      ${this.renderActivePanel()}
    `;

    this.bindEvents();
  }

  private renderInspector(uid: string, level: number, hp: number, meta: CatalogItem, locale: 'es' | 'en'): string {
    const protectedTh = PROTECTED_TOWN_HALL_IDS.has(meta.id);
    const upgCost = Math.max(50, meta.cost * level);
    return `
      <aside class="inspector-card" aria-label="${esc(meta.name)}">
        <div class="insp-head">
          <div class="insp-thumb">${thumbImg(meta.thumb, meta.name)}</div>
          <div>
            <h3>${esc(meta.name)}</h3>
            <p>${t(locale, 'level')} ${level} · HP ${hp} · ${meta.attack > 0 ? `ATK ${meta.attack}` : `${meta.width}×${meta.height}`}</p>
          </div>
          <button class="icon-btn" data-action="deselect" aria-label="${t(locale, 'close')}">✕</button>
        </div>
        <div class="insp-actions">
          ${meta.type === 'b' ? `<button class="action-btn gold" data-action="collect" data-uid="${uid}">🪙 ${t(locale, 'collect')}</button>` : ''}
          <button class="action-btn" data-action="upgrade" data-uid="${uid}">⬆️ ${t(locale, 'upgrade')} (${upgCost})</button>
          ${!protectedTh ? `<button class="action-btn danger" data-action="sell" data-uid="${uid}">💰 ${t(locale, 'sell')}</button>` : ''}
        </div>
      </aside>
    `;
  }

  private renderActivePanel(): string {
    const s = useGameStore.getState();
    switch (s.activePanel) {
      case 'store':
        return this.renderStorePanel();
      case 'train':
        return this.renderTrainPanel();
      case 'missions':
        return this.renderMissionsPanel();
      case 'battle':
        return this.renderBattlePanel();
      case 'social':
        return this.renderSocialPanel();
      case 'chat':
        return this.renderChatPanel();
      case 'auth':
        return this.renderAuthPanel();
      default:
        return '';
    }
  }

  private renderStorePanel(): string {
    const s = useGameStore.getState();
    const cats = s.catalog?.categories ?? [];
    const q = this.storeSearch.trim().toLowerCase();
    const items = (s.catalog?.items ?? [])
      .filter((it) => it.type === 'b')
      .filter((it) => (this.storeCategory === 0 ? true : it.categoryId === this.storeCategory))
      .filter((it) => (q ? it.name.toLowerCase().includes(q) : it.inStore || it.minLevel <= s.village.level + 4))
      .slice(0, 60);

    return `
      <div class="modal-backdrop" data-action="close-panel">
        <section class="modal-card wide" role="dialog" aria-label="Tienda de edificios" onclick="event.stopPropagation()">
          <header class="modal-head">
            <h2>🏗️ ${t(s.locale, 'store')} (${s.catalog?.stats.buildings ?? 0} edificios)</h2>
            <button class="icon-btn" data-action="close-panel">✕</button>
          </header>
          <div class="filter-bar">
            <input id="store-search" type="search" placeholder="${t(s.locale, 'search')}" value="${esc(this.storeSearch)}" />
            <div class="chip-row">
              <button class="chip ${this.storeCategory === 0 ? 'active' : ''}" data-action="store-cat" data-cat="0">Todos</button>
              ${cats.map((c) => `<button class="chip ${this.storeCategory === c.id ? 'active' : ''}" data-action="store-cat" data-cat="${c.id}">${esc(c.name)}</button>`).join('')}
            </div>
          </div>
          <div class="item-grid">
            ${items
              .map(
                (it) => `
              <article class="item-card">
                <div class="item-img">${thumbImg(it.thumb, it.name)}</div>
                <h4>${esc(it.name)}</h4>
                <p class="item-meta">${it.width}×${it.height} · ${it.cost} ${resourceLabel(it.costType, s.locale)}</p>
                <button class="action-btn gold full" data-action="build-item" data-id="${it.id}">
                  ${t(s.locale, 'build')}
                </button>
              </article>`,
              )
              .join('')}
          </div>
        </section>
      </div>
    `;
  }

  private renderTrainPanel(): string {
    const s = useGameStore.getState();
    const q = this.trainSearch.trim().toLowerCase();
    const units = (s.catalog?.items ?? [])
      .filter((it) => it.type === 'u')
      .filter((it) => (q ? it.name.toLowerCase().includes(q) : true))
      .slice(0, 60);

    return `
      <div class="modal-backdrop" data-action="close-panel">
        <section class="modal-card wide" role="dialog" aria-label="Entrenar unidades" onclick="event.stopPropagation()">
          <header class="modal-head">
            <h2>⚔️ ${t(s.locale, 'train')} (${s.catalog?.stats.units ?? 0} unidades)</h2>
            <button class="icon-btn" data-action="close-panel">✕</button>
          </header>
          <div class="filter-bar">
            <input id="train-search" type="search" placeholder="${t(s.locale, 'search')}" value="${esc(this.trainSearch)}" />
          </div>
          <div class="item-grid">
            ${units
              .map(
                (it) => `
              <article class="item-card">
                <div class="item-img round">${thumbImg(it.thumb, it.name)}</div>
                <h4>${esc(it.name)}</h4>
                <p class="item-meta">ATK ${it.attack} · HP ${it.life} · ${it.cost} ${resourceLabel(it.costType, s.locale)}</p>
                <button class="action-btn full" data-action="train-item" data-id="${it.id}">
                  Entrenar
                </button>
              </article>`,
              )
              .join('')}
          </div>
        </section>
      </div>
    `;
  }

  private renderMissionsPanel(): string {
    const s = useGameStore.getState();
    const missions = (s.catalog?.missions ?? []).slice(0, 30);
    return `
      <div class="modal-backdrop" data-action="close-panel">
        <section class="modal-card" role="dialog" aria-label="Misiones" onclick="event.stopPropagation()">
          <header class="modal-head">
            <h2>📜 ${t(s.locale, 'missions')}</h2>
            <button class="icon-btn" data-action="close-panel">✕</button>
          </header>
          <div class="list-stack">
            ${missions
              .map((m) => {
                const done = s.village.completedMissions.includes(m.id);
                return `
                  <div class="list-row ${done ? 'muted-row' : ''}">
                    <div>
                      <h4>${esc(m.title)}</h4>
                      <p>${esc(m.description)}</p>
                      <small>Recompensa: +${m.reward * 10} Oro · +${m.reward * 2} XP</small>
                    </div>
                    <button class="action-btn ${done ? '' : 'gold'}" ${done ? 'disabled' : ''} data-action="mission" data-id="${m.id}">
                      ${done ? t(s.locale, 'done') : t(s.locale, 'claim')}
                    </button>
                  </div>`;
              })
              .join('')}
          </div>
        </section>
      </div>
    `;
  }

  private renderBattlePanel(): string {
    const s = useGameStore.getState();
    const report = s.lastBattle;
    return `
      <div class="modal-backdrop" data-action="close-panel">
        <section class="modal-card" role="dialog" aria-label="Batallas" onclick="event.stopPropagation()">
          <header class="modal-head">
            <h2>🛡️ ${t(s.locale, 'battle')} & Asaltos</h2>
            <button class="icon-btn" data-action="close-panel">✕</button>
          </header>
          ${
            report
              ? `<div class="battle-banner ${report.victory ? 'win' : 'lose'}">
                  <strong>${report.victory ? t(s.locale, 'victory') : t(s.locale, 'defeat')}</strong>
                  <span>Tu poder ${report.attacker_power} vs ${report.defender_power} · ${report.rounds} rondas</span>
                  <span>Botín: +${report.loot_gold} Oro · +${report.loot_xp} XP · Trofeos ${report.trophy_delta >= 0 ? '+' : ''}${report.trophy_delta}</span>
                </div>`
              : ''
          }
          <div class="list-stack">
            ${s.quests
              .map(
                (q) => `
              <div class="list-row">
                <div>
                  <h4>${esc(q.name)}</h4>
                  <p>Nivel ${q.level} · ${q.itemCount} estructuras/defensores</p>
                </div>
                <button class="action-btn danger" data-action="attack-quest" data-id="${q.id}">
                  ⚔️ ${t(s.locale, 'attack')}
                </button>
              </div>`,
              )
              .join('')}
          </div>
        </section>
      </div>
    `;
  }

  private renderSocialPanel(): string {
    const s = useGameStore.getState();
    return `
      <div class="modal-backdrop" data-action="close-panel">
        <section class="modal-card" role="dialog" aria-label="Social y PvP" onclick="event.stopPropagation()">
          <header class="modal-head">
            <h2>🏆 ${t(s.locale, 'social')} / PvP / Alianzas</h2>
            <button class="icon-btn" data-action="close-panel">✕</button>
          </header>
          <div class="chip-row">
            <button class="chip ${this.socialTab === 'neighbors' ? 'active' : ''}" data-action="social-tab" data-tab="neighbors">Vecinos & PvP</button>
            <button class="chip ${this.socialTab === 'leaderboard' ? 'active' : ''}" data-action="social-tab" data-tab="leaderboard">Ranking</button>
            <button class="chip ${this.socialTab === 'alliances' ? 'active' : ''}" data-action="social-tab" data-tab="alliances">Alianzas</button>
          </div>

          ${
            this.socialTab === 'neighbors'
              ? `<div class="list-stack">
                  ${
                    !s.user
                      ? `<p class="empty-note">Inicia sesión en <b>Cuenta</b> para visitar vecinos, enviar regalos y librar batallas PvP reales.</p>`
                      : s.neighbors.length === 0
                        ? `<p class="empty-note">Aún no hay otros jugadores registrados. Crea otra cuenta para probar el PvP.</p>`
                        : s.neighbors
                            .map(
                              (n) => `
                          <div class="list-row">
                            <div>
                              <h4>${esc(n.username)} <small>Nv.${n.level}</small></h4>
                              <p>${esc(n.villageName)} · 🏆 ${n.trophies}</p>
                            </div>
                            <div class="btn-row">
                              <button class="mini-btn" data-action="visit" data-id="${n.id}" data-name="${esc(n.username)}">👁</button>
                              <button class="mini-btn" data-action="gift" data-id="${n.id}">🎁</button>
                              <button class="mini-btn danger" data-action="pvp" data-id="${n.id}">⚔️</button>
                            </div>
                          </div>`,
                            )
                            .join('')
                  }
                </div>`
              : this.socialTab === 'leaderboard'
                ? `<div class="list-stack">
                    ${
                      s.leaderboards.length === 0
                        ? `<p class="empty-note">Sin datos de ranking aún (inicia el backend FastAPI).</p>`
                        : s.leaderboards
                            .map(
                              (e, idx) => `
                          <div class="list-row">
                            <div><h4>#${idx + 1} ${esc(e.username)}</h4><p>Nivel ${e.level ?? 1}</p></div>
                            <strong>🏆 ${e.score}</strong>
                          </div>`,
                            )
                            .join('')
                    }
                  </div>`
                : `<div class="list-stack">
                    ${
                      s.user
                        ? `<form id="alliance-form" class="inline-form">
                            <input name="name" placeholder="Nombre de alianza" required minlength="3" />
                            <input name="tag" placeholder="TAG" required minlength="2" maxlength="6" style="max-width:85px" />
                            <button class="action-btn gold" type="submit">Crear</button>
                          </form>`
                        : ''
                    }
                    ${
                      s.alliances.length === 0
                        ? `<p class="empty-note">No hay alianzas creadas todavía.</p>`
                        : s.alliances
                            .map(
                              (a) => `
                          <div class="list-row">
                            <div><h4>[${esc(a.tag)}] ${esc(a.name)}</h4><p>${esc(a.description || 'Sin descripción')}</p></div>
                          </div>`,
                            )
                            .join('')
                    }
                  </div>`
          }
        </section>
      </div>
    `;
  }

  private renderChatPanel(): string {
    const s = useGameStore.getState();
    return `
      <div class="modal-backdrop" data-action="close-panel">
        <section class="modal-card" role="dialog" aria-label="Chat global" onclick="event.stopPropagation()">
          <header class="modal-head">
            <h2>💬 ${t(s.locale, 'chat')} (${s.wsOnline ? `${s.onlineCount} en línea` : 'local'})</h2>
            <button class="icon-btn" data-action="close-panel">✕</button>
          </header>
          <div class="chat-log">
            ${s.chat
              .map(
                (m) => `
              <div class="chat-msg">
                <strong>${esc(m.sender)}:</strong> ${esc(m.body)}
              </div>`,
              )
              .join('')}
          </div>
          <form id="chat-form" class="inline-form">
            <input name="body" placeholder="Escribe un mensaje…" maxlength="400" required />
            <button class="action-btn gold" type="submit">Enviar</button>
          </form>
        </section>
      </div>
    `;
  }

  private renderAuthPanel(): string {
    const s = useGameStore.getState();
    if (s.user) {
      return `
        <div class="modal-backdrop" data-action="close-panel">
          <section class="modal-card compact" role="dialog" aria-label="Cuenta" onclick="event.stopPropagation()">
            <header class="modal-head">
              <h2>👤 ${esc(s.user.username)}</h2>
              <button class="icon-btn" data-action="close-panel">✕</button>
            </header>
            <p class="empty-note">Conectado al servidor FastAPI · Trofeos: 🏆 ${s.user.trophies}</p>
            <button class="action-btn danger full" data-action="logout">Cerrar sesión</button>
          </section>
        </div>
      `;
    }
    return `
      <div class="modal-backdrop" data-action="close-panel">
        <section class="modal-card compact" role="dialog" aria-label="Iniciar sesión" onclick="event.stopPropagation()">
          <header class="modal-head">
            <h2>👤 ${this.authMode === 'login' ? 'Iniciar sesión' : 'Crear cuenta'}</h2>
            <button class="icon-btn" data-action="close-panel">✕</button>
          </header>
          <div class="chip-row">
            <button class="chip ${this.authMode === 'login' ? 'active' : ''}" data-action="auth-mode" data-mode="login">Entrar</button>
            <button class="chip ${this.authMode === 'register' ? 'active' : ''}" data-action="auth-mode" data-mode="register">Registrarse</button>
          </div>
          <form id="auth-form" class="stack-form">
            <input name="username" placeholder="Usuario" required minlength="3" />
            ${this.authMode === 'register' ? `<input name="email" type="email" placeholder="Correo (opcional)" />` : ''}
            <input name="password" type="password" placeholder="Contraseña" required minlength="6" />
            <button class="action-btn gold full" type="submit">${this.authMode === 'login' ? 'Entrar' : 'Crear imperio'}</button>
          </form>
          <p class="hint-text">${s.apiOnline ? '✅ Servidor FastAPI detectado.' : 'ℹ️ Servidor offline: tu progreso se guarda localmente.'}</p>
        </section>
      </div>
    `;
  }

  private bindEvents(): void {
    const store = useGameStore.getState();

    this.root.querySelectorAll<HTMLElement>('[data-action]').forEach((el) => {
      el.addEventListener('click', (e) => {
        const action = el.dataset.action;
        if (!action) return;
        e.stopPropagation();

        if (action === 'panel') {
          this.audio.playSfx('click');
          const panel = el.dataset.panel as typeof store.activePanel;
          store.setPanel(store.activePanel === panel ? 'none' : panel);
        } else if (action === 'open-social') {
          this.audio.playSfx('click');
          store.setPanel('social');
          void store.loadSocialData();
        } else if (action === 'close-panel') {
          store.setPanel('none');
        } else if (action === 'deselect') {
          store.setSelectedUid(null);
        } else if (action === 'center') {
          this.camera.focusOn(50, 50, 1.0);
        } else if (action === 'night') {
          store.toggleNightMode();
        } else if (action === 'locale') {
          store.toggleLocale();
        } else if (action === 'music') {
          const playing = this.audio.toggleMusic();
          store.showToast(playing ? 'Música activada 🎵' : 'Música en pausa');
        } else if (action === 'rotate') {
          store.rotatePlacement();
        } else if (action === 'cancel-place') {
          store.startPlacement(null);
        } else if (action === 'expand') {
          void store.expandTerritory();
        } else if (action === 'store-cat') {
          this.storeCategory = Number(el.dataset.cat ?? 0);
          this.render();
        } else if (action === 'build-item') {
          const id = Number(el.dataset.id);
          const item = store.catalogMap.get(id);
          if (item) {
            this.audio.playSfx('click');
            store.startPlacement(item);
          }
        } else if (action === 'train-item') {
          const id = Number(el.dataset.id);
          const item = store.catalogMap.get(id);
          if (item) {
            this.audio.playSfx('train');
            void store.trainUnit(item);
          }
        } else if (action === 'collect') {
          const uid = el.dataset.uid ?? '';
          this.audio.playSfx('collect');
          void store.collectEntity(uid).then((msg) => {
            if (msg) store.showToast(msg);
          });
        } else if (action === 'upgrade') {
          this.audio.playSfx('build');
          void store.upgradeEntity(el.dataset.uid ?? '');
        } else if (action === 'sell') {
          void store.sellEntity(el.dataset.uid ?? '');
        } else if (action === 'mission') {
          this.audio.playSfx('levelup');
          void store.completeMission(Number(el.dataset.id));
        } else if (action === 'attack-quest') {
          const quest = store.quests.find((q) => q.id === el.dataset.id);
          if (quest) {
            this.audio.playSfx('sword');
            void store.attackQuest(quest);
          }
        } else if (action === 'social-tab') {
          this.socialTab = el.dataset.tab as typeof this.socialTab;
          this.render();
        } else if (action === 'visit') {
          void store.visitNeighbor(el.dataset.id ?? '', el.dataset.name ?? '');
        } else if (action === 'return-home') {
          store.returnHome();
        } else if (action === 'gift') {
          void store.sendGift(el.dataset.id ?? '');
        } else if (action === 'pvp') {
          this.audio.playSfx('sword');
          void store.attackNeighborPvp(el.dataset.id ?? '').then((r) => {
            if (r) store.setPanel('battle');
          });
        } else if (action === 'auth-mode') {
          this.authMode = el.dataset.mode as 'login' | 'register';
          this.render();
        } else if (action === 'logout') {
          void store.logout();
        }
      });
    });

    const storeSearch = this.root.querySelector<HTMLInputElement>('#store-search');
    storeSearch?.addEventListener('input', () => {
      this.storeSearch = storeSearch.value;
      const pos = storeSearch.selectionStart ?? this.storeSearch.length;
      this.render();
      const refocused = this.root.querySelector<HTMLInputElement>('#store-search');
      refocused?.focus();
      refocused?.setSelectionRange(pos, pos);
    });

    const trainSearch = this.root.querySelector<HTMLInputElement>('#train-search');
    trainSearch?.addEventListener('input', () => {
      this.trainSearch = trainSearch.value;
      const pos = trainSearch.selectionStart ?? this.trainSearch.length;
      this.render();
      const refocused = this.root.querySelector<HTMLInputElement>('#train-search');
      refocused?.focus();
      refocused?.setSelectionRange(pos, pos);
    });

    this.root.querySelector<HTMLFormElement>('#chat-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget as HTMLFormElement);
      const body = String(fd.get('body') ?? '').trim();
      if (!body) return;
      const sent = this.network.sendChat(body, 'global');
      if (!sent) {
        store.pushChat({
          channel: 'global',
          sender: store.user?.username ?? 'Tú',
          body,
          createdAt: new Date().toISOString(),
        });
      }
      (e.currentTarget as HTMLFormElement).reset();
    });

    this.root.querySelector<HTMLFormElement>('#alliance-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget as HTMLFormElement);
      void store.createAlliance(
        String(fd.get('name') ?? ''),
        String(fd.get('tag') ?? ''),
        '',
      );
    });

    this.root.querySelector<HTMLFormElement>('#auth-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget as HTMLFormElement);
      const username = String(fd.get('username') ?? '');
      const password = String(fd.get('password') ?? '');
      const email = String(fd.get('email') ?? '');
      const op =
        this.authMode === 'login'
          ? store.login(username, password)
          : store.register(username, password, email);
      op.then(() => {
        this.network.disconnect();
        this.network.connect();
      }).catch((err: unknown) => {
        store.showToast(err instanceof Error ? err.message : 'Error de autenticación');
      });
    });
  }
}
