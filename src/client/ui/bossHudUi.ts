import { BOSS_CONFIG } from '../../shared/config.js';
import type { PlayerNetState, WorldBossState } from '../../shared/types.js';

export interface BossAwakeningMetrics {
  countdownSec: number;
  timeText: string;
  progress: number;
  avgLevel: number;
  avgLevelTrigger: number;
  hasAvgLevel: boolean;
  isUrgent: boolean;
}

/** Computes countdown formatting and combined time/level awakening progress for the pre-boss HUD meter. */
export function computeBossAwakeningMetrics(
  worldBoss: WorldBossState
): BossAwakeningMetrics {
  const countdownSec = Math.max(0, Math.ceil(worldBoss.countdown));
  const m = Math.floor(countdownSec / 60);
  const s = (countdownSec % 60).toString().padStart(2, '0');
  const timeText = `${m}:${s}`;

  const totalSec = Math.max(1, worldBoss.runTimerTotal ?? BOSS_CONFIG.runTimerSec);
  const timeProgress = Math.max(
    0,
    Math.min(1, 1 - worldBoss.countdown / totalSec)
  );

  const avgLevelTrigger = Math.max(
    1,
    worldBoss.avgLevelTrigger ?? BOSS_CONFIG.avgLevelTrigger
  );
  const hasAvgLevel = worldBoss.avgLevel !== undefined;
  const avgLevel = Math.max(0, worldBoss.avgLevel ?? 0);
  const levelProgress = hasAvgLevel
    ? Math.max(0, Math.min(1, avgLevel / avgLevelTrigger))
    : 0;

  const progress = Math.max(timeProgress, levelProgress);
  const isUrgent = progress >= 0.8 || countdownSec <= 60;

  return {
    countdownSec,
    timeText,
    progress,
    avgLevel,
    avgLevelTrigger,
    hasAvgLevel,
    isUrgent,
  };
}

export class BossHudUi {
  private readonly root: HTMLElement;

  private readonly farmingBanner: HTMLElement;
  private readonly farmingBossNameEl: HTMLElement;
  private readonly farmingTimerEl: HTMLElement;
  private readonly farmingMeterTrack: HTMLElement;
  private readonly farmingMeterFill: HTMLElement;
  private readonly farmingMeterTextEl: HTMLElement;

  private readonly incomingBanner: HTMLElement;
  private readonly incomingText: HTMLElement;

  private readonly bossFightEl: HTMLElement;
  private readonly bossNameEl: HTMLElement;
  private readonly bossPhaseEl: HTMLElement;
  private readonly bossEnrageEl: HTMLElement;
  private readonly hpBarFill: HTMLElement;
  private readonly phaseTick1El: HTMLElement;
  private readonly phaseTick2El: HTMLElement;
  private readonly hpTextEl: HTMLElement;
  private readonly shieldNoticeEl: HTMLElement;
  private readonly attackNoticeEl: HTMLElement;

  private readonly victoryBanner: HTMLElement;
  private readonly victoryTimerEl: HTMLElement;
  private readonly victoryStatsEl: HTMLElement;

  private readonly defeatBanner: HTMLElement;
  private readonly defeatTimerEl: HTMLElement;

  private activeBanner: HTMLElement | null = null;
  private lastSignature = '';

  constructor(container: HTMLElement) {
    this.root = document.createElement('div');
    this.root.id = 'boss-hud-root';
    this.root.className = 'ui-boss-hud';
    Object.assign(this.root.style, {
      position: 'absolute',
      top: '14px',
      left: '50%',
      transform: 'translateX(-50%)',
      pointerEvents: 'none',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      zIndex: '30',
      fontFamily: "'Inter', system-ui, sans-serif",
      userSelect: 'none',
    });

    // 0. Farming / Boss Awakening Meter & Timer
    this.farmingBanner = document.createElement('div');
    this.farmingBanner.id = 'boss-awakening-banner';
    Object.assign(this.farmingBanner.style, {
      display: 'none',
      flexDirection: 'column',
      width: '390px',
      padding: '6px 12px',
      background: 'rgba(10, 15, 28, 0.82)',
      border: '1px solid rgba(244, 63, 94, 0.42)',
      borderRadius: '8px',
      backdropFilter: 'blur(4px)',
      boxShadow: '0 4px 16px rgba(0, 0, 0, 0.45)',
    });

    const farmingHeaderRow = document.createElement('div');
    Object.assign(farmingHeaderRow.style, {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      width: '100%',
      marginBottom: '5px',
      fontSize: '11px',
      fontWeight: '800',
      textTransform: 'uppercase',
      letterSpacing: '0.7px',
    });

    this.farmingBossNameEl = document.createElement('div');
    this.farmingBossNameEl.style.color = '#fda4af';
    this.farmingBossNameEl.textContent = `☠ BOSS: ${BOSS_CONFIG.name}`;

    this.farmingTimerEl = document.createElement('div');
    Object.assign(this.farmingTimerEl.style, {
      color: '#e2e8f0',
      fontVariantNumeric: 'tabular-nums',
    });
    this.farmingTimerEl.textContent = 'AWAKENS IN 8:00';

    farmingHeaderRow.appendChild(this.farmingBossNameEl);
    farmingHeaderRow.appendChild(this.farmingTimerEl);
    this.farmingBanner.appendChild(farmingHeaderRow);

    this.farmingMeterTrack = document.createElement('div');
    Object.assign(this.farmingMeterTrack.style, {
      width: '100%',
      height: '14px',
      background: 'rgba(15, 23, 42, 0.92)',
      border: '1px solid rgba(190, 18, 60, 0.65)',
      borderRadius: '4px',
      position: 'relative',
      overflow: 'hidden',
    });

    this.farmingMeterFill = document.createElement('div');
    Object.assign(this.farmingMeterFill.style, {
      height: '100%',
      width: '0%',
      background: 'linear-gradient(90deg, #9f1239 0%, #f43f5e 65%, #f59e0b 100%)',
      transition: 'width 0.15s linear',
    });
    this.farmingMeterTrack.appendChild(this.farmingMeterFill);

    this.farmingMeterTextEl = document.createElement('div');
    Object.assign(this.farmingMeterTextEl.style, {
      position: 'absolute',
      inset: '0',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontSize: '10px',
      fontWeight: '800',
      color: '#ffffff',
      textShadow: '0 1px 2px rgba(0, 0, 0, 0.9)',
      letterSpacing: '0.4px',
      zIndex: '2',
    });
    this.farmingMeterTrack.appendChild(this.farmingMeterTextEl);
    this.farmingBanner.appendChild(this.farmingMeterTrack);
    this.root.appendChild(this.farmingBanner);

    // 1. Incoming Banner
    this.incomingBanner = document.createElement('div');
    Object.assign(this.incomingBanner.style, {
      display: 'none',
      padding: '10px 24px',
      background: 'rgba(20, 8, 12, 0.92)',
      border: '2px solid #f59e0b',
      borderRadius: '8px',
      boxShadow: '0 0 20px rgba(245, 158, 11, 0.45)',
      color: '#fbbf24',
      fontSize: '14px',
      fontWeight: '800',
      letterSpacing: '1px',
      textTransform: 'uppercase',
      textAlign: 'center',
    });
    this.incomingText = document.createElement('div');
    this.incomingBanner.appendChild(this.incomingText);
    this.root.appendChild(this.incomingBanner);

    // 2. Boss Fight Widget
    this.bossFightEl = document.createElement('div');
    Object.assign(this.bossFightEl.style, {
      display: 'none',
      flexDirection: 'column',
      alignItems: 'center',
      width: '520px',
    });

    const infoRow = document.createElement('div');
    Object.assign(infoRow.style, {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      width: '100%',
      marginBottom: '4px',
      fontSize: '11px',
      fontWeight: '700',
      textTransform: 'uppercase',
      letterSpacing: '0.8px',
    });

    this.bossNameEl = document.createElement('div');
    this.bossNameEl.style.color = '#fda4af';
    this.bossNameEl.textContent = 'OMEGA CORE';

    this.bossPhaseEl = document.createElement('div');
    this.bossPhaseEl.style.color = '#e2e8f0';
    this.bossPhaseEl.textContent = 'PHASE 1';

    this.bossEnrageEl = document.createElement('div');
    this.bossEnrageEl.style.color = '#f87171';
    this.bossEnrageEl.textContent = 'ENRAGE IN 6:00';

    infoRow.appendChild(this.bossNameEl);
    infoRow.appendChild(this.bossPhaseEl);
    infoRow.appendChild(this.bossEnrageEl);
    this.bossFightEl.appendChild(infoRow);

    const hpTrack = document.createElement('div');
    Object.assign(hpTrack.style, {
      width: '100%',
      height: '18px',
      background: 'rgba(15, 23, 42, 0.92)',
      border: '1.5px solid #be123c',
      borderRadius: '4px',
      position: 'relative',
      overflow: 'hidden',
      boxShadow: '0 0 16px rgba(190, 18, 60, 0.35)',
    });

    this.hpBarFill = document.createElement('div');
    Object.assign(this.hpBarFill.style, {
      height: '100%',
      width: '100%',
      background: 'linear-gradient(90deg, #be123c, #ff2a55)',
      transition: 'width 0.1s linear',
    });
    hpTrack.appendChild(this.hpBarFill);

    const tick65 = document.createElement('div');
    Object.assign(tick65.style, {
      position: 'absolute',
      left: '65%',
      top: '0',
      bottom: '0',
      width: '2px',
      background: '#fbbf24',
      zIndex: '2',
      opacity: '0.85',
    });
    this.phaseTick1El = tick65;
    hpTrack.appendChild(tick65);

    const tick30 = document.createElement('div');
    Object.assign(tick30.style, {
      position: 'absolute',
      left: '30%',
      top: '0',
      bottom: '0',
      width: '2px',
      background: '#fbbf24',
      zIndex: '2',
      opacity: '0.85',
    });
    this.phaseTick2El = tick30;
    hpTrack.appendChild(tick30);

    this.hpTextEl = document.createElement('div');
    Object.assign(this.hpTextEl.style, {
      position: 'absolute',
      inset: '0',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontSize: '11px',
      fontWeight: '800',
      color: '#ffffff',
      textShadow: '0 1px 3px rgba(0, 0, 0, 0.85)',
      zIndex: '3',
    });
    hpTrack.appendChild(this.hpTextEl);
    this.bossFightEl.appendChild(hpTrack);

    const noticesRow = document.createElement('div');
    Object.assign(noticesRow.style, {
      display: 'flex',
      gap: '12px',
      marginTop: '5px',
      fontSize: '11px',
      fontWeight: '700',
    });

    this.shieldNoticeEl = document.createElement('div');
    Object.assign(this.shieldNoticeEl.style, {
      display: 'none',
      color: '#38bdf8',
      textShadow: '0 0 8px rgba(56, 189, 248, 0.6)',
    });
    noticesRow.appendChild(this.shieldNoticeEl);

    this.attackNoticeEl = document.createElement('div');
    Object.assign(this.attackNoticeEl.style, {
      display: 'none',
      color: '#fbbf24',
      textShadow: '0 0 8px rgba(251, 191, 36, 0.6)',
    });
    noticesRow.appendChild(this.attackNoticeEl);

    this.bossFightEl.appendChild(noticesRow);
    this.root.appendChild(this.bossFightEl);

    // 3. Victory Banner
    this.victoryBanner = document.createElement('div');
    Object.assign(this.victoryBanner.style, {
      display: 'none',
      padding: '12px 28px',
      background: 'rgba(6, 24, 18, 0.94)',
      border: '2px solid #10b981',
      borderRadius: '8px',
      boxShadow: '0 0 24px rgba(16, 185, 129, 0.5)',
      color: '#34d399',
      textAlign: 'center',
    });
    this.victoryTimerEl = document.createElement('div');
    Object.assign(this.victoryTimerEl.style, {
      fontSize: '15px',
      fontWeight: '800',
      letterSpacing: '1px',
      textTransform: 'uppercase',
    });
    this.victoryStatsEl = document.createElement('div');
    Object.assign(this.victoryStatsEl.style, {
      fontSize: '12px',
      fontWeight: '600',
      color: '#a7f3d0',
      marginTop: '4px',
    });
    this.victoryBanner.appendChild(this.victoryTimerEl);
    this.victoryBanner.appendChild(this.victoryStatsEl);
    this.root.appendChild(this.victoryBanner);

    // 4. Defeat Banner
    this.defeatBanner = document.createElement('div');
    Object.assign(this.defeatBanner.style, {
      display: 'none',
      padding: '12px 28px',
      background: 'rgba(26, 6, 10, 0.94)',
      border: '2px solid #ef4444',
      borderRadius: '8px',
      boxShadow: '0 0 24px rgba(239, 68, 68, 0.5)',
      color: '#f87171',
      fontSize: '15px',
      fontWeight: '800',
      letterSpacing: '1px',
      textTransform: 'uppercase',
      textAlign: 'center',
    });
    this.defeatTimerEl = document.createElement('div');
    this.defeatBanner.appendChild(this.defeatTimerEl);
    this.root.appendChild(this.defeatBanner);

    container.appendChild(this.root);
  }

  public show(): void {
    this.root.style.display = 'flex';
  }

  public hide(): void {
    this.root.style.display = 'none';
    this.lastSignature = '';
  }

  private showOnlyBanner(
    active: HTMLElement | null,
    displayMode: 'block' | 'flex' = 'block'
  ): void {
    if (this.activeBanner === active) {
      if (active && active.style.display !== displayMode) {
        active.style.display = displayMode;
      }
      return;
    }
    if (this.activeBanner) {
      this.activeBanner.style.display = 'none';
    }
    if (active) {
      active.style.display = displayMode;
    }
    this.activeBanner = active;
  }

  public update(
    worldBoss: WorldBossState | null | undefined,
    self: PlayerNetState | null
  ): void {
    if (!worldBoss) {
      if (this.lastSignature !== 'none') {
        this.showOnlyBanner(null);
        this.lastSignature = 'none';
      }
      return;
    }

    if (worldBoss.runPhase === 'FARMING') {
      const metrics = computeBossAwakeningMetrics(worldBoss);
      const progressStr = (metrics.progress * 100).toFixed(1);
      const avgLvlStr = metrics.hasAvgLevel
        ? `${metrics.avgLevel.toFixed(1)}/${metrics.avgLevelTrigger}`
        : `${Math.round(metrics.progress * 100)}`;
      const sig = `FARMING|${worldBoss.name}|${metrics.timeText}|${metrics.isUrgent ? 1 : 0}|${progressStr}|${avgLvlStr}`;
      if (sig === this.lastSignature) return;
      this.lastSignature = sig;

      this.showOnlyBanner(this.farmingBanner, 'flex');
      this.farmingBossNameEl.textContent = `☠ BOSS: ${worldBoss.name}`;
      this.farmingTimerEl.textContent = `AWAKENS IN ${metrics.timeText}`;
      this.farmingTimerEl.style.color = metrics.isUrgent ? '#fbbf24' : '#e2e8f0';
      this.farmingBanner.style.borderColor = metrics.isUrgent
        ? 'rgba(245, 158, 11, 0.7)'
        : 'rgba(244, 63, 94, 0.42)';
      this.farmingMeterFill.style.width = `${progressStr}%`;
      this.farmingMeterTextEl.textContent = metrics.hasAvgLevel
        ? `AVG LVL ${metrics.avgLevel.toFixed(1)} / ${metrics.avgLevelTrigger}  •  CENTER CRATER`
        : `CENTER CRATER  •  ${Math.round(metrics.progress * 100)}%`;
      return;
    }

    if (worldBoss.runPhase === 'BOSS_INCOMING') {
      const secs = Math.ceil(worldBoss.countdown);
      const subtitlePart = worldBoss.subtitle ? ` — ${worldBoss.subtitle}` : '';
      const sig = `INCOMING|${worldBoss.name}|${worldBoss.subtitle ?? ''}|${secs}`;
      if (sig === this.lastSignature) return;
      this.lastSignature = sig;

      this.showOnlyBanner(this.incomingBanner, 'block');
      this.incomingText.textContent = `⚠ ${worldBoss.name}${subtitlePart} AWAKENS IN ${secs}S — CENTER CRATER`;
      return;
    }

    if (worldBoss.runPhase === 'BOSS_FIGHT') {
      const enrageSec = Math.max(0, Math.ceil(worldBoss.countdown));
      const maxHp = Math.max(1, worldBoss.maxHp);
      const ratio = Math.max(0, Math.min(1, worldBoss.hp / maxHp));
      const ratioPct = (ratio * 100).toFixed(1);
      const thresholds = worldBoss.phaseThresholds ?? BOSS_CONFIG.phaseThresholds;
      const t1 = Math.max(0, Math.min(100, Math.round((thresholds[0] ?? 0.65) * 100)));
      const t2 = Math.max(0, Math.min(100, Math.round((thresholds[1] ?? 0.3) * 100)));
      const sig = `FIGHT|${worldBoss.name}|${worldBoss.bossPhase}|${t1}|${t2}|${enrageSec}|${worldBoss.hp}|${worldBoss.maxHp}|${worldBoss.shieldActive ? 1 : 0}|${worldBoss.activePylonCount ?? 0}|${worldBoss.currentAttack ?? ''}|${worldBoss.mechanicHint ?? ''}`;
      if (sig === this.lastSignature) return;
      this.lastSignature = sig;

      this.showOnlyBanner(this.bossFightEl, 'flex');

      this.bossNameEl.textContent = worldBoss.name;
      this.bossPhaseEl.textContent = `PHASE ${worldBoss.bossPhase}`;

      const m = Math.floor(enrageSec / 60);
      const s = (enrageSec % 60).toString().padStart(2, '0');
      this.bossEnrageEl.textContent = `ENRAGE IN ${m}:${s}`;

      this.hpBarFill.style.width = `${ratioPct}%`;
      this.phaseTick1El.style.left = `${t1}%`;
      this.phaseTick2El.style.left = `${t2}%`;
      this.hpTextEl.textContent = `${worldBoss.hp} / ${worldBoss.maxHp} (${Math.round(ratio * 100)}%)`;

      if (worldBoss.shieldActive) {
        this.shieldNoticeEl.style.display = 'block';
        this.shieldNoticeEl.textContent = `🛡 SHIELD ACTIVE - DESTROY PYLONS (${worldBoss.activePylonCount ?? 0})`;
      } else {
        this.shieldNoticeEl.style.display = 'none';
      }

      if (worldBoss.currentAttack) {
        this.attackNoticeEl.style.display = 'block';
        this.attackNoticeEl.textContent = worldBoss.mechanicHint
          ? `⚡ ${worldBoss.currentAttack} — ${worldBoss.mechanicHint}`
          : `⚡ ${worldBoss.currentAttack}`;
      } else if (worldBoss.mechanicHint) {
        this.attackNoticeEl.style.display = 'block';
        this.attackNoticeEl.textContent = `⚠ ${worldBoss.mechanicHint}`;
      } else {
        this.attackNoticeEl.style.display = 'none';
      }
      return;
    }

    if (worldBoss.runPhase === 'VICTORY_COLLAPSE') {
      const secs = Math.ceil(worldBoss.countdown);
      const tokens = self?.sessionBossTokensEarned ?? 0;
      const crowns = self?.crowns ?? 0;
      const globalXp = self?.sessionGlobalXpEarned ?? 0;
      const sig = `VICTORY|${secs}|${tokens}|${crowns}|${globalXp}`;
      if (sig === this.lastSignature) return;
      this.lastSignature = sig;

      this.showOnlyBanner(this.victoryBanner, 'block');
      this.victoryTimerEl.textContent = `WORLD COLLAPSE IN ${secs}s – VICTORY FRENZY!`;
      const globalXpPart = globalXp > 0 ? `  |  Global XP: +${globalXp}` : '';
      this.victoryStatsEl.textContent = `Boss Tokens: +${tokens}  |  Crowns: ${crowns}${globalXpPart}`;
      return;
    }

    if (worldBoss.runPhase === 'DEFEAT_COLLAPSE') {
      const secs = Math.ceil(worldBoss.countdown);
      const sig = `DEFEAT|${secs}`;
      if (sig === this.lastSignature) return;
      this.lastSignature = sig;

      this.showOnlyBanner(this.defeatBanner, 'block');
      this.defeatTimerEl.textContent = `WORLD COLLAPSE IN ${secs}s – ENRAGE DEFEAT`;
      return;
    }
  }

  public destroy(): void {
    this.hide();
    if (typeof this.root.remove === 'function') {
      this.root.remove();
    }
  }
}

