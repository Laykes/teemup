import type { PlayerInput } from '../../shared/types.js';

export class InputManager {
  private readonly canvas: HTMLCanvasElement;
  private keys = new Set<string>();
  private mouseScreenX = 0;
  private mouseScreenY = 0;
  private lmbDown = false;
  private rmbDown = false;
  private seq = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.mouseScreenX = window.innerWidth / 2;
    this.mouseScreenY = window.innerHeight / 2;
    this.bindEvents();
  }

  public resetInputs(): void {
    this.keys.clear();
    this.lmbDown = false;
    this.rmbDown = false;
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

    const worldMouseX =
      cameraWorldX + (this.mouseScreenX - this.canvas.width / 2);
    const worldMouseY =
      cameraWorldY + (this.mouseScreenY - this.canvas.height / 2);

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
    window.addEventListener('keydown', (e) => {
      const activeTag = document.activeElement?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;
      this.keys.add(e.code);
      if (e.code === 'Space') {
        e.preventDefault();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    this.canvas.addEventListener('mousemove', (e) => {
      this.mouseScreenX = e.clientX;
      this.mouseScreenY = e.clientY;
    });

    this.canvas.addEventListener('mousedown', (e) => {
      if (e.button === 0) {
        this.lmbDown = true;
      } else if (e.button === 2) {
        this.rmbDown = true;
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) {
        this.lmbDown = false;
      } else if (e.button === 2) {
        this.rmbDown = false;
      }
    });

    // Suppress context menu on right-click on canvas
    this.canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    // Clear all held keys/buttons on window blur or visibility loss (no sticky inputs)
    window.addEventListener('blur', () => {
      this.resetInputs();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.resetInputs();
      }
    });
  }
}
