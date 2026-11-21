import {
  getFlowBonuses,
  getRoleColor,
  TRINITY_ROLES,
} from '../../../shared/config.js';
import type { PlayerNetState, Role } from '../../../shared/types.js';

export class FlowHudWidget {
  private readonly panelEl: HTMLElement;
  private readonly tierBadgeEl: HTMLElement;
  private readonly chainCountEl: HTMLElement;
  private readonly bonusEl: HTMLElement;
  private readonly meterFillEl: HTMLElement;
  private readonly meterLabelEl: HTMLElement;
  private readonly timerFillEl: HTMLElement;
  private readonly trinityPips: Record<Role, HTMLElement>;
  private readonly trinityStatusEl: HTMLElement;
  private lastSignature = '';

  constructor(parent: HTMLElement) {
    this.panelEl = document.createElement('div');
    this.panelEl.id = 'flow-hud-panel';
    Object.assign(this.panelEl.style, {
      position: 'absolute',
      top: '16px',
      left: '16px',
      width: '238px',
      padding: '10px 12px',
      background: 'rgba(10, 15, 28, 0.8)',
      border: '1px solid rgba(51, 65, 85, 0.6)',
      borderRadius: '10px',
      backdropFilter: 'blur(6px)',
      boxShadow: '0 4px 16px rgba(0, 0, 0, 0.45)',
      display: 'flex',
      flexDirection: 'column',
      gap: '6px',
      opacity: '0.62',
      transition:
        'opacity 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease',
      zIndex: '25',
    });

    const flowHeaderRow = document.createElement('div');
    Object.assign(flowHeaderRow.style, {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: '8px',
    });

    this.tierBadgeEl = document.createElement('span');
    this.tierBadgeEl.id = 'flow-tier-badge';
    this.tierBadgeEl.textContent = 'TRINITY FLOW';
    Object.assign(this.tierBadgeEl.style, {
      fontSize: '12px',
      fontWeight: '900',
      letterSpacing: '0.07em',
      color: '#94a3b8',
    });

    this.chainCountEl = document.createElement('span');
    this.chainCountEl.id = 'flow-chain-count';
    this.chainCountEl.textContent = 'CHAIN 0';
    Object.assign(this.chainCountEl.style, {
      fontSize: '11px',
      fontWeight: '800',
      color: '#cbd5e1',
      fontVariantNumeric: 'tabular-nums',
    });

    flowHeaderRow.appendChild(this.tierBadgeEl);
    flowHeaderRow.appendChild(this.chainCountEl);
    this.panelEl.appendChild(flowHeaderRow);

    const meterTrack = document.createElement('div');
    Object.assign(meterTrack.style, {
      position: 'relative',
      width: '100%',
      height: '14px',
      background: 'rgba(15, 23, 42, 0.92)',
      borderRadius: '5px',
      border: '1px solid rgba(51, 65, 85, 0.75)',
      overflow: 'hidden',
    });

    this.meterFillEl = document.createElement('div');
    Object.assign(this.meterFillEl.style, {
      position: 'absolute',
      top: '0',
      left: '0',
      bottom: '0',
      width: '0%',
      background: 'linear-gradient(90deg, #0ea5e9 0%, #38bdf8 100%)',
      transition: 'width 0.08s linear',
    });
    meterTrack.appendChild(this.meterFillEl);

    this.meterLabelEl = document.createElement('div');
    this.meterLabelEl.textContent = 'OVERDRIVE 0%';
    Object.assign(this.meterLabelEl.style, {
      position: 'absolute',
      inset: '0',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontSize: '9px',
      fontWeight: '800',
      letterSpacing: '0.06em',
      color: '#f8fafc',
      textShadow: '0 1px 2px rgba(0, 0, 0, 0.95)',
    });
    meterTrack.appendChild(this.meterLabelEl);
    this.panelEl.appendChild(meterTrack);

    const timerTrack = document.createElement('div');
    Object.assign(timerTrack.style, {
      width: '100%',
      height: '4px',
      background: 'rgba(15, 23, 42, 0.85)',
      borderRadius: '3px',
      overflow: 'hidden',
    });

    this.timerFillEl = document.createElement('div');
    Object.assign(this.timerFillEl.style, {
      width: '0%',
      height: '100%',
      background: '#38bdf8',
      transition: 'width 0.06s linear',
    });
    timerTrack.appendChild(this.timerFillEl);
    this.panelEl.appendChild(timerTrack);

    const flowFooterRow = document.createElement('div');
    Object.assign(flowFooterRow.style, {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: '6px',
    });

    const pipsWrap = document.createElement('div');
    Object.assign(pipsWrap.style, {
      display: 'flex',
      gap: '4px',
      alignItems: 'center',
    });

    const makeRolePip = (role: Role): HTMLElement => {
      const pip = document.createElement('span');
      pip.textContent = role;
      Object.assign(pip.style, {
        fontSize: '9px',
        fontWeight: '800',
        padding: '1px 5px',
        borderRadius: '4px',
        border: '1px solid rgba(71, 85, 105, 0.7)',
        color: '#64748b',
        background: 'rgba(15, 23, 42, 0.75)',
      });
      pipsWrap.appendChild(pip);
      return pip;
    };

    this.trinityPips = {
      DD: makeRolePip('DD'),
      TANK: makeRolePip('TANK'),
      HEAL: makeRolePip('HEAL'),
    };

    this.trinityStatusEl = document.createElement('span');
    this.trinityStatusEl.textContent = '';
    Object.assign(this.trinityStatusEl.style, {
      fontSize: '9px',
      fontWeight: '800',
      letterSpacing: '0.04em',
      color: '#94a3b8',
    });

    flowFooterRow.appendChild(pipsWrap);
    flowFooterRow.appendChild(this.trinityStatusEl);
    this.panelEl.appendChild(flowFooterRow);

    this.bonusEl = document.createElement('div');
    this.bonusEl.textContent = 'Kill • Heal • Taunt/Block for Flow';
    Object.assign(this.bonusEl.style, {
      fontSize: '10px',
      fontWeight: '700',
      color: '#94a3b8',
      fontVariantNumeric: 'tabular-nums',
    });
    this.panelEl.appendChild(this.bonusEl);

    parent.appendChild(this.panelEl);
  }

  public update(self: PlayerNetState | null): void {
    const flow = self && !self.dead ? self.flow : undefined;
    if (!flow) {
      if (this.lastSignature !== 'hidden') {
        this.panelEl.style.opacity = '0.45';
        this.tierBadgeEl.textContent = 'TRINITY FLOW';
        this.tierBadgeEl.style.color = '#94a3b8';
        this.chainCountEl.textContent = 'CHAIN 0';
        this.meterFillEl.style.width = '0%';
        this.meterLabelEl.textContent = 'OVERDRIVE 0%';
        this.timerFillEl.style.width = '0%';
        this.bonusEl.textContent = 'Kill • Heal • Taunt/Block for Flow';
        this.trinityStatusEl.textContent = '';
        this.panelEl.style.borderColor = 'rgba(51, 65, 85, 0.6)';
        this.panelEl.style.boxShadow = '0 4px 16px rgba(0, 0, 0, 0.45)';
        for (const role of TRINITY_ROLES) {
          this.trinityPips[role].style.color = '#64748b';
          this.trinityPips[role].style.borderColor = 'rgba(71, 85, 105, 0.7)';
          this.trinityPips[role].style.background = 'rgba(15, 23, 42, 0.75)';
        }
        this.lastSignature = 'hidden';
      }
      return;
    }

    const isOverdrive = flow.overdriveRemaining > 0;
    const isTrinityReady = flow.trinityRoles.length >= TRINITY_ROLES.length;
    const bonuses = getFlowBonuses(flow.chain, isOverdrive);

    const sig = [
      flow.chain,
      flow.tier,
      Math.round(flow.meter),
      flow.timerRemaining.toFixed(1),
      flow.overdriveRemaining.toFixed(1),
      flow.trinityActive ? 1 : 0,
      flow.trinityRoles.join(','),
    ].join('|');

    if (sig === this.lastSignature) return;
    this.lastSignature = sig;

    const isActive = flow.chain > 0 || isOverdrive;
    this.panelEl.style.opacity = isActive ? '1' : '0.62';

    let accent = '#38bdf8';
    let badgeText = 'TRINITY FLOW';
    let meterGradient = 'linear-gradient(90deg, #0ea5e9 0%, #38bdf8 100%)';

    if (isOverdrive && flow.trinityActive) {
      accent = '#00ff88';
      badgeText = '✦ TRINITY OVERDRIVE';
      meterGradient =
        'linear-gradient(90deg, #ff2a55 0%, #00a8ff 50%, #00ff88 100%)';
    } else if (isOverdrive) {
      accent = '#f59e0b';
      badgeText = '⚡ OVERDRIVE';
      meterGradient = 'linear-gradient(90deg, #f59e0b 0%, #fde047 100%)';
    } else if (flow.tier === 3) {
      accent = '#e879f9';
      badgeText = 'FLOW x10';
      meterGradient = 'linear-gradient(90deg, #c084fc 0%, #f472b6 100%)';
    } else if (flow.tier === 2) {
      accent = '#38bdf8';
      badgeText = 'FLOW x5';
      meterGradient = 'linear-gradient(90deg, #0284c7 0%, #38bdf8 100%)';
    } else if (flow.tier === 1) {
      accent = '#60a5fa';
      badgeText = 'FLOW x1';
      meterGradient = 'linear-gradient(90deg, #2563eb 0%, #60a5fa 100%)';
    }

    this.tierBadgeEl.textContent = badgeText;
    this.tierBadgeEl.style.color = isActive ? accent : '#94a3b8';
    this.chainCountEl.textContent = `CHAIN ${flow.chain}`;
    this.chainCountEl.style.color = isActive ? '#f8fafc' : '#94a3b8';

    this.panelEl.style.borderColor = isActive
      ? accent
      : 'rgba(51, 65, 85, 0.6)';
    this.panelEl.style.boxShadow = isOverdrive
      ? `0 0 22px ${accent}55, 0 4px 16px rgba(0, 0, 0, 0.55)`
      : isActive
        ? `0 0 12px ${accent}33, 0 4px 16px rgba(0, 0, 0, 0.45)`
        : '0 4px 16px rgba(0, 0, 0, 0.45)';

    if (isOverdrive) {
      const pct = Math.max(
        0,
        Math.min(
          100,
          (flow.overdriveRemaining / Math.max(0.1, flow.overdriveDuration)) * 100
        )
      );
      this.meterFillEl.style.width = `${pct.toFixed(1)}%`;
      this.meterFillEl.style.background = meterGradient;
      this.meterLabelEl.textContent = `${flow.trinityActive ? 'TEAM OVERDRIVE' : 'OVERDRIVE'} ${flow.overdriveRemaining.toFixed(1)}s`;
      this.timerFillEl.style.width = '100%';
      this.timerFillEl.style.background = accent;
    } else {
      const meterPct = Math.max(0, Math.min(100, flow.meter));
      this.meterFillEl.style.width = `${meterPct.toFixed(1)}%`;
      this.meterFillEl.style.background = meterGradient;
      this.meterLabelEl.textContent = `OVERDRIVE ${Math.round(meterPct)}%`;

      const timerPct =
        flow.timerDuration > 0
          ? Math.max(
              0,
              Math.min(100, (flow.timerRemaining / flow.timerDuration) * 100)
            )
          : 0;
      this.timerFillEl.style.width = `${timerPct.toFixed(1)}%`;
      this.timerFillEl.style.background =
        timerPct < 30 && flow.chain > 0 ? '#ff2a55' : accent;
    }

    for (const role of TRINITY_ROLES) {
      const pip = this.trinityPips[role];
      const lit = flow.trinityRoles.includes(role);
      const roleColor = getRoleColor(role);
      pip.style.color = lit ? '#ffffff' : '#64748b';
      pip.style.borderColor = lit ? roleColor : 'rgba(71, 85, 105, 0.7)';
      pip.style.background = lit ? `${roleColor}33` : 'rgba(15, 23, 42, 0.75)';
    }

    this.trinityStatusEl.textContent = flow.trinityActive
      ? 'TEAM BOOST'
      : isTrinityReady
        ? 'TRINITY READY'
        : `${flow.trinityRoles.length}/3 TRINITY`;
    this.trinityStatusEl.style.color =
      flow.trinityActive || isTrinityReady ? '#00ff88' : '#94a3b8';

    if (isActive) {
      const magPct = Math.round((bonuses.orbMagnetRadiusMul - 1) * 100);
      const hastePct = Math.round((bonuses.attackSpeedMul - 1) * 100);
      const movePct = Math.round((bonuses.moveSpeedMul - 1) * 100);
      this.bonusEl.textContent = `MAGNET +${magPct}%  •  HASTE +${hastePct}%  •  SPD +${movePct}%`;
      this.bonusEl.style.color = isOverdrive ? '#fef08a' : '#bae6fd';
    } else {
      this.bonusEl.textContent = 'Kill • Heal • Taunt/Block for Flow';
      this.bonusEl.style.color = '#94a3b8';
    }
  }
}
