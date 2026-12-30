export const TILE_W = 64;
export const TILE_H = 32;

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface GridCoords {
  gx: number;
  gy: number;
}

export class IsoCamera {
  // Center world coordinates on the screen center
  centerX = 50;
  centerY = 50;
  zoom = 1.0;
  minZoom = 0.45;
  maxZoom = 2.2;
  viewportW = 1280;
  viewportH = 720;

  resize(width: number, height: number): void {
    this.viewportW = width;
    this.viewportH = height;
  }

  private rawIso(gx: number, gy: number): ScreenPoint {
    return {
      x: (gx - gy) * (TILE_W / 2),
      y: (gx + gy) * (TILE_H / 2),
    };
  }

  gridToScreen(gx: number, gy: number): ScreenPoint {
    const camIso = this.rawIso(this.centerX, this.centerY);
    const ptIso = this.rawIso(gx, gy);
    return {
      x: (ptIso.x - camIso.x) * this.zoom + this.viewportW / 2,
      y: (ptIso.y - camIso.y) * this.zoom + this.viewportH / 2,
    };
  }

  screenToGrid(sx: number, sy: number): GridCoords {
    const camIso = this.rawIso(this.centerX, this.centerY);
    const wx = (sx - this.viewportW / 2) / this.zoom + camIso.x;
    const wy = (sy - this.viewportH / 2) / this.zoom + camIso.y;
    const gx = (wx / (TILE_W / 2) + wy / (TILE_H / 2)) / 2;
    const gy = (wy / (TILE_H / 2) - wx / (TILE_W / 2)) / 2;
    return { gx, gy };
  }

  panByScreenDelta(dx: number, dy: number): void {
    const wx = -dx / this.zoom;
    const wy = -dy / this.zoom;
    const dgx = (wx / (TILE_W / 2) + wy / (TILE_H / 2)) / 2;
    const dgy = (wy / (TILE_H / 2) - wx / (TILE_W / 2)) / 2;
    this.centerX = Math.max(5, Math.min(95, this.centerX + dgx));
    this.centerY = Math.max(5, Math.min(95, this.centerY + dgy));
  }

  zoomBy(factor: number): void {
    this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom * factor));
  }

  focusOn(gx: number, gy: number, zoom?: number): void {
    this.centerX = Math.max(5, Math.min(95, gx));
    this.centerY = Math.max(5, Math.min(95, gy));
    if (zoom !== undefined) {
      this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, zoom));
    }
  }
}
