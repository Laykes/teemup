import type {
  ActiveStatusEffectNetState,
  PlayerNetState,
  StatusEffectType,
} from '../../../shared/types.js';

const EFFECT_DISPLAY_ORDER: Record<StatusEffectType, number> = {
  OVERCHARGE: 0,
  HASTE: 1,
  CDR: 2,
  SHIELD: 3,
  SLOW: 4,
  MARK: 5,
  TAUNT: 6,
  STUN: 7,
};

const EFFECT_STYLES: Record<
  string,
  { border: string; color: string; icon: string }
> = {
  OVERCHARGE: { border: '#00ff88', color: '#00ff88', icon: '⚡' },
  HASTE: { border: '#4ade80', color: '#86efac', icon: '»' },
  CDR: { border: '#bef264', color: '#ecfccb', icon: '⏱' },
  SHIELD: { border: '#00a8ff', color: '#bae6fd', icon: '🛡' },
  SLOW: { border: '#22d3ee', color: '#67e8f9', icon: '❄' },
  MARK: { border: '#bf5af2', color: '#e9d5ff', icon: '⌖' },
  TAUNT: { border: '#f43f5e', color: '#fda4af', icon: '⚔' },
  STUN: { border: '#f59e0b', color: '#fde047', icon: '★' },
};

/** Orders temporary combat buffs (Overcharge, Haste, CDR) consistently before debuffs. */
export function sortDisplayEffects(
  effects: readonly ActiveStatusEffectNetState[]
): ActiveStatusEffectNetState[] {
  return [...effects].sort(
    (a, b) =>
      (EFFECT_DISPLAY_ORDER[a.type] ?? 99) -
      (EFFECT_DISPLAY_ORDER[b.type] ?? 99)
  );
}

/** Computes viewport-clamped screen coordinates directly beneath the local player orb. */
export function computePlayerBuffBarPosition(
  self: Pick<PlayerNetState, 'x' | 'y' | 'radius'>,
  camera?: { x: number; y: number } | null,
  viewport?: { width: number; height: number } | null
): { left: number; top: number } {
  const viewW =
    viewport?.width ??
    (typeof window !== 'undefined' ? window.innerWidth : 1280);
  const viewH =
    viewport?.height ??
    (typeof window !== 'undefined' ? window.innerHeight : 720);
  const camX = camera?.x ?? self.x;
  const camY = camera?.y ?? self.y;
  const rawLeft = viewW / 2 + (self.x - camX);
  const rawTop = viewH / 2 + (self.y - camY) + self.radius + 24;
  const minLeft = Math.min(90, viewW / 2);
  const maxLeft = Math.max(minLeft, viewW - minLeft);
  const minTop = Math.min(80, viewH / 2);
  const maxTop = Math.max(minTop, viewH - 210);
  return {
    left: Math.max(minLeft, Math.min(maxLeft, rawLeft)),
    top: Math.max(minTop, Math.min(maxTop, rawTop)),
  };
}

interface EffectBadgeEntry {
  el: HTMLElement;
  lastText: string;
}

export class PlayerEffectsBar {
  private readonly container: HTMLElement;
  private readonly badgesByKey = new Map<string, EffectBadgeEntry>();
  private orderedKeys: string[] = [];
  private visible = false;
  private lastSignature = '';
  private lastLeft = '';
  private lastTop = '';

  constructor(parent: HTMLElement) {
    this.container = document.createElement('div');
    this.container.id = 'player-effects-bar';
    Object.assign(this.container.style, {
      position: 'absolute',
      left: '50%',
      top: '50%',
      transform: 'translateX(-50%)',
      display: 'none',
      flexWrap: 'wrap',
      justifyContent: 'center',
      gap: '5px',
      maxWidth: '340px',
      pointerEvents: 'none',
      zIndex: '30',
    });
    parent.appendChild(this.container);
  }

  public hide(): void {
    if (this.visible) {
      this.container.style.display = 'none';
      this.visible = false;
    }
    this.lastLeft = '';
    this.lastTop = '';
    if (this.badgesByKey.size > 0 || this.lastSignature !== '') {
      this.removeAllBadges();
      this.lastSignature = '';
    }
  }

  public update(
    self: PlayerNetState | null,
    camera?: { x: number; y: number } | null,
    viewport?: { width: number; height: number } | null
  ): void {
    if (!self || self.dead || !self.effects || self.effects.length === 0) {
      this.hide();
      return;
    }

    const pos = computePlayerBuffBarPosition(self, camera, viewport);
    const nextLeft = `${pos.left.toFixed(1)}px`;
    const nextTop = `${pos.top.toFixed(1)}px`;
    if (nextLeft !== this.lastLeft) {
      this.container.style.left = nextLeft;
      this.lastLeft = nextLeft;
    }
    if (nextTop !== this.lastTop) {
      this.container.style.top = nextTop;
      this.lastTop = nextTop;
    }
    if (!this.visible) {
      this.container.style.display = 'flex';
      this.visible = true;
    }

    const ordered = sortDisplayEffects(self.effects);
    const sig = ordered
      .map((eff) => `${eff.type}:${eff.stacks}:${eff.remaining.toFixed(1)}`)
      .join('|');
    if (sig === this.lastSignature) {
      return;
    }
    this.lastSignature = sig;

    const seenCounts = new Map<string, number>();
    const nextKeys: string[] = [];
    const activeKeySet = new Set<string>();
    const newlyCreatedKeys = new Set<string>();

    for (const eff of ordered) {
      const occ = seenCounts.get(eff.type) ?? 0;
      seenCounts.set(eff.type, occ + 1);
      const key = occ === 0 ? eff.type : `${eff.type}#${occ}`;
      nextKeys.push(key);
      activeKeySet.add(key);

      const style = EFFECT_STYLES[eff.type] ?? {
        border: '#00a8ff',
        color: '#a0e0ff',
        icon: '•',
      };
      const stackText = eff.stacks > 1 ? ` x${eff.stacks}` : '';
      const nextText = `${style.icon} ${eff.type}${stackText} (${eff.remaining.toFixed(1)}s)`;

      const existing = this.badgesByKey.get(key);
      if (existing) {
        if (existing.lastText !== nextText) {
          existing.el.textContent = nextText;
          existing.lastText = nextText;
        }
      } else {
        const badge = document.createElement('span');
        badge.className = 'ui-hud-effect-badge';
        badge.textContent = nextText;
        Object.assign(badge.style, {
          fontSize: '10px',
          fontWeight: '800',
          padding: '2px 7px',
          borderRadius: '5px',
          background: 'rgba(7, 10, 18, 0.84)',
          border: `1px solid ${style.border}`,
          color: style.color,
          boxShadow: `0 2px 8px rgba(0, 0, 0, 0.65), 0 0 8px ${style.border}33`,
          whiteSpace: 'nowrap',
          fontVariantNumeric: 'tabular-nums',
        });
        this.badgesByKey.set(key, { el: badge, lastText: nextText });
        newlyCreatedKeys.add(key);
      }
    }

    // Fast path: exact same keys in the exact same order -> in-place text updates only
    const orderUnchanged =
      nextKeys.length === this.orderedKeys.length &&
      nextKeys.every((k, i) => k === this.orderedKeys[i]);

    if (orderUnchanged) {
      return;
    }

    // Remove expired keys from map & DOM
    const canRemoveDirectly =
      typeof this.container.removeChild === 'function';
    let removedAny = false;
    for (const [key, entry] of this.badgesByKey.entries()) {
      if (!activeKeySet.has(key)) {
        this.badgesByKey.delete(key);
        removedAny = true;
        if (typeof entry.el.remove === 'function') {
          entry.el.remove();
        } else if (canRemoveDirectly) {
          this.container.removeChild(entry.el);
        }
      }
    }

    // Check if new keys are simply appended at the end and nothing was reordered/removed without DOM remove
    const isPureAppend =
      !removedAny &&
      this.orderedKeys.every((k, i) => nextKeys[i] === k);

    if (isPureAppend) {
      for (let i = this.orderedKeys.length; i < nextKeys.length; i++) {
        const entry = this.badgesByKey.get(nextKeys[i]);
        if (entry) {
          this.container.appendChild(entry.el);
        }
      }
    } else if (typeof this.container.insertBefore === 'function') {
      // Real DOM: reorder/insert existing nodes cleanly without destroying them
      for (let i = 0; i < nextKeys.length; i++) {
        const entry = this.badgesByKey.get(nextKeys[i]);
        if (!entry) continue;
        const currentChild = this.container.children[i] as
          | HTMLElement
          | undefined;
        if (currentChild !== entry.el) {
          this.container.insertBefore(entry.el, currentChild ?? null);
        }
      }
    } else {
      // Minimal test DOM fallback: clear list & re-append existing cached badge nodes
      this.container.innerHTML = '';
      for (const key of nextKeys) {
        const entry = this.badgesByKey.get(key);
        if (entry) {
          this.container.appendChild(entry.el);
        }
      }
    }

    // Ensure newly created nodes are attached even if loop above skipped
    void newlyCreatedKeys;
    this.orderedKeys = nextKeys;
  }

  private removeAllBadges(): void {
    this.badgesByKey.clear();
    this.orderedKeys = [];
    if (typeof this.container.replaceChildren === 'function') {
      this.container.replaceChildren();
    } else {
      this.container.innerHTML = '';
    }
  }
}
