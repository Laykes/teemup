import { MICRO_EVENT_META } from '../../../shared/config.js';
import type {
  MicroEventNetState,
  PlayerNetState,
} from '../../../shared/types.js';

export class MicroEventHudWidget {
  private readonly panelEl: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly timerEl: HTMLElement;
  private readonly progressFillEl: HTMLElement;
  private readonly progressTextEl: HTMLElement;
  private readonly metaEl: HTMLElement;
  private lastSignature = '';

  constructor(parent: HTMLElement) {
    this.panelEl = document.createElement('div');
    this.panelEl.id = 'micro-event-panel';
    Object.assign(this.panelEl.style, {
      display: 'none',
      flexDirection: 'column',
      gap: '5px',
      width: '216px',
      padding: '8px 10px',
      background: 'rgba(10, 15, 28, 0.88)',
      border: '1.5px solid #22d3ee',
      borderRadius: '10px',
      backdropFilter: 'blur(6px)',
      boxShadow:
        '0 0 18px rgba(34, 211, 238, 0.28), 0 4px 16px rgba(0, 0, 0, 0.5)',
    });

    const microHeaderRow = document.createElement('div');
    Object.assign(microHeaderRow.style, {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: '6px',
    });

    this.titleEl = document.createElement('span');
    this.titleEl.id = 'micro-event-title';
    Object.assign(this.titleEl.style, {
      fontSize: '11px',
      fontWeight: '900',
      letterSpacing: '0.06em',
      color: '#22d3ee',
      textTransform: 'uppercase',
    });

    this.timerEl = document.createElement('span');
    this.timerEl.id = 'micro-event-timer';
    Object.assign(this.timerEl.style, {
      fontSize: '11px',
      fontWeight: '900',
      color: '#fde047',
      fontVariantNumeric: 'tabular-nums',
    });

    microHeaderRow.appendChild(this.titleEl);
    microHeaderRow.appendChild(this.timerEl);
    this.panelEl.appendChild(microHeaderRow);

    const microTrack = document.createElement('div');
    Object.assign(microTrack.style, {
      position: 'relative',
      width: '100%',
      height: '13px',
      background: 'rgba(15, 23, 42, 0.92)',
      borderRadius: '4px',
      border: '1px solid rgba(71, 85, 105, 0.75)',
      overflow: 'hidden',
    });

    this.progressFillEl = document.createElement('div');
    Object.assign(this.progressFillEl.style, {
      position: 'absolute',
      top: '0',
      left: '0',
      bottom: '0',
      width: '0%',
      background: 'linear-gradient(90deg, #06b6d4 0%, #fbbf24 100%)',
      transition: 'width 0.08s linear',
    });
    microTrack.appendChild(this.progressFillEl);

    this.progressTextEl = document.createElement('div');
    this.progressTextEl.id = 'micro-event-status';
    Object.assign(this.progressTextEl.style, {
      position: 'absolute',
      inset: '0',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontSize: '9px',
      fontWeight: '800',
      letterSpacing: '0.04em',
      color: '#ffffff',
      textShadow: '0 1px 2px rgba(0, 0, 0, 0.95)',
    });
    microTrack.appendChild(this.progressTextEl);
    this.panelEl.appendChild(microTrack);

    this.metaEl = document.createElement('div');
    this.metaEl.id = 'micro-event-meta';
    Object.assign(this.metaEl.style, {
      fontSize: '10px',
      fontWeight: '700',
      color: '#cbd5e1',
      lineHeight: '1.25',
    });
    this.panelEl.appendChild(this.metaEl);

    parent.appendChild(this.panelEl);
  }

  public update(
    microEvent: MicroEventNetState | null,
    self: PlayerNetState | null
  ): void {
    if (!microEvent) {
      if (this.lastSignature !== 'none') {
        this.panelEl.style.display = 'none';
        this.lastSignature = 'none';
      }
      return;
    }

    const dist =
      self && !self.dead
        ? Math.round(Math.hypot(microEvent.x - self.x, microEvent.y - self.y))
        : null;
    const sig = [
      microEvent.id,
      microEvent.phase,
      microEvent.remaining.toFixed(1),
      Math.round(microEvent.progress * 100),
      microEvent.killsCount ?? '',
      microEvent.playersInside ?? '',
      microEvent.holdRemaining?.toFixed(1) ?? '',
      microEvent.targetHp ?? '',
      dist !== null ? Math.round(dist / 25) : '',
    ].join('|');

    if (sig === this.lastSignature) return;
    this.lastSignature = sig;

    const meta = MICRO_EVENT_META[microEvent.kind];
    const isCompleted = microEvent.phase === 'COMPLETED';
    const isFailed = microEvent.phase === 'FAILED';
    const accent = isCompleted
      ? '#fde047'
      : isFailed
        ? '#94a3b8'
        : meta.color;

    this.panelEl.style.display = 'flex';
    this.panelEl.style.borderColor = accent;
    this.panelEl.style.boxShadow = isFailed
      ? '0 4px 14px rgba(0, 0, 0, 0.45)'
      : `0 0 18px ${accent}44, 0 4px 16px rgba(0, 0, 0, 0.55)`;

    this.titleEl.textContent = `${meta.icon} ${microEvent.title}`;
    this.titleEl.style.color = accent;

    if (isCompleted) {
      this.timerEl.textContent = 'CLEARED!';
      this.timerEl.style.color = '#fde047';
      this.progressFillEl.style.width = '100%';
      this.progressFillEl.style.background =
        'linear-gradient(90deg, #10b981 0%, #fde047 100%)';
      this.progressTextEl.textContent = 'EVENT COMPLETE';
      this.metaEl.textContent = microEvent.rewardText ?? microEvent.subtitle;
      this.metaEl.style.color = '#fef08a';
      return;
    }

    if (isFailed) {
      this.timerEl.textContent = 'ENDED';
      this.timerEl.style.color = '#94a3b8';
      this.progressFillEl.style.width = '0%';
      this.progressTextEl.textContent = 'MISSED';
      this.metaEl.textContent = microEvent.rewardText ?? microEvent.subtitle;
      this.metaEl.style.color = '#94a3b8';
      return;
    }

    this.timerEl.textContent = `${microEvent.remaining.toFixed(1)}s`;
    this.timerEl.style.color =
      microEvent.remaining <= 5 ? '#ff2a55' : '#fde047';

    const distTag = dist !== null ? ` • ${dist}m` : '';

    if (microEvent.kind === 'RIFT_RUNNER') {
      const hpPct =
        microEvent.targetMaxHp && microEvent.targetMaxHp > 0
          ? Math.max(
              0,
              Math.min(
                100,
                ((microEvent.targetHp ?? 0) / microEvent.targetMaxHp) * 100
              )
            )
          : 100;
      this.progressFillEl.style.width = `${hpPct.toFixed(1)}%`;
      this.progressFillEl.style.background =
        'linear-gradient(90deg, #06b6d4 0%, #fbbf24 100%)';
      this.progressTextEl.textContent = `HP ${microEvent.targetHp ?? 0} / ${microEvent.targetMaxHp ?? 0}`;
      this.metaEl.textContent = `XP Fountain + Free Perk${distTag}`;
      this.metaEl.style.color = '#bae6fd';
    } else if (microEvent.kind === 'SWARM_FRENZY') {
      const remainPct =
        microEvent.duration > 0
          ? Math.max(
              0,
              Math.min(100, (microEvent.remaining / microEvent.duration) * 100)
            )
          : 0;
      this.progressFillEl.style.width = `${remainPct.toFixed(1)}%`;
      this.progressFillEl.style.background =
        'linear-gradient(90deg, #f59e0b 0%, #e879f9 100%)';
      this.progressTextEl.textContent = `${microEvent.xpMultiplier ?? 2}× XP • ${microEvent.killsCount ?? 0} SLAIN`;
      this.metaEl.textContent = `AoE Swarm Waves${distTag}`;
      this.metaEl.style.color = '#fde68a';
    } else {
      const pct = Math.max(0, Math.min(100, microEvent.progress * 100));
      const inside = microEvent.playersInside ?? 0;
      const holdLeft = (microEvent.holdRemaining ?? 0).toFixed(1);
      this.progressFillEl.style.width = `${pct.toFixed(1)}%`;
      this.progressFillEl.style.background =
        'linear-gradient(90deg, #00ff88 0%, #38bdf8 100%)';
      this.progressTextEl.textContent =
        inside > 0
          ? `HOLD ${holdLeft}s • ${inside} INSIDE`
          : `ENTER RING (${holdLeft}s)`;
      this.metaEl.textContent = `Team Buff + Epic Perk${distTag}`;
      this.metaEl.style.color = '#bbf7d0';
    }
  }
}
