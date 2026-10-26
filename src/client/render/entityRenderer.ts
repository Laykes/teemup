import { ROLE_CONFIGS, SHOW_BOT_TAG } from '../../shared/config.js';
import type {
  EnemyNetState,
  PlayerNetState,
  ProjectileNetState,
} from '../../shared/types.js';
import type { RenderFrameState } from './renderer.js';

export function formatPlayerDisplayName(
  player: Pick<PlayerNetState, 'name' | 'isBot'>,
  showBotTag = SHOW_BOT_TAG
): string {
  if (showBotTag && player.isBot) {
    return `⚙ ${player.name}`;
  }
  return player.name;
}

export class EntityRenderer {
  public render(ctx: CanvasRenderingContext2D, state: RenderFrameState): void {
    if (
      !state.worldBoss ||
      state.worldBoss.runPhase === 'FARMING' ||
      state.worldBoss.runPhase === 'BOSS_INCOMING'
    ) {
      this.renderDormantBossCore(
        ctx,
        state.worldBoss?.runPhase === 'BOSS_INCOMING',
        state.nowMs
      );
    }
    this.renderProjectiles(ctx, state.projectiles);
    this.renderEnemies(ctx, state.enemies, state);
    this.renderPlayers(ctx, state.players, state.self, state.nowMs);
  }

  private renderDormantBossCore(
    ctx: CanvasRenderingContext2D,
    isIncoming: boolean,
    nowMs: number
  ): void {
    ctx.save();
    ctx.translate(0, 0);
    const pulse = 1 + 0.05 * Math.sin(nowMs * 0.003);
    const r = 64 * pulse;
    const glowAlpha = isIncoming ? 0.45 + 0.25 * Math.sin(nowMs * 0.008) : 0.15;
    ctx.fillStyle = isIncoming ? 'rgba(190, 18, 60, 0.4)' : 'rgba(30, 20, 35, 0.5)';
    ctx.strokeStyle = isIncoming ? `rgba(244, 63, 94, ${glowAlpha})` : 'rgba(80, 50, 70, 0.3)';
    ctx.lineWidth = 3;
    ctx.shadowColor = isIncoming ? '#ff2a55' : '#703040';
    ctx.shadowBlur = isIncoming ? 25 : 8;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4 + nowMs * 0.0002;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, r * 0.45, 0, Math.PI * 2);
    ctx.strokeStyle = isIncoming ? '#fb7185' : 'rgba(120, 80, 100, 0.4)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  private renderProjectiles(
    ctx: CanvasRenderingContext2D,
    projectiles: ProjectileNetState[]
  ): void {
    for (const p of projectiles) {
      const isHeal = p.kind === 'HEAL_BOLT';
      const color = isHeal ? '#00ff88' : '#ff2a55';
      const trailTime = 0.035;

      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = p.radius * 1.2;
      ctx.lineCap = 'round';
      ctx.globalAlpha = 0.45;
      ctx.beginPath();
      ctx.moveTo(p.x - p.vx * trailTime, p.y - p.vy * trailTime);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();

      ctx.globalAlpha = 1.0;
      ctx.fillStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius * 0.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private renderEnemies(
    ctx: CanvasRenderingContext2D,
    enemies: EnemyNetState[],
    state: RenderFrameState
  ): void {
    for (const enemy of enemies) {
      if (
        enemy.archetypeId === 'SHIELD_PYLON' ||
        enemy.name === 'Shield Pylon'
      ) {
        ctx.save();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
        ctx.lineWidth = 2.5;
        ctx.shadowColor = '#38bdf8';
        ctx.shadowBlur = 10;
        ctx.setLineDash([8, 6]);
        ctx.lineDashOffset = -(state.nowMs * 0.02) % 14;
        ctx.beginPath();
        ctx.moveTo(enemy.x, enemy.y);
        ctx.lineTo(0, 0);
        ctx.stroke();
        ctx.restore();

        ctx.save();
        ctx.translate(enemy.x, enemy.y);
        const r = enemy.radius;
        ctx.fillStyle = '#0e2439';
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 3;
        ctx.shadowColor = '#0284c7';
        ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.moveTo(0, -r * 1.25);
        ctx.lineTo(r, 0);
        ctx.lineTo(0, r * 1.25);
        ctx.lineTo(-r, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#c084fc';
        ctx.beginPath();
        ctx.moveTo(0, -r * 0.6);
        ctx.lineTo(r * 0.45, 0);
        ctx.lineTo(0, r * 0.6);
        ctx.lineTo(-r * 0.45, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else if (enemy.tier === 'BOSS') {
        ctx.save();
        ctx.translate(enemy.x, enemy.y);
        const r = enemy.radius;
        const rot = state.nowMs * 0.0008;

        ctx.fillStyle = '#be123c';
        ctx.strokeStyle = '#fb7185';
        ctx.lineWidth = 3.5;
        ctx.shadowColor = '#e11d48';
        ctx.shadowBlur = 20;

        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
          const a = (i * Math.PI) / 4 + rot;
          const px = Math.cos(a) * r;
          const py = Math.sin(a) * r;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#2b0918';
        ctx.strokeStyle = '#f43f5e';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.58, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        const innerPulse = 1 + 0.1 * Math.sin(state.nowMs * 0.006);
        ctx.fillStyle = '#ff2a55';
        ctx.shadowColor = '#ff2a55';
        ctx.shadowBlur = 15;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.28 * innerPulse, 0, Math.PI * 2);
        ctx.fill();

        if (state.worldBoss?.shieldActive) {
          ctx.strokeStyle = '#38bdf8';
          ctx.shadowColor = '#0284c7';
          ctx.shadowBlur = 18;
          ctx.lineWidth = 3;
          ctx.beginPath();
          for (let i = 0; i < 6; i++) {
            const a = (i * Math.PI) / 3 - rot * 0.5;
            const sx = Math.cos(a) * (r + 14);
            const sy = Math.sin(a) * (r + 14);
            if (i === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          }
          ctx.closePath();
          ctx.stroke();
        }
        ctx.restore();
      } else {
        const angle =
          Math.hypot(enemy.vx, enemy.vy) > 1
            ? Math.atan2(enemy.vy, enemy.vx)
            : 0;

        ctx.save();
        ctx.translate(enemy.x, enemy.y);
        ctx.rotate(angle);

        const r = enemy.radius;
        if (enemy.tier === 'MEDIUM') {
          ctx.fillStyle = '#ea580c';
          ctx.strokeStyle = '#fb923c';
          ctx.lineWidth = 3;
          ctx.shadowColor = '#f97316';
          ctx.shadowBlur = 10;

          ctx.beginPath();
          for (let i = 0; i < 6; i++) {
            const a = (i * Math.PI) / 3;
            const px = Math.cos(a) * r;
            const py = Math.sin(a) * r;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#271206';
          ctx.beginPath();
          ctx.arc(0, 0, r * 0.42, 0, Math.PI * 2);
          ctx.fill();
        } else if (enemy.tier === 'LARGE') {
          ctx.fillStyle = '#be123c';
          ctx.strokeStyle = '#fb7185';
          ctx.lineWidth = 3.5;
          ctx.shadowColor = '#e11d48';
          ctx.shadowBlur = 16;

          ctx.beginPath();
          for (let i = 0; i < 8; i++) {
            const a = (i * Math.PI) / 4 + Math.PI / 8;
            const px = Math.cos(a) * r;
            const py = Math.sin(a) * r;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#2b0918';
          ctx.strokeStyle = '#f43f5e';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(0, 0, r * 0.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.fillStyle = '#ff3b30';
          ctx.strokeStyle = '#ff2a55';
          ctx.lineWidth = 2.5;
          ctx.shadowColor = '#ff2a55';
          ctx.shadowBlur = 8;

          ctx.beginPath();
          ctx.moveTo(r, 0);
          ctx.lineTo(-r * 0.75, r * 0.85);
          ctx.lineTo(-r * 0.35, 0);
          ctx.lineTo(-r * 0.75, -r * 0.85);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#1c0b10';
          ctx.beginPath();
          ctx.arc(0, 0, r * 0.35, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      if (enemy.castProgress > 0) {
        ctx.save();
        ctx.strokeStyle = '#ef4444';
        ctx.shadowColor = '#ef4444';
        ctx.shadowBlur = 12;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(
          enemy.x,
          enemy.y,
          enemy.radius + 9,
          -Math.PI / 2,
          -Math.PI / 2 + Math.PI * 2 * Math.min(1, enemy.castProgress)
        );
        ctx.stroke();
        ctx.restore();
      }

      this.renderStatusAuras(ctx, enemy.x, enemy.y, enemy.radius, enemy.effects);

      const isElite = enemy.tier === 'LARGE' || enemy.tier === 'BOSS';
      if (enemy.hp < enemy.maxHp || isElite) {
        const barW = isElite ? 58 : enemy.tier === 'MEDIUM' ? 42 : 32;
        const barH = isElite ? 6 : 4;
        const barX = enemy.x - barW / 2;
        const barY = enemy.y - enemy.radius - 12;

        ctx.save();
        if (isElite) {
          ctx.font = 'bold 11px Inter, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = '#fda4af';
          ctx.fillText(enemy.name, enemy.x, barY - 4);
        }

        ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
        ctx.fillRect(barX, barY, barW, barH);

        const hpRatio = Math.max(0, Math.min(1, enemy.hp / enemy.maxHp));
        ctx.fillStyle =
          enemy.tier === 'MEDIUM'
            ? '#f97316'
            : isElite
              ? '#e11d48'
              : '#ff2a55';
        ctx.fillRect(barX, barY, barW * hpRatio, barH);
        ctx.restore();
      }
    }
  }

  private renderPlayers(
    ctx: CanvasRenderingContext2D,
    players: PlayerNetState[],
    self: PlayerNetState | null,
    nowMs: number
  ): void {
    const playerMap = new Map<string, PlayerNetState>();
    for (const p of players) {
      playerMap.set(p.id, p);
    }
    if (self) {
      playerMap.set(self.id, self);
    }

    for (const player of playerMap.values()) {
      if (player.dead) continue;

      const isSelf = self !== null && player.id === self.id;
      const roleCfg = ROLE_CONFIGS[player.role];
      const roleColor = roleCfg ? roleCfg.color : '#00a8ff';

      const aimDist = Math.hypot(player.aimX, player.aimY);
      const dirX = aimDist > 1e-4 ? player.aimX / aimDist : 1;
      const dirY = aimDist > 1e-4 ? player.aimY / aimDist : 0;

      ctx.save();
      ctx.strokeStyle = roleColor;
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(player.x + dirX * player.radius, player.y + dirY * player.radius);
      ctx.lineTo(
        player.x + dirX * (player.radius + 11),
        player.y + dirY * (player.radius + 11)
      );
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.fillStyle = '#0d1322';
      ctx.beginPath();
      ctx.arc(player.x, player.y, player.radius, 0, Math.PI * 2);
      ctx.fill();

      // Render equipped core skin inside blob
      const skin = player.equippedSkin ?? 'default';
      this.renderPlayerSkinCore(ctx, player.x, player.y, player.radius, skin, nowMs);

      // Distinct outer role border with role color
      ctx.strokeStyle = roleColor;
      ctx.lineWidth = 3.5;
      ctx.shadowColor = roleColor;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(player.x, player.y, player.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      if (player.shield > 0) {
        ctx.save();
        ctx.strokeStyle = 'rgba(0, 168, 255, 0.85)';
        ctx.shadowColor = '#00a8ff';
        ctx.shadowBlur = 8;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(player.x, player.y, player.radius + 6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      if (
        player.activePerks &&
        (player.activePerks['tank_bloodlust'] ?? 0) > 0
      ) {
        const missingHpRatio = Math.max(
          0,
          Math.min(1, 1 - player.hp / Math.max(1, player.maxHp))
        );
        const auraAlpha = 0.2 + 0.6 * missingHpRatio;
        const auraPulse = 1 + 0.08 * Math.sin(Date.now() * 0.008);
        const auraRadius = (player.radius + 8 + 10 * missingHpRatio) * auraPulse;

        ctx.save();
        ctx.strokeStyle = `rgba(255, 42, 85, ${auraAlpha})`;
        ctx.lineWidth = 2.5;
        ctx.shadowColor = '#ff2a55';
        ctx.shadowBlur = 12 + 10 * missingHpRatio;
        ctx.beginPath();
        ctx.arc(player.x, player.y, auraRadius, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = `rgba(255, 42, 85, ${auraAlpha * 0.25})`;
        ctx.fill();
        ctx.restore();
      }

      this.renderStatusAuras(
        ctx,
        player.x,
        player.y,
        player.radius,
        player.effects
      );

      const barW = 44;
      const barH = 5;
      const barX = player.x - barW / 2;
      const barY = player.y - player.radius - 8;

      ctx.save();
      if (player.crowns > 0) {
        const crownY = player.y - player.radius - 28;
        ctx.save();
        ctx.fillStyle = '#fbbf24';
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 1.5;
        ctx.shadowColor = '#f59e0b';
        ctx.shadowBlur = 8;

        ctx.beginPath();
        ctx.moveTo(player.x - 9, crownY + 4);
        ctx.lineTo(player.x - 9, crownY - 3);
        ctx.lineTo(player.x - 4, crownY);
        ctx.lineTo(player.x, crownY - 6);
        ctx.lineTo(player.x + 4, crownY);
        ctx.lineTo(player.x + 9, crownY - 3);
        ctx.lineTo(player.x + 9, crownY + 4);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        if (player.crowns > 1) {
          ctx.font = 'bold 9px Inter, sans-serif';
          ctx.textAlign = 'left';
          ctx.fillStyle = '#fbbf24';
          ctx.shadowBlur = 4;
          ctx.fillText(`×${player.crowns}`, player.x + 12, crownY + 2);
        }
        ctx.restore();
      }

      ctx.font = 'bold 11px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = isSelf
        ? '#a0e0ff'
        : player.isBot && SHOW_BOT_TAG
          ? '#cbd5e1'
          : '#e2e8f0';
      const label = formatPlayerDisplayName(player, SHOW_BOT_TAG);
      ctx.fillText(label, player.x, player.y - player.radius - 13);

      ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.fillRect(barX, barY, barW, barH);

      const hpRatio = Math.max(0, Math.min(1, player.hp / player.maxHp));
      ctx.fillStyle = roleColor;
      ctx.fillRect(barX, barY, barW * hpRatio, barH);

      if (player.shield > 0) {
        const shieldRatio = Math.min(1, player.shield / player.maxHp);
        ctx.fillStyle = 'rgba(0, 168, 255, 0.7)';
        ctx.fillRect(barX, barY, barW * shieldRatio, barH);
      }
      ctx.restore();
    }
  }

  private renderStatusAuras(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    radius: number,
    effects: EnemyNetState['effects']
  ): void {
    if (!effects || effects.length === 0) return;

    for (const eff of effects) {
      if (eff.type === 'OVERCHARGE') {
        ctx.save();
        ctx.strokeStyle = 'rgba(0, 255, 136, 0.75)';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.arc(x, y, radius + 4, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (eff.type === 'SLOW') {
        ctx.save();
        ctx.strokeStyle = 'rgba(0, 229, 255, 0.65)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, radius + 2, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (eff.type === 'MARK') {
        ctx.save();
        ctx.strokeStyle = 'rgba(191, 90, 242, 0.85)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        const iconY = y - radius - 18;
        ctx.moveTo(x, iconY - 5);
        ctx.lineTo(x + 5, iconY);
        ctx.lineTo(x, iconY + 5);
        ctx.lineTo(x - 5, iconY);
        ctx.closePath();
        ctx.stroke();
        ctx.restore();
      } else if (eff.type === 'TAUNT') {
        ctx.save();
        ctx.strokeStyle = '#00a8ff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, radius + 5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  private renderPlayerSkinCore(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    radius: number,
    skin: string,
    nowMs: number
  ): void {
    if (skin === 'plasma_vortex') {
      const rot = nowMs * 0.004;
      const arcR = radius * 0.7;
      ctx.save();
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      for (let i = 0; i < 3; i++) {
        const angle = rot + (i * 2 * Math.PI) / 3;
        const color = i % 2 === 0 ? '#38bdf8' : '#e879f9';
        ctx.strokeStyle = color;
        ctx.shadowColor = color;
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.arc(x, y, arcR, angle, angle + (Math.PI * 2) / 4.5);
        ctx.stroke();
      }
      ctx.restore();
    } else if (skin === 'cyber_hex') {
      const rot = nowMs * 0.002;
      const hexR = radius * 0.62;
      ctx.save();
      ctx.strokeStyle = '#22d3ee';
      ctx.shadowColor = '#22d3ee';
      ctx.shadowBlur = 8;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = rot + (i * Math.PI) / 3;
        const hx = x + Math.cos(a) * hexR;
        const hy = y + Math.sin(a) * hexR;
        if (i === 0) ctx.moveTo(hx, hy);
        else ctx.lineTo(hx, hy);
      }
      ctx.closePath();
      ctx.stroke();

      // Center dot in neon cyan/gold
      ctx.fillStyle = '#facc15';
      ctx.shadowColor = '#facc15';
      ctx.shadowBlur = 6;
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else if (skin === 'void_star') {
      const pulseR = radius * (0.48 + 0.08 * Math.sin(nowMs * 0.008));
      ctx.save();
      // Deep black inner circle
      ctx.fillStyle = '#02040a';
      ctx.beginPath();
      ctx.arc(x, y, radius * 0.68, 0, Math.PI * 2);
      ctx.fill();

      // Pulsing purple/violet accretion ring
      ctx.strokeStyle = '#a855f7';
      ctx.shadowColor = '#c084fc';
      ctx.shadowBlur = 10;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(x, y, pulseR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    } else if (skin === 'celestial_prime') {
      const rot = nowMs * 0.0015;
      const rOuter = radius * 0.65;
      const rInner = radius * 0.22;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.fillStyle = '#fde047';
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.8;
      ctx.shadowColor = '#fde047';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        const r = i % 2 === 0 ? rOuter : rInner;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Center core
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, 0, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
}
