import type { PlayerInput } from '../../shared/types.js';

export type ViewportSizeProvider = () => { width: number; height: number };

export class InputManager {
  private readonly canvas: HTMLCanvasElement;
  private readonly getViewport?: ViewportSizeProvider;
  private keys = new Set<string>();
  private mouseScreenX = 0;
  private mouseScreenY = 0;
  private lmbDown = false;
  private rmbDown = false;
  private seq = 0;
  private destroyed = false;

  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onMouseMove: (e: MouseEvent) => void;
  private readonly onMouseDown: (e: MouseEvent) => void;
  private readonly onMouseUp: (e: MouseEvent) => void;
  private readonly onContextMenu: (e: MouseEvent) => void;
  private readonly onWindowBlur: () => void;
  private readonly onVisibilityChange: () => void;

  constructor(canvas: HTMLCanvasElement, getViewport?: ViewportSizeProvider) {
    this.canvas = canvas;
    this.getViewport = getViewport;
    const vp = this.resolveCssViewport();
    this.mouseScreenX = vp.width / 2;
    this.mouseScreenY = vp.height / 2;

    this.onKeyDown = (e: KeyboardEvent) => {
      const activeTag =
        typeof document !== 'undefined' ? document.activeElement?.tagName : undefined;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;
      this.keys.add(e.code);
      if (e.code === 'Space') {
        e.preventDefault();
      }
    };

    this.onKeyUp = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
    };

    this.onMouseMove = (e: MouseEvent) => {
      if (typeof this.canvas.getBoundingClientRect === 'function') {
        const rect = this.canvas.getBoundingClientRect();
        if (rect && rect.width > 0 && rect.height > 0) {
          this.mouseScreenX = e.clientX - rect.left;
          this.mouseScreenY = e.clientY - rect.top;
          return;
        }
      }
      this.mouseScreenX = e.clientX;
      this.mouseScreenY = e.clientY;
    };

    this.onMouseDown = (e: MouseEvent) => {
      if (e.button === 0) {
        this.lmbDown = true;
      } else if (e.button === 2) {
        this.rmbDown = true;
      }
    };

    this.onMouseUp = (e: MouseEvent) => {
      if (e.button === 0) {
        this.lmbDown = false;
      } else if (e.button === 2) {
        this.rmbDown = false;
      }
    };

    this.onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    this.onWindowBlur = () => {
      this.resetInputs();
    };

    this.onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        this.resetInputs();
      }
    };

    this.bindEvents();
  }

  public resetInputs(): void {
    this.keys.clear();
    this.lmbDown = false;
    this.rmbDown = false;
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.resetInputs();

    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('keydown', this.onKeyDown);
      window.removeEventListener('keyup', this.onKeyUp);
      window.removeEventListener('mouseup', this.onMouseUp);
      window.removeEventListener('blur', this.onWindowBlur);
    }

    if (typeof this.canvas.removeEventListener === 'function') {
      this.canvas.removeEventListener('mousemove', this.onMouseMove);
      this.canvas.removeEventListener('mousedown', this.onMouseDown);
      this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    }

    if (
      typeof document !== 'undefined' &&
      typeof document.removeEventListener === 'function'
    ) {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
  }

  private resolveCssViewport(): { width: number; height: number } {
    if (this.getViewport) {
      const vp = this.getViewport();
      if (vp.width > 0 && vp.height > 0) {
        return vp;
      }
    }
    if (typeof this.canvas.getBoundingClientRect === 'function') {
      const rect = this.canvas.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0) {
        return { width: rect.width, height: rect.height };
      }
    }
    if (this.canvas.clientWidth > 0 && this.canvas.clientHeight > 0) {
      return {
        width: this.canvas.clientWidth,
        height: this.canvas.clientHeight,
      };
    }
    if (
      typeof window !== 'undefined' &&
      window.innerWidth > 0 &&
      window.innerHeight > 0
    ) {
      return { width: window.innerWidth, height: window.innerHeight };
    }
    return {
      width: this.canvas.width || 1280,
      height: this.canvas.height || 720,
    };
  }

  public sampleInput(
    playerWorldX: number,
    playerWorldY: number,
    cameraWorldX: number,
    cameraWorldY: number
  ): PlayerInput {
    this.seq++;

    let moveX = 0;
    let moveY = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveY -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveY += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveX -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveX += 1;

    const len = Math.hypot(moveX, moveY);
    if (len > 1) {
      moveX /= len;
      moveY /= len;
    }

    const viewport = this.resolveCssViewport();
    const worldMouseX =
      cameraWorldX + (this.mouseScreenX - viewport.width / 2);
    const worldMouseY =
      cameraWorldY + (this.mouseScreenY - viewport.height / 2);

    let aimX = worldMouseX - playerWorldX;
    let aimY = worldMouseY - playerWorldY;
    const aimLen = Math.hypot(aimX, aimY);
    if (aimLen > 1e-4) {
      aimX /= aimLen;
      aimY /= aimLen;
    } else {
      aimX = 1;
      aimY = 0;
    }

    const ability1 = this.lmbDown;
    const ability2 = this.rmbDown || this.keys.has('Space');

    return {
      seq: this.seq,
      moveX,
      moveY,
      aimX,
      aimY,
      ability1,
      ability2,
    };
  }

  private bindEvents(): void {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', this.onKeyDown);
      window.addEventListener('keyup', this.onKeyUp);
      window.addEventListener('mouseup', this.onMouseUp);
      window.addEventListener('blur', this.onWindowBlur);
    }

    if (typeof this.canvas.addEventListener === 'function') {
      this.canvas.addEventListener('mousemove', this.onMouseMove);
      this.canvas.addEventListener('mousedown', this.onMouseDown);
      this.canvas.addEventListener('contextmenu', this.onContextMenu);
    }

    if (
      typeof document !== 'undefined' &&
      typeof document.addEventListener === 'function'
    ) {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }
  }
}
