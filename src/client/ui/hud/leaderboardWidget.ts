import { getRoleColor, SHOW_BOT_TAG } from '../../../shared/config.js';
import type { MinimapMessage } from '../../../shared/protocol.js';
import type { LeaderboardEntry, PlayerNetState } from '../../../shared/types.js';

export const LEADERBOARD_MAX_ENTRIES = 10;

export function formatLeaderboardDamage(damage: number): string {
  const value = Math.max(0, Math.round(damage));
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 1 : 2)}M`;
  }
  if (value >= 100_000) {
    return `${(value / 1_000).toFixed(1)}k`;
  }
  return value.toLocaleString('en-US');
}

export function resolveLeaderboardEntries(
  state: {
    minimap?: MinimapMessage | null;
    self: PlayerNetState | null;
    players: PlayerNetState[];
  },
  limit = LEADERBOARD_MAX_ENTRIES
): LeaderboardEntry[] {
  if (state.minimap?.leaderboard) {
    return state.minimap.leaderboard.slice(0, limit);
  }

  const byId = new Map<string, LeaderboardEntry>();
  if (state.self) {
    byId.set(state.self.id, {
      id: state.self.id,
      name: state.self.name,
      role: state.self.role,
      damage: Math.round(state.self.sessionDamageDealt ?? 0),
      isBot: state.self.isBot,
    });
  }
  for (const player of state.players) {
    if (!byId.has(player.id)) {
      byId.set(player.id, {
        id: player.id,
        name: player.name,
        role: player.role,
        damage: Math.round(player.sessionDamageDealt ?? 0),
        isBot: player.isBot,
      });
    }
  }

  return [...byId.values()]
    .sort((a, b) => {
      if (b.damage !== a.damage) return b.damage - a.damage;
      const nameCmp = a.name.localeCompare(b.name);
      if (nameCmp !== 0) return nameCmp;
      return a.id.localeCompare(b.id);
    })
    .slice(0, limit);
}

export class LeaderboardWidget {
  private readonly panelEl: HTMLElement;
  private readonly listEl: HTMLElement;
  private readonly selfFooterEl: HTMLElement;
  private lastSignature = '';

  constructor(parent: HTMLElement) {
    this.panelEl = document.createElement('div');
    this.panelEl.id = 'damage-leaderboard-panel';
    Object.assign(this.panelEl.style, {
      width: '236px',
      padding: '8px 10px',
      background: 'rgba(10, 15, 28, 0.84)',
      border: '1px solid rgba(51, 65, 85, 0.65)',
      borderRadius: '10px',
      backdropFilter: 'blur(6px)',
      boxShadow: '0 4px 16px rgba(0, 0, 0, 0.45)',
      display: 'flex',
      flexDirection: 'column',
      gap: '6px',
    });

    const lbHeader = document.createElement('div');
    Object.assign(lbHeader.style, {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: '6px',
    });

    const lbTitle = document.createElement('span');
    lbTitle.textContent = '⚔ TOP DAMAGE';
    Object.assign(lbTitle.style, {
      fontSize: '11px',
      fontWeight: '900',
      letterSpacing: '0.07em',
      color: '#f8fafc',
    });

    const lbSubtitle = document.createElement('span');
    lbSubtitle.textContent = 'TOP 10 • SESSION';
    Object.assign(lbSubtitle.style, {
      fontSize: '9px',
      fontWeight: '800',
      letterSpacing: '0.05em',
      color: '#64748b',
    });

    lbHeader.appendChild(lbTitle);
    lbHeader.appendChild(lbSubtitle);
    this.panelEl.appendChild(lbHeader);

    this.listEl = document.createElement('div');
    this.listEl.id = 'damage-leaderboard-list';
    Object.assign(this.listEl.style, {
      display: 'flex',
      flexDirection: 'column',
      gap: '2px',
    });
    this.panelEl.appendChild(this.listEl);

    this.selfFooterEl = document.createElement('div');
    this.selfFooterEl.id = 'damage-leaderboard-self-footer';
    Object.assign(this.selfFooterEl.style, {
      display: 'none',
      borderTop: '1px solid rgba(51, 65, 85, 0.65)',
      paddingTop: '4px',
      marginTop: '2px',
    });
    this.panelEl.appendChild(this.selfFooterEl);

    parent.appendChild(this.panelEl);
  }

  public reset(): void {
    this.lastSignature = '';
  }

  private clearContainer(el: HTMLElement): void {
    if (typeof el.replaceChildren === 'function') {
      el.replaceChildren();
    } else {
      el.innerHTML = '';
    }
  }

  public update(state: {
    minimap?: MinimapMessage | null;
    self: PlayerNetState | null;
    players: PlayerNetState[];
  }): void {
    const entries = resolveLeaderboardEntries(state, LEADERBOARD_MAX_ENTRIES);
    const selfId = state.self?.id ?? null;
    const selfInTop =
      selfId !== null && entries.some((entry) => entry.id === selfId);
    const selfOutsideEntry: LeaderboardEntry | null =
      state.self && !selfInTop && entries.length >= LEADERBOARD_MAX_ENTRIES
        ? {
            id: state.self.id,
            name: state.self.name,
            role: state.self.role,
            damage: Math.round(state.self.sessionDamageDealt ?? 0),
            isBot: state.self.isBot,
          }
        : null;

    const sig = [
      selfId ?? '',
      entries
        .map(
          (e) =>
            `${e.id}:${e.name}:${e.role}:${Math.round(e.damage)}:${e.isBot ? 1 : 0}`
        )
        .join(','),
      selfOutsideEntry
        ? `${selfOutsideEntry.id}:${selfOutsideEntry.name}:${selfOutsideEntry.damage}`
        : '',
    ].join('|');

    if (sig === this.lastSignature) return;
    this.lastSignature = sig;

    this.clearContainer(this.listEl);

    if (entries.length === 0) {
      const emptyEl = document.createElement('div');
      emptyEl.textContent = 'No damage recorded yet';
      Object.assign(emptyEl.style, {
        fontSize: '10px',
        fontWeight: '600',
        color: '#64748b',
        textAlign: 'center',
        padding: '6px 0',
      });
      this.listEl.appendChild(emptyEl);
      this.selfFooterEl.style.display = 'none';
      this.clearContainer(this.selfFooterEl);
      return;
    }

    const topDamage = Math.max(0, entries[0]?.damage ?? 0);
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const rank = i + 1;
      const row = this.createRow(
        `#${rank}`,
        rank,
        entry,
        entry.id === selfId,
        topDamage
      );
      this.listEl.appendChild(row);
    }

    this.clearContainer(this.selfFooterEl);
    if (selfOutsideEntry) {
      this.selfFooterEl.style.display = 'block';
      const selfRow = this.createRow(
        'YOU',
        null,
        selfOutsideEntry,
        true,
        topDamage
      );
      this.selfFooterEl.appendChild(selfRow);
    } else {
      this.selfFooterEl.style.display = 'none';
    }
  }

  private createRow(
    rankLabel: string,
    rankNumber: number | null,
    entry: LeaderboardEntry,
    isSelf: boolean,
    topDamage: number
  ): HTMLElement {
    const roleColor = getRoleColor(entry.role);
    const barPct =
      topDamage > 0
        ? Math.max(0, Math.min(100, (entry.damage / topDamage) * 100))
        : 0;

    const row = document.createElement('div');
    Object.assign(row.style, {
      position: 'relative',
      display: 'flex',
      alignItems: 'center',
      gap: '6px',
      padding: '2px 6px',
      borderRadius: '5px',
      overflow: 'hidden',
      background: isSelf
        ? 'rgba(56, 189, 248, 0.16)'
        : 'rgba(15, 23, 42, 0.45)',
      border: isSelf
        ? '1px solid rgba(56, 189, 248, 0.55)'
        : '1px solid transparent',
    });

    if (barPct > 0) {
      const fill = document.createElement('div');
      Object.assign(fill.style, {
        position: 'absolute',
        top: '0',
        left: '0',
        bottom: '0',
        width: `${barPct.toFixed(1)}%`,
        background: `${roleColor}22`,
        pointerEvents: 'none',
      });
      row.appendChild(fill);
    }

    const rankEl = document.createElement('span');
    rankEl.textContent = rankLabel;
    const rankColor =
      rankNumber === 1
        ? '#fbbf24'
        : rankNumber === 2
          ? '#e2e8f0'
          : rankNumber === 3
            ? '#fb923c'
            : isSelf
              ? '#7dd3fc'
              : '#64748b';
    Object.assign(rankEl.style, {
      position: 'relative',
      zIndex: '1',
      width: '22px',
      flexShrink: '0',
      fontSize: '10px',
      fontWeight: '800',
      color: rankColor,
      fontVariantNumeric: 'tabular-nums',
    });

    const roleDot = document.createElement('span');
    Object.assign(roleDot.style, {
      position: 'relative',
      zIndex: '1',
      width: '7px',
      height: '7px',
      borderRadius: '50%',
      flexShrink: '0',
      background: roleColor,
      boxShadow: `0 0 6px ${roleColor}88`,
    });

    const nameEl = document.createElement('span');
    nameEl.textContent =
      entry.isBot && SHOW_BOT_TAG ? `⚙ ${entry.name}` : entry.name;
    Object.assign(nameEl.style, {
      position: 'relative',
      zIndex: '1',
      flex: '1',
      minWidth: '0',
      fontSize: '11px',
      fontWeight: isSelf ? '800' : '600',
      color: isSelf ? '#ffffff' : '#cbd5e1',
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
    });

    const dmgEl = document.createElement('span');
    dmgEl.textContent = formatLeaderboardDamage(entry.damage);
    Object.assign(dmgEl.style, {
      position: 'relative',
      zIndex: '1',
      flexShrink: '0',
      fontSize: '11px',
      fontWeight: '800',
      color: rankNumber === 1 ? '#fde047' : isSelf ? '#7dd3fc' : '#e2e8f0',
      fontVariantNumeric: 'tabular-nums',
    });

    row.appendChild(rankEl);
    row.appendChild(roleDot);
    row.appendChild(nameEl);
    row.appendChild(dmgEl);
    return row;
  }
}
