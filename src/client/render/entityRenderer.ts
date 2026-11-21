import { getRoleColor, SHOW_BOT_TAG } from '../../shared/config.js';
import type {
  EnemyNetState,
  PlayerNetState,
  ProjectileNetState,
} from '../../shared/types.js';
import {
  ENEMY_VISUAL_RENDERERS,
  type EnemyVisualRenderer,
  renderDormantBossCore,
  renderEnemyCastProgress,
  renderEnemyHealthBar,
  renderEnemyHitFlash,
  resolveEnemyArchetypeId,
} from './enemyVisuals.js';
import {
  PLAYER_SKIN_RENDERERS,
  renderPlayerSkinCore,
  type SkinVisualRenderer,
} from './playerSkinVisuals.js';
import {
  PROJECTILE_VISUAL_RENDERERS,
  type ProjectileVisualRenderer,
} from './projectilesVisuals.js';
import type { RenderFrameState } from './renderer.js';
import { drawOverdriveAura, renderStatusAuras } from './statusAuraVisuals.js';
import {
  isCircleInViewport,
  isSegmentInViewport,
  type ViewportBounds,
} from './viewport.js';

export {
  ENEMY_VISUAL_RENDERERS,
  PLAYER_SKIN_RENDERERS,
  PROJECTILE_VISUAL_RENDERERS,
  type EnemyVisualRenderer,
  type ProjectileVisualRenderer,
  type SkinVisualRenderer,
};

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
  private readonly fallbackPlayerMap = new Map<string, PlayerNetState>();

  public render(ctx: CanvasRenderingContext2D, state: RenderFrameState): void {
    const viewport = state.viewport;
    if (
      (!state.worldBoss ||
        state.worldBoss.runPhase === 'FARMING' ||
        state.worldBoss.runPhase === 'BOSS_INCOMING') &&
      isCircleInViewport(0, 0, 80, viewport)
    ) {
      renderDormantBossCore(
        ctx,
        state.worldBoss?.runPhase === 'BOSS_INCOMING',
        state.nowMs
      );
    }
    this.renderProjectiles(ctx, state.projectiles, state.nowMs, viewport);
    this.renderEnemies(ctx, state.enemies, state, viewport);
    this.renderPlayers(
      ctx,
      state.players,
      state.self,
      state.nowMs,
      state.playerMap,
      viewport
    );
  }

  private renderProjectiles(
    ctx: CanvasRenderingContext2D,
    projectiles: ProjectileNetState[],
    nowMs: number,
    viewport?: ViewportBounds
  ): void {
    for (let i = 0; i < projectiles.length; i++) {
      const p = projectiles[i];
      if (!isCircleInViewport(p.x, p.y, p.radius * 4 + 12, viewport)) continue;
      const renderer =
        PROJECTILE_VISUAL_RENDERERS[p.kind] ??
        PROJECTILE_VISUAL_RENDERERS.DD_PLASMA;
      renderer(ctx, p, nowMs);
    }
  }

  private renderEnemies(
    ctx: CanvasRenderingContext2D,
    enemies: EnemyNetState[],
    state: RenderFrameState,
    viewport?: ViewportBounds
  ): void {
    for (let i = 0; i < enemies.length; i++) {
      const enemy = enemies[i];
      const archetypeId = resolveEnemyArchetypeId(enemy);
      if (archetypeId === 'SHIELD_PYLON') {
        if (
          !isSegmentInViewport(
            enemy.x,
            enemy.y,
            0,
            0,
            viewport,
            enemy.radius + 36
          )
        ) {
          continue;
        }
      } else if (!isCircleInViewport(enemy.x, enemy.y, enemy.radius + 48, viewport)) {
        continue;
      }

      ENEMY_VISUAL_RENDERERS[archetypeId](ctx, enemy, state);

      const hitFlash = state.enemyHitFlashes?.get(enemy.id);
      if (hitFlash && hitFlash.ttl > 0 && hitFlash.maxTtl > 0) {
        renderEnemyHitFlash(ctx, enemy, hitFlash);
      }

      if (enemy.castProgress > 0) {
        renderEnemyCastProgress(ctx, enemy);
      }

      renderStatusAuras(
        ctx,
        enemy.x,
        enemy.y,
        enemy.radius,
        enemy.effects,
        state.nowMs
      );

      renderEnemyHealthBar(ctx, enemy);
    }
  }

  private renderPlayers(
    ctx: CanvasRenderingContext2D,
    players: PlayerNetState[],
    self: PlayerNetState | null,
    nowMs: number,
    sharedPlayerMap?: ReadonlyMap<string, PlayerNetState>,
    viewport?: ViewportBounds
  ): void {
    let playerMap = sharedPlayerMap;
    if (!playerMap) {
      this.fallbackPlayerMap.clear();
      for (let i = 0; i < players.length; i++) {
        this.fallbackPlayerMap.set(players[i].id, players[i]);
      }
      if (self) {
        this.fallbackPlayerMap.set(self.id, self);
      }
      playerMap = this.fallbackPlayerMap;
    }

    for (const player of playerMap.values()) {
      if (player.dead) continue;
      if (!isCircleInViewport(player.x, player.y, player.radius + 56, viewport)) {
        continue;
      }

      const isSelf = self !== null && player.id === self.id;
      const roleColor = getRoleColor(player.role);

      const aimDist = Math.hypot(player.aimX, player.aimY);
      const dirX = aimDist > 1e-4 ? player.aimX / aimDist : 1;
      const dirY = aimDist > 1e-4 ? player.aimY / aimDist : 0;
      const aimAngle = Math.atan2(dirY, dirX);

      // Tactical aim chevron pointer
      ctx.save();
      ctx.translate(player.x, player.y);
      ctx.rotate(aimAngle);
      ctx.fillStyle = roleColor;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(player.radius + 14, 0);
      ctx.lineTo(player.radius + 4, -5.5);
      ctx.lineTo(player.radius + 6.5, 0);
      ctx.lineTo(player.radius + 4, 5.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.fillStyle = '#0d1322';
      ctx.beginPath();
      ctx.arc(player.x, player.y, player.radius, 0, Math.PI * 2);
      ctx.fill();

      // Render equipped core skin inside blob
      const skin = player.equippedSkin ?? 'default';
      renderPlayerSkinCore(ctx, player.x, player.y, player.radius, skin, nowMs);

      // Distinct outer role border with layered alpha neon glow (no shadowBlur)
      ctx.beginPath();
      ctx.arc(player.x, player.y, player.radius, 0, Math.PI * 2);
      ctx.globalAlpha = 0.24;
      ctx.strokeStyle = roleColor;
      ctx.lineWidth = 8.5;
      ctx.stroke();

      ctx.globalAlpha = 1;
      ctx.lineWidth = 3.5;
      ctx.stroke();
      ctx.restore();

      if (player.shield > 0) {
        const shieldR = player.radius + 7;
        const rot = nowMs * 0.0014;
        ctx.save();
        ctx.lineCap = 'round';
        // 6 segmented hexagonal energy barrier facets with outer glow pass
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const a0 = rot + (i * Math.PI) / 3 + 0.09;
          const a1 = rot + ((i + 1) * Math.PI) / 3 - 0.09;
          ctx.moveTo(
            player.x + Math.cos(a0) * shieldR,
            player.y + Math.sin(a0) * shieldR
          );
          ctx.lineTo(
            player.x + Math.cos(a1) * shieldR,
            player.y + Math.sin(a1) * shieldR
          );
        }
        ctx.strokeStyle = 'rgba(0, 168, 255, 0.26)';
        ctx.lineWidth = 6.5;
        ctx.stroke();

        ctx.strokeStyle = 'rgba(0, 168, 255, 0.9)';
        ctx.lineWidth = 2.4;
        ctx.stroke();

        ctx.fillStyle = '#bae6fd';
        for (let i = 0; i < 6; i++) {
          const a = rot + (i * Math.PI) / 3;
          ctx.beginPath();
          ctx.arc(
            player.x + Math.cos(a) * shieldR,
            player.y + Math.sin(a) * shieldR,
            1.8,
            0,
            Math.PI * 2
          );
          ctx.fill();
        }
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
        const auraPulse = 1 + 0.08 * Math.sin(nowMs * 0.008);
        const auraRadius = (player.radius + 8 + 10 * missingHpRatio) * auraPulse;

        ctx.save();
        ctx.beginPath();
        ctx.arc(player.x, player.y, auraRadius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 42, 85, ${auraAlpha * 0.25})`;
        ctx.fill();

        ctx.strokeStyle = `rgba(255, 42, 85, ${auraAlpha * 0.35})`;
        ctx.lineWidth = 7.5;
        ctx.stroke();

        ctx.strokeStyle = `rgba(255, 42, 85, ${auraAlpha})`;
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.restore();
      }

      if (player.flow && player.flow.overdriveRemaining > 0) {
        drawOverdriveAura(
          ctx,
          player.x,
          player.y,
          player.radius,
          player.flow.trinityActive,
          nowMs
        );
      }

      renderStatusAuras(
        ctx,
        player.x,
        player.y,
        player.radius,
        player.effects,
        nowMs
      );

      const barW = 44;
      const barH = 5;
      const barX = player.x - barW / 2;
      const barY = player.y - player.radius - 8;

      ctx.save();
      if (player.crowns > 0) {
        const crownY = player.y - player.radius - 28;
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(player.x - 9, crownY + 4);
        ctx.lineTo(player.x - 9, crownY - 3);
        ctx.lineTo(player.x - 4, crownY);
        ctx.lineTo(player.x, crownY - 6);
        ctx.lineTo(player.x + 4, crownY);
        ctx.lineTo(player.x + 9, crownY - 3);
        ctx.lineTo(player.x + 9, crownY + 4);
        ctx.closePath();

        ctx.strokeStyle = 'rgba(245, 158, 11, 0.35)';
        ctx.lineWidth = 4.5;
        ctx.stroke();

        ctx.fillStyle = '#fbbf24';
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 1.5;
        ctx.fill();
        ctx.stroke();

        if (player.crowns > 1) {
          ctx.font = 'bold 9px Inter, sans-serif';
          ctx.textAlign = 'left';
          ctx.fillStyle = '#fbbf24';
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
}
