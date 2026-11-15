export type CurrencyType = 'BOSS_TOKENS' | 'PREMIUM_GEMS';
export type CosmeticCategory = 'SKIN' | 'TRAIL' | 'BOOST';
export type BattlePassTrack = 'FREE' | 'PREMIUM';

export type PlayerSkinId =
  | 'default'
  | 'plasma_vortex'
  | 'cyber_hex'
  | 'void_star'
  | 'celestial_prime';

export type PlayerTrailId =
  | 'none'
  | 'ember_sparks'
  | 'neon_ribbon'
  | 'cosmic_dust';

export const PLAYER_SKIN_IDS: readonly PlayerSkinId[] = [
  'default',
  'plasma_vortex',
  'cyber_hex',
  'void_star',
  'celestial_prime',
] as const;

export const PLAYER_TRAIL_IDS: readonly PlayerTrailId[] = [
  'none',
  'ember_sparks',
  'neon_ribbon',
  'cosmic_dust',
] as const;

export interface CosmeticItemDefinition {
  id: string;
  name: string;
  description: string;
  category: CosmeticCategory;
}

export interface ShopOfferDefinition {
  offerId: string;
  itemId: string;
  name: string;
  description: string;
  category: CosmeticCategory;
  costCurrency: CurrencyType;
  costAmount: number;
}

export interface BattlePassReward {
  type: 'BOSS_TOKENS' | 'PREMIUM_GEMS' | 'COSMETIC' | 'BOOST';
  amount?: number;
  itemId?: string;
  label: string;
}

export interface BattlePassTierDefinition {
  tier: number;
  requiredXp: number;
  freeReward: BattlePassReward;
  premiumReward: BattlePassReward;
}

export interface SeasonConfig {
  id: string;
  name: string;
  startsAt: number;
  endsAt: number;
  premiumPassGemCost: number;
}

export const COSMETIC_ITEMS: Record<string, CosmeticItemDefinition> = {
  // Skins
  default: {
    id: 'default',
    name: 'Standard Core',
    description: 'Classic dark neon core',
    category: 'SKIN',
  },
  plasma_vortex: {
    id: 'plasma_vortex',
    name: 'Plasma Vortex',
    description: 'Swirling plasma vortex within',
    category: 'SKIN',
  },
  cyber_hex: {
    id: 'cyber_hex',
    name: 'Cyber Hex',
    description: 'Geometric hexagonal force field',
    category: 'SKIN',
  },
  void_star: {
    id: 'void_star',
    name: 'Void Star',
    description: 'Pulsating black hole core',
    category: 'SKIN',
  },
  celestial_prime: {
    id: 'celestial_prime',
    name: 'Celestial Prime',
    description: 'Exclusive astral core',
    category: 'SKIN',
  },

  // Trails
  none: {
    id: 'none',
    name: 'No Trail',
    description: 'Default without particle trail',
    category: 'TRAIL',
  },
  ember_sparks: {
    id: 'ember_sparks',
    name: 'Ember Sparks',
    description: 'Luminous ember spark particles',
    category: 'TRAIL',
  },
  neon_ribbon: {
    id: 'neon_ribbon',
    name: 'Neon Ribbon',
    description: 'Liquid light ribbon in class color',
    category: 'TRAIL',
  },
  cosmic_dust: {
    id: 'cosmic_dust',
    name: 'Cosmic Dust',
    description: 'Galactic glitter dust trail',
    category: 'TRAIL',
  },

  // Boosts
  boost_xp_magnet: {
    id: 'boost_xp_magnet',
    name: 'XP Magnet & Focus',
    description: '+35% XP pickup radius & +15% bonus XP for the next run',
    category: 'BOOST',
  },
  boost_starter_perk: {
    id: 'boost_starter_perk',
    name: 'Starter Perk',
    description: 'Start the run directly with 1 random class perk at level 1',
    category: 'BOOST',
  },
};

export const SHOP_OFFERS: readonly ShopOfferDefinition[] = [
  {
    offerId: 'offer_skin_plasma_vortex',
    itemId: 'plasma_vortex',
    name: 'Plasma Vortex Skin',
    description: 'Swirling plasma vortex within',
    category: 'SKIN',
    costCurrency: 'BOSS_TOKENS',
    costAmount: 25,
  },
  {
    offerId: 'offer_skin_cyber_hex',
    itemId: 'cyber_hex',
    name: 'Cyber Hex Skin',
    description: 'Geometric hexagonal force field',
    category: 'SKIN',
    costCurrency: 'BOSS_TOKENS',
    costAmount: 40,
  },
  {
    offerId: 'offer_skin_void_star',
    itemId: 'void_star',
    name: 'Void Star Skin',
    description: 'Pulsating black hole core',
    category: 'SKIN',
    costCurrency: 'BOSS_TOKENS',
    costAmount: 75,
  },
  {
    offerId: 'offer_skin_celestial_prime_gems',
    itemId: 'celestial_prime',
    name: 'Celestial Prime Skin',
    description: 'Exclusive astral core',
    category: 'SKIN',
    costCurrency: 'PREMIUM_GEMS',
    costAmount: 300,
  },
  {
    offerId: 'offer_trail_ember_sparks',
    itemId: 'ember_sparks',
    name: 'Ember Sparks Trail',
    description: 'Luminous ember spark particles',
    category: 'TRAIL',
    costCurrency: 'BOSS_TOKENS',
    costAmount: 30,
  },
  {
    offerId: 'offer_trail_neon_ribbon',
    itemId: 'neon_ribbon',
    name: 'Neon Ribbon Trail',
    description: 'Liquid light ribbon in class color',
    category: 'TRAIL',
    costCurrency: 'BOSS_TOKENS',
    costAmount: 50,
  },
  {
    offerId: 'offer_trail_cosmic_dust_tokens',
    itemId: 'cosmic_dust',
    name: 'Cosmic Dust Trail',
    description: 'Galactic glitter dust trail',
    category: 'TRAIL',
    costCurrency: 'BOSS_TOKENS',
    costAmount: 90,
  },
  {
    offerId: 'offer_trail_cosmic_dust_gems',
    itemId: 'cosmic_dust',
    name: 'Cosmic Dust Trail (Gems)',
    description: 'Galactic glitter dust trail',
    category: 'TRAIL',
    costCurrency: 'PREMIUM_GEMS',
    costAmount: 200,
  },
  {
    offerId: 'offer_boost_xp_magnet',
    itemId: 'boost_xp_magnet',
    name: 'XP Magnet & Focus Boost',
    description: '+35% XP pickup radius & +15% bonus XP for the next run',
    category: 'BOOST',
    costCurrency: 'BOSS_TOKENS',
    costAmount: 10,
  },
  {
    offerId: 'offer_boost_starter_perk',
    itemId: 'boost_starter_perk',
    name: 'Starter Perk Boost',
    description: 'Start the run directly with 1 random class perk at level 1',
    category: 'BOOST',
    costCurrency: 'BOSS_TOKENS',
    costAmount: 15,
  },
];

export const SEASON_CONFIG: SeasonConfig = {
  id: 'season_1',
  name: 'Season 1: Void Awakening',
  startsAt: Date.UTC(2026, 0, 1),
  endsAt: Date.UTC(2027, 0, 1),
  premiumPassGemCost: 500,
};

export const BATTLE_PASS_TIERS: readonly BattlePassTierDefinition[] = [
  {
    tier: 1,
    requiredXp: 100,
    freeReward: { type: 'BOSS_TOKENS', amount: 5, label: '5 Boss Tokens' },
    premiumReward: { type: 'PREMIUM_GEMS', amount: 50, label: '50 Gems' },
  },
  {
    tier: 2,
    requiredXp: 250,
    freeReward: { type: 'BOOST', itemId: 'boost_xp_magnet', label: '1x XP Magnet' },
    premiumReward: { type: 'COSMETIC', itemId: 'cyber_hex', label: 'Cyber Hex Skin' },
  },
  {
    tier: 3,
    requiredXp: 450,
    freeReward: { type: 'BOSS_TOKENS', amount: 10, label: '10 Boss Tokens' },
    premiumReward: { type: 'PREMIUM_GEMS', amount: 50, label: '50 Gems' },
  },
  {
    tier: 4,
    requiredXp: 700,
    freeReward: { type: 'BOOST', itemId: 'boost_starter_perk', label: '1x Starter Perk' },
    premiumReward: { type: 'COSMETIC', itemId: 'neon_ribbon', label: 'Neon Ribbon Trail' },
  },
  {
    tier: 5,
    requiredXp: 1000,
    freeReward: { type: 'COSMETIC', itemId: 'plasma_vortex', label: 'Plasma Vortex Skin' },
    premiumReward: { type: 'PREMIUM_GEMS', amount: 100, label: '100 Gems' },
  },
  {
    tier: 6,
    requiredXp: 1350,
    freeReward: { type: 'BOSS_TOKENS', amount: 15, label: '15 Boss Tokens' },
    premiumReward: { type: 'PREMIUM_GEMS', amount: 75, label: '75 Gems' },
  },
  {
    tier: 7,
    requiredXp: 1750,
    freeReward: { type: 'BOOST', itemId: 'boost_xp_magnet', label: '1x XP Magnet' },
    premiumReward: { type: 'COSMETIC', itemId: 'void_star', label: 'Void Star Skin' },
  },
  {
    tier: 8,
    requiredXp: 2200,
    freeReward: { type: 'BOSS_TOKENS', amount: 20, label: '20 Boss Tokens' },
    premiumReward: { type: 'PREMIUM_GEMS', amount: 100, label: '100 Gems' },
  },
  {
    tier: 9,
    requiredXp: 2700,
    freeReward: { type: 'BOOST', itemId: 'boost_starter_perk', label: '1x Starter Perk' },
    premiumReward: { type: 'COSMETIC', itemId: 'cosmic_dust', label: 'Cosmic Dust Trail' },
  },
  {
    tier: 10,
    requiredXp: 3300,
    freeReward: { type: 'COSMETIC', itemId: 'ember_sparks', label: 'Ember Sparks Trail' },
    premiumReward: { type: 'COSMETIC', itemId: 'celestial_prime', label: 'Celestial Prime Skin' },
  },
];

export function getCurrentBattlePassTier(
  seasonXp: number,
  tiers: readonly BattlePassTierDefinition[] = BATTLE_PASS_TIERS,
): number {
  let highestReached = 0;
  for (const tierDef of tiers) {
    if (seasonXp >= tierDef.requiredXp) {
      if (tierDef.tier > highestReached) {
        highestReached = tierDef.tier;
      }
    }
  }
  return highestReached;
}

export function validateCosmeticsCatalog(
  offers: readonly ShopOfferDefinition[] = SHOP_OFFERS,
  tiers: readonly BattlePassTierDefinition[] = BATTLE_PASS_TIERS,
): void {
  for (const offer of offers) {
    const item = COSMETIC_ITEMS[offer.itemId];
    const isBoost = offer.category === 'BOOST' || item?.category === 'BOOST';
    if (isBoost && offer.costCurrency === 'PREMIUM_GEMS') {
      throw new Error(
        `Pay-to-win violation in shop offer ${offer.offerId}: gameplay boost cannot be sold for premium gems.`,
      );
    }
  }

  for (const tierDef of tiers) {
    const item = tierDef.premiumReward.itemId
      ? COSMETIC_ITEMS[tierDef.premiumReward.itemId]
      : undefined;
    const isBoost = tierDef.premiumReward.type === 'BOOST' || item?.category === 'BOOST';
    if (isBoost) {
      throw new Error(
        `Pay-to-win violation in tier ${tierDef.tier}: premium track cannot reward gameplay boosts.`,
      );
    }
  }
}

// Module load validation
validateCosmeticsCatalog();
