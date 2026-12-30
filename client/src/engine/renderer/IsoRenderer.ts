import type { AssetCache } from '../assets/AssetCache';
import type { ParticleSystem } from '../animation/ParticleSystem';
import { IsoCamera, TILE_H, TILE_W } from '../scene/IsoCamera';
import {
  getExpansionBounds,
  hasCollision,
  isCollectReady,
  MAP_SIZE,
} from '../../game/systems/economy';
import type { CatalogItem, VillageEntity, VillageState } from '../../game/types';

export interface RenderContextState {
  village: VillageState;
  catalogMap: Map<number, CatalogItem>;
  selectedUid: string | null;
  hoverTile: { x: number; y: number } | null;
  placementItem: CatalogItem | null;
  placementOrientation: number;
  nightMode: boolean;
  visitingName: string | null;
}

export class IsoRenderer {
  private ctx: CanvasRenderingContext2D;
  private camera: IsoCamera;
  private assets: AssetCache;
  private particles: ParticleSystem;
  private dpr = 1;
  private elapsed = 0;

  constructor(
    private canvas: HTMLCanvasElement,
    camera: IsoCamera,
    assets: AssetCache,
    particles: ParticleSystem,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
    this.camera = camera;
    this.assets = assets;
    this.particles = particles;
    this.resize();
  }

  resize(): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(320, Math.floor(rect.width || window.innerWidth));
    const h = Math.max(240, Math.floor(rect.height || window.innerHeight));
    this.canvas.width = Math.floor(w * this.dpr);
    this.canvas.height = Math.floor(h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.camera.resize(w, h);
  }

  render(dt: number, state: RenderContextState): void {
    this.elapsed += dt;
    this.particles.update(dt);

    const ctx = this.ctx;
    const w = this.camera.viewportW;
    const h = this.camera.viewportH;

    // Sky / ocean backdrop gradient
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    if (state.nightMode) {
      bgGrad.addColorStop(0, '#0a1426');
      bgGrad.addColorStop(1, '#122633');
    } else {
      bgGrad.addColorStop(0, '#1f5368');
      bgGrad.addColorStop(1, '#18424d');
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle animated ocean ripples
    ctx.save();
    ctx.strokeStyle = state.nightMode ? 'rgba(130,190,235,0.08)' : 'rgba(255,255,255,0.09)';
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 16; i++) {
      const ry = ((i * 67 + this.elapsed * 8) % (h + 40)) - 20;
      const rx = ((i * 193 + Math.sin(this.elapsed * 0.5 + i) * 30) % (w + 80)) - 40;
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.quadraticCurveTo(rx + 28, ry - 4, rx + 56, ry);
      ctx.stroke();
    }
    ctx.restore();

    const bounds = getExpansionBounds(state.village.expansions);
    this.drawIslandTerrain(bounds, state.nightMode);

    // Draw hover tile or placement ghost footprint
    if (state.hoverTile) {
      if (state.placementItem) {
        const collides = hasCollision(
          state.hoverTile.x,
          state.hoverTile.y,
          state.placementItem.width,
          state.placementItem.height,
          state.village.items,
          state.catalogMap,
        );
        this.drawFootprint(
          state.hoverTile.x,
          state.hoverTile.y,
          state.placementItem.width,
          state.placementItem.height,
          collides ? 'rgba(239, 68, 68, 0.48)' : 'rgba(34, 197, 94, 0.45)',
          collides ? '#f87171' : '#4ade80',
        );
      } else {
        this.drawFootprint(
          state.hoverTile.x,
          state.hoverTile.y,
          1,
          1,
          'rgba(255, 255, 255, 0.12)',
          'rgba(255, 255, 255, 0.35)',
        );
      }
    }

    // Z-sort entities by bottom iso corner (x + y + w/2 + h/2)
    const nowSec = Date.now() / 1000;
    const sorted = [...state.village.items].sort((a, b) => {
      const ma = state.catalogMap.get(a.itemId);
      const mb = state.catalogMap.get(b.itemId);
      const da = a.x + a.y + ((ma?.width ?? 1) + (ma?.height ?? 1)) * 0.5;
      const db = b.x + b.y + ((mb?.width ?? 1) + (mb?.height ?? 1)) * 0.5;
      return da - db;
    });

    for (const ent of sorted) {
      const meta = state.catalogMap.get(ent.itemId);
      const isSelected = ent.uid === state.selectedUid;
      this.drawEntity(ent, meta, isSelected, isCollectReady(ent, meta, nowSec), state.nightMode);
    }

    // Draw placement ghost sprite above terrain
    if (state.hoverTile && state.placementItem) {
      ctx.save();
      ctx.globalAlpha = 0.72;
      const fakeEnt: VillageEntity = {
        uid: '__ghost__',
        itemId: state.placementItem.id,
        x: state.hoverTile.x,
        y: state.hoverTile.y,
        orientation: state.placementOrientation,
        level: 1,
        hp: state.placementItem.life,
        lastCollect: 0,
      };
      this.drawEntity(fakeEnt, state.placementItem, true, false, state.nightMode);
      ctx.restore();
    }

    // Particles & floating texts
    this.drawParticles();

    // Subtle night atmospheric overlay
    if (state.nightMode) {
      ctx.fillStyle = 'rgba(10, 18, 42, 0.28)';
      ctx.fillRect(0, 0, w, h);
    }

    // Visiting banner on canvas
    if (state.visitingName) {
      ctx.save();
      ctx.fillStyle = 'rgba(15, 23, 42, 0.8)';
      ctx.font = 'bold 14px system-ui, sans-serif';
      const label = `👁 Visitando: ${state.visitingName}`;
      const tw = ctx.measureText(label).width;
      const bx = (w - tw - 28) / 2;
      ctx.beginPath();
      ctx.roundRect(bx, 76, tw + 28, 32, 16);
      ctx.fill();
      ctx.fillStyle = '#fde68a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, w / 2, 92);
      ctx.restore();
    }
  }

  private drawDiamond(gx: number, gy: number, wTiles = 1, hTiles = 1): void {
    const ctx = this.ctx;
    const pTop = this.camera.gridToScreen(gx, gy);
    const pRight = this.camera.gridToScreen(gx + wTiles, gy);
    const pBottom = this.camera.gridToScreen(gx + wTiles, gy + hTiles);
    const pLeft = this.camera.gridToScreen(gx, gy + hTiles);
    ctx.beginPath();
    ctx.moveTo(pTop.x, pTop.y);
    ctx.lineTo(pRight.x, pRight.y);
    ctx.lineTo(pBottom.x, pBottom.y);
    ctx.lineTo(pLeft.x, pLeft.y);
    ctx.closePath();
  }

  private drawIslandTerrain(bounds: { min: number; max: number }, nightMode: boolean): void {
    const ctx = this.ctx;
    const minTile = Math.max(0, Math.floor(bounds.min) - 4);
    const maxTile = Math.min(MAP_SIZE - 1, Math.ceil(bounds.max) + 4);

    // Draw earth cliff under island
    const pRight = this.camera.gridToScreen(maxTile + 1, minTile);
    const pBottom = this.camera.gridToScreen(maxTile + 1, maxTile + 1);
    const pLeft = this.camera.gridToScreen(minTile, maxTile + 1);
    const cliffH = 26 * this.camera.zoom;

    ctx.fillStyle = nightMode ? '#2b241d' : '#5e452e';
    ctx.beginPath();
    ctx.moveTo(pLeft.x, pLeft.y);
    ctx.lineTo(pBottom.x, pBottom.y);
    ctx.lineTo(pBottom.x, pBottom.y + cliffH);
    ctx.lineTo(pLeft.x, pLeft.y + cliffH);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = nightMode ? '#201a15' : '#4a3624';
    ctx.beginPath();
    ctx.moveTo(pBottom.x, pBottom.y);
    ctx.lineTo(pRight.x, pRight.y);
    ctx.lineTo(pRight.x, pRight.y + cliffH);
    ctx.lineTo(pBottom.x, pBottom.y + cliffH);
    ctx.closePath();
    ctx.fill();

    // Base emerald grass slab
    this.drawDiamond(minTile, minTile, maxTile - minTile + 1, maxTile - minTile + 1);
    ctx.fillStyle = nightMode ? '#1e422b' : '#3d8b46';
    ctx.fill();

    // Visible checkerboard tiles only for fast 60 FPS rendering
    const step = 1;
    const vw = this.camera.viewportW;
    const vh = this.camera.viewportH;
    const lightGrass = nightMode ? '#244d33' : '#4ea14f';
    const darkGrass = nightMode ? '#1d4029' : '#449447';
    const outerGrass = nightMode ? '#1a3526' : '#35743c';

    for (let x = minTile; x <= maxTile; x += step) {
      for (let y = minTile; y <= maxTile; y += step) {
        const sp = this.camera.gridToScreen(x + 0.5, y + 0.5);
        if (sp.x < -80 || sp.x > vw + 80 || sp.y < -60 || sp.y > vh + 60) continue;
        const inTerritory = x >= bounds.min && x <= bounds.max && y >= bounds.min && y <= bounds.max;
        this.drawDiamond(x, y, 1, 1);
        if (!inTerritory) {
          ctx.fillStyle = outerGrass;
        } else {
          ctx.fillStyle = (x + y) % 2 === 0 ? lightGrass : darkGrass;
        }
        ctx.fill();
        if (this.camera.zoom >= 0.8) {
          ctx.strokeStyle = inTerritory
            ? 'rgba(255, 255, 255, 0.055)'
            : 'rgba(0, 0, 0, 0.12)';
          ctx.lineWidth = 0.7;
          ctx.stroke();
        }
      }
    }

    // Golden territory expansion border
    this.drawDiamond(bounds.min, bounds.min, bounds.max - bounds.min + 1, bounds.max - bounds.min + 1);
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.65)';
    ctx.lineWidth = Math.max(1.5, 2.2 * this.camera.zoom);
    ctx.setLineDash([8, 6]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private drawFootprint(
    gx: number,
    gy: number,
    wTiles: number,
    hTiles: number,
    fill: string,
    stroke: string,
  ): void {
    const ctx = this.ctx;
    this.drawDiamond(gx, gy, wTiles, hTiles);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  private drawEntity(
    ent: VillageEntity,
    meta: CatalogItem | undefined,
    isSelected: boolean,
    readyToCollect: boolean,
    nightMode: boolean,
  ): void {
    const ctx = this.ctx;
    const isUnit = meta?.type === 'u';
    const wTiles = isUnit ? 1 : Math.max(1, meta?.width ?? 2);
    const hTiles = isUnit ? 1 : Math.max(1, meta?.height ?? 2);
    const zoom = this.camera.zoom;

    // Selection halo
    if (isSelected) {
      this.drawFootprint(
        ent.x,
        ent.y,
        wTiles,
        hTiles,
        'rgba(250, 204, 21, 0.25)',
        '#facc15',
      );
    }

    const base = this.camera.gridToScreen(ent.x + wTiles / 2, ent.y + hTiles / 2);
    const seed = (ent.animOffset ?? (ent.x * 13 + ent.y * 7)) * 0.4;
    const bob = isUnit
      ? Math.abs(Math.sin(this.elapsed * 3.8 + seed)) * 3.5 * zoom
      : 0;
    const sway = isUnit
      ? Math.sin(this.elapsed * 2.1 + seed) * 2.2 * zoom
      : 0;

    // Soft ground shadow
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
    ctx.beginPath();
    ctx.ellipse(
      base.x,
      base.y + 4 * zoom,
      (isUnit ? 13 : 22 * Math.min(wTiles, 3)) * zoom,
      (isUnit ? 6 : 11 * Math.min(hTiles, 3)) * zoom,
      0,
      0,
      Math.PI * 2,
    );
    ctx.fill();
    ctx.restore();

    const thumbImg = this.assets.getThumbnailImage(meta?.thumb);

    if (isUnit) {
      this.drawUnit(base.x + sway, base.y - bob, meta, thumbImg, zoom, ent.level);
    } else {
      this.drawBuilding(base.x, base.y, wTiles, hTiles, meta, thumbImg, zoom, nightMode, ent.level);
    }

    // Collect-ready bouncing badge
    if (readyToCollect) {
      const floatY = Math.sin(this.elapsed * 5 + seed) * 5 * zoom;
      const badgeY = base.y - (Math.max(44, wTiles * 22) * zoom) - 18 * zoom + floatY;
      ctx.save();
      ctx.fillStyle = '#fef08a';
      ctx.strokeStyle = '#92400e';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(base.x, badgeY, 12 * Math.max(0.75, zoom), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.font = `${Math.round(13 * Math.max(0.75, zoom))}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const icon =
        meta?.collectType === 'w'
          ? '🪵'
          : meta?.collectType === 's'
            ? '🪨'
            : meta?.collectType === 'f'
              ? '🌾'
              : '🪙';
      ctx.fillText(icon, base.x, badgeY + 0.5);
      ctx.restore();
    }

    // Selected entity label
    if (isSelected && meta && ent.uid !== '__ghost__') {
      const labelY = base.y + (Math.max(12, hTiles * 8) * zoom) + 14;
      ctx.save();
      ctx.font = 'bold 11px system-ui, sans-serif';
      const text = `${meta.name} · Nv.${ent.level}`;
      const tw = ctx.measureText(text).width;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.beginPath();
      ctx.roundRect(base.x - tw / 2 - 7, labelY - 9, tw + 14, 18, 9);
      ctx.fill();
      ctx.fillStyle = '#fde68a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, base.x, labelY);
      ctx.restore();
    }
  }

  private drawBuilding(
    cx: number,
    cy: number,
    wTiles: number,
    hTiles: number,
    meta: CatalogItem | undefined,
    thumb: HTMLImageElement | null,
    zoom: number,
    nightMode: boolean,
    level: number,
  ): void {
    const ctx = this.ctx;
    const isTree = meta?.id === 19 || meta?.name.toLowerCase().includes('tree');
    const isTownHall = meta?.id === 26 || meta?.name.toLowerCase().includes('town hall');
    const footprintW = (wTiles + hTiles) * (TILE_W / 4) * zoom;
    const size = Math.max(36, Math.min(115, footprintW * 0.96));

    // Isometric stone pedestal base
    if (!isTree) {
      ctx.save();
      ctx.fillStyle = nightMode ? '#3b4252' : '#9aa39b';
      ctx.strokeStyle = 'rgba(0,0,0,0.28)';
      ctx.lineWidth = 1.2;
      this.drawIsoBox(cx, cy, wTiles * 0.45 * TILE_W * zoom, hTiles * 0.42 * TILE_H * zoom, 8 * zoom);
      ctx.restore();
    }

    if (thumb) {
      // Crisp framed original thumbnail blended cleanly on the isometric plot
      const drawW = size;
      const drawH = size;
      const drawX = cx - drawW / 2;
      const drawY = cy - drawH + (isTree ? 8 : 10) * zoom;
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(drawX, drawY, drawW, drawH, isTree ? drawW * 0.45 : 10 * zoom);
      ctx.clip();
      ctx.drawImage(thumb, drawX, drawY, drawW, drawH);
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = isTownHall
        ? '#facc15'
        : level > 1
          ? '#38bdf8'
          : 'rgba(255,255,255,0.45)';
      ctx.lineWidth = isTownHall ? 2.6 : 1.5;
      ctx.beginPath();
      ctx.roundRect(drawX, drawY, drawW, drawH, isTree ? drawW * 0.45 : 10 * zoom);
      ctx.stroke();
      ctx.restore();
      return;
    }

    // Procedural fallback sprite
    if (isTree) {
      ctx.fillStyle = '#6b4226';
      ctx.fillRect(cx - 4 * zoom, cy - 16 * zoom, 8 * zoom, 18 * zoom);
      ctx.fillStyle = nightMode ? '#1b4d2e' : '#2d7a36';
      ctx.beginPath();
      ctx.arc(cx, cy - 26 * zoom, 16 * zoom, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = nightMode ? '#27663e' : '#409948';
      ctx.beginPath();
      ctx.arc(cx - 4 * zoom, cy - 30 * zoom, 10 * zoom, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const boxH = (isTownHall ? 34 : 22) * zoom;
      ctx.fillStyle = isTownHall ? '#d4a359' : '#c4a882';
      ctx.fillRect(cx - size * 0.32, cy - boxH, size * 0.64, boxH);
      ctx.fillStyle = isTownHall ? '#b91c1c' : '#8b3a2b';
      ctx.beginPath();
      ctx.moveTo(cx - size * 0.4, cy - boxH);
      ctx.lineTo(cx, cy - boxH - 18 * zoom);
      ctx.lineTo(cx + size * 0.4, cy - boxH);
      ctx.closePath();
      ctx.fill();
    }
  }

  private drawIsoBox(cx: number, cy: number, hw: number, hh: number, depth: number): void {
    const ctx = this.ctx;
    // Top face
    ctx.beginPath();
    ctx.moveTo(cx, cy - hh - depth);
    ctx.lineTo(cx + hw, cy - depth);
    ctx.lineTo(cx, cy + hh - depth);
    ctx.lineTo(cx - hw, cy - depth);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Left bevel
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.beginPath();
    ctx.moveTo(cx - hw, cy - depth);
    ctx.lineTo(cx, cy + hh - depth);
    ctx.lineTo(cx, cy + hh);
    ctx.lineTo(cx - hw, cy);
    ctx.closePath();
    ctx.fill();

    // Right bevel
    ctx.fillStyle = 'rgba(0,0,0,0.34)';
    ctx.beginPath();
    ctx.moveTo(cx + hw, cy - depth);
    ctx.lineTo(cx, cy + hh - depth);
    ctx.lineTo(cx, cy + hh);
    ctx.lineTo(cx + hw, cy);
    ctx.closePath();
    ctx.fill();
  }

  private drawUnit(
    cx: number,
    cy: number,
    meta: CatalogItem | undefined,
    thumb: HTMLImageElement | null,
    zoom: number,
    level: number,
  ): void {
    const ctx = this.ctx;
    const r = 15 * zoom;

    if (thumb) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy - r * 1.15, r, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(thumb, cx - r, cy - r * 2.15, r * 2, r * 2);
      ctx.restore();

      ctx.strokeStyle = level > 1 ? '#38bdf8' : '#fef08a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy - r * 1.15, r, 0, Math.PI * 2);
      ctx.stroke();
      return;
    }

    const isWorker = meta?.groups?.includes('worker') || meta?.id === 500;
    ctx.fillStyle = isWorker ? '#3b82f6' : '#dc2626';
    ctx.beginPath();
    ctx.ellipse(cx, cy - 12 * zoom, 8 * zoom, 11 * zoom, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fde68a';
    ctx.beginPath();
    ctx.arc(cx, cy - 26 * zoom, 6 * zoom, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawParticles(): void {
    const ctx = this.ctx;
    for (const s of this.particles.sparks) {
      const sp = this.camera.gridToScreen(s.gx, s.gy);
      const alpha = Math.max(0, 1 - s.age / s.maxAge);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y - 18 * this.camera.zoom, s.size * this.camera.zoom, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    for (const t of this.particles.texts) {
      const sp = this.camera.gridToScreen(t.gx, t.gy);
      const p = t.age / t.maxAge;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - p);
      ctx.font = 'bold 15px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = 'rgba(0,0,0,0.75)';
      ctx.lineWidth = 3;
      const y = sp.y - 44 * this.camera.zoom - p * 46;
      ctx.strokeText(t.text, sp.x, y);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, sp.x, y);
      ctx.restore();
    }
  }
}
