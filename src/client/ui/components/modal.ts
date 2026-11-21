export type ModalSize = 'sm' | 'md' | 'lg' | 'xl';
export type StatusTone = 'error' | 'success' | 'info' | 'warning';

export interface BaseModalOptions {
  container: HTMLElement;
  id?: string;
  size?: ModalSize;
  onClose?: () => void;
}

export class BaseModal {
  private readonly backdrop: HTMLElement;
  private readonly card: HTMLElement;
  private readonly onCloseCallback?: () => void;
  private readonly onKeydown: (e: KeyboardEvent) => void;
  private openState = false;

  constructor(options: BaseModalOptions) {
    this.onCloseCallback = options.onClose;

    this.backdrop = document.createElement('div');
    if (options.id) {
      this.backdrop.id = options.id;
    }
    this.backdrop.className = 'ui-modal-backdrop';
    this.backdrop.style.display = 'none';

    this.card = document.createElement('div');
    const size = options.size ?? 'md';
    this.card.className = `ui-modal-card ui-modal-card--${size}`;

    this.backdrop.appendChild(this.card);
    options.container.appendChild(this.backdrop);

    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) {
        this.close();
      }
    });

    this.onKeydown = (e: KeyboardEvent) => {
      if (this.openState && e.key === 'Escape') {
        e.preventDefault();
        this.close();
      }
    };
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', this.onKeydown);
    }
  }

  public getBackdrop(): HTMLElement {
    return this.backdrop;
  }

  public getCard(): HTMLElement {
    return this.card;
  }

  public createCloseButton(): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ui-modal-close';
    btn.textContent = '✕';
    btn.setAttribute?.('aria-label', 'Close');
    btn.addEventListener('click', () => this.close());
    return btn;
  }

  public open(): void {
    this.openState = true;
    this.backdrop.style.display = 'flex';
  }

  public close(): void {
    if (!this.openState && this.backdrop.style.display === 'none') {
      return;
    }
    this.openState = false;
    this.backdrop.style.display = 'none';
    this.onCloseCallback?.();
  }

  public isOpen(): boolean {
    return this.openState;
  }

  public destroy(): void {
    if (
      typeof window !== 'undefined' &&
      typeof window.removeEventListener === 'function'
    ) {
      window.removeEventListener('keydown', this.onKeydown);
    }
    if (typeof this.backdrop.remove === 'function') {
      this.backdrop.remove();
    }
  }
}

const TONE_COLOR: Record<StatusTone, string> = {
  error: '#f87171',
  success: '#34d399',
  info: '#38bdf8',
  warning: '#facc15',
};

export class StatusBanner {
  public readonly el: HTMLElement;

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'ui-status-banner ui-status-banner--error';
  }

  public setMessage(text: string, tone: StatusTone = 'error'): void {
    this.el.className = `ui-status-banner ui-status-banner--${tone}`;
    this.el.style.color = TONE_COLOR[tone];
    this.el.textContent = text;
  }

  public clear(): void {
    this.el.textContent = '';
  }
}
