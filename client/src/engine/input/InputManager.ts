import type { IsoCamera } from '../scene/IsoCamera';

export interface InputCallbacks {
  onHoverTile: (tile: { x: number; y: number }) => void;
  onTapTile: (tile: { x: number; y: number }) => void;
  onEscape: () => void;
  onRotate: () => void;
  onToggleStore: () => void;
}

export class InputManager {
  private dragging = false;
  private moved = false;
  private startX = 0;
  private startY = 0;
  private lastX = 0;
  private lastY = 0;
  private lastPinchDist = 0;

  constructor(
    private canvas: HTMLCanvasElement,
    private camera: IsoCamera,
    private cb: InputCallbacks,
  ) {
    this.bind();
  }

  private getLocalPoint(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  }

  private bind(): void {
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('touchstart', this.onTouchStart, { passive: false });
    this.canvas.addEventListener('touchmove', this.onTouchMove, { passive: false });
    this.canvas.addEventListener('touchend', this.onTouchEnd);
    window.addEventListener('keydown', this.onKeyDown);
  }

  dispose(): void {
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('touchstart', this.onTouchStart);
    this.canvas.removeEventListener('touchmove', this.onTouchMove);
    this.canvas.removeEventListener('touchend', this.onTouchEnd);
    window.removeEventListener('keydown', this.onKeyDown);
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return; // Handled via touch listeners for pinch support
    this.dragging = true;
    this.moved = false;
    this.startX = this.lastX = e.clientX;
    this.startY = this.lastY = e.clientY;
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    const pt = this.getLocalPoint(e.clientX, e.clientY);
    const grid = this.camera.screenToGrid(pt.x, pt.y);
    this.cb.onHoverTile({ x: Math.floor(grid.gx), y: Math.floor(grid.gy) });

    if (!this.dragging) return;
    const dx = e.clientX - this.lastX;
    const dy = e.clientY - this.lastY;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    if (Math.hypot(e.clientX - this.startX, e.clientY - this.startY) > 6) {
      this.moved = true;
      this.camera.panByScreenDelta(dx, dy);
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    if (this.dragging && !this.moved) {
      const pt = this.getLocalPoint(e.clientX, e.clientY);
      const grid = this.camera.screenToGrid(pt.x, pt.y);
      this.cb.onTapTile({ x: Math.floor(grid.gx), y: Math.floor(grid.gy) });
    }
    this.dragging = false;
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    this.camera.zoomBy(factor);
  };

  private onTouchStart = (e: TouchEvent): void => {
    if (e.touches.length === 1) {
      this.dragging = true;
      this.moved = false;
      this.startX = this.lastX = e.touches[0].clientX;
      this.startY = this.lastY = e.touches[0].clientY;
    } else if (e.touches.length === 2) {
      this.dragging = false;
      this.lastPinchDist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY,
      );
    }
  };

  private onTouchMove = (e: TouchEvent): void => {
    e.preventDefault();
    if (e.touches.length === 1 && this.dragging) {
      const dx = e.touches[0].clientX - this.lastX;
      const dy = e.touches[0].clientY - this.lastY;
      this.lastX = e.touches[0].clientX;
      this.lastY = e.touches[0].clientY;
      if (Math.hypot(e.touches[0].clientX - this.startX, e.touches[0].clientY - this.startY) > 8) {
        this.moved = true;
        this.camera.panByScreenDelta(dx, dy);
      }
    } else if (e.touches.length === 2) {
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY,
      );
      if (this.lastPinchDist > 0) {
        this.camera.zoomBy(dist / this.lastPinchDist);
      }
      this.lastPinchDist = dist;
    }
  };

  private onTouchEnd = (e: TouchEvent): void => {
    if (this.dragging && !this.moved && e.changedTouches.length === 1) {
      const t = e.changedTouches[0];
      const pt = this.getLocalPoint(t.clientX, t.clientY);
      const grid = this.camera.screenToGrid(pt.x, pt.y);
      this.cb.onTapTile({ x: Math.floor(grid.gx), y: Math.floor(grid.gy) });
    }
    this.dragging = false;
    if (e.touches.length < 2) this.lastPinchDist = 0;
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    const panStep = 42;
    switch (e.key) {
      case 'ArrowLeft':
      case 'a':
      case 'A':
        this.camera.panByScreenDelta(panStep, 0);
        break;
      case 'ArrowRight':
      case 'd':
      case 'D':
        this.camera.panByScreenDelta(-panStep, 0);
        break;
      case 'ArrowUp':
      case 'w':
      case 'W':
        this.camera.panByScreenDelta(0, panStep);
        break;
      case 'ArrowDown':
      case 's':
      case 'S':
        this.camera.panByScreenDelta(0, -panStep);
        break;
      case '+':
      case '=':
        this.camera.zoomBy(1.15);
        break;
      case '-':
        this.camera.zoomBy(0.87);
        break;
      case 'Escape':
        this.cb.onEscape();
        break;
      case 'r':
      case 'R':
        this.cb.onRotate();
        break;
      case 'b':
      case 'B':
        this.cb.onToggleStore();
        break;
    }
  };
}
