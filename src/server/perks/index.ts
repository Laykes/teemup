import { aoeSplashHandler } from './dd/aoeSplash.js';
import { chainHandler } from './dd/chain.js';
import { dashResetHandler } from './dd/dashReset.js';
import { executeHandler } from './dd/execute.js';
import { multishotHandler } from './dd/multishot.js';
import {
  hasteHandler,
  magnetHandler,
  powerHandler,
  swiftHandler,
  vitalityHandler,
} from './generic/genericPerks.js';
import { cdrAuraHandler } from './heal/cdrAura.js';
import { hotZoneHandler } from './heal/hotZone.js';
import { multiboltHandler } from './heal/multibolt.js';
import { overhealBeamHandler } from './heal/overhealBeam.js';
import { tetherHandler } from './heal/tether.js';
import { bloodlustHandler } from './tank/bloodlust.js';
import { colossusHandler } from './tank/colossus.js';
import { gravityTauntHandler } from './tank/gravityTaunt.js';
import { seismicHandler } from './tank/seismic.js';
import { thornsHandler } from './tank/thorns.js';
import type { PerkHandler } from './types.js';

// Adding a perk: (1) entry in src/shared/perks.ts, (2) constants in src/shared/config/perks.ts, (3) handler file + entry here. tests/perkRegistry.test.ts guards consistency.
const handlersList: PerkHandler[] = [
  // DD
  aoeSplashHandler,
  multishotHandler,
  chainHandler,
  dashResetHandler,
  executeHandler,

  // HEAL
  hotZoneHandler,
  overhealBeamHandler,
  tetherHandler,
  cdrAuraHandler,
  multiboltHandler,

  // TANK
  bloodlustHandler,
  thornsHandler,
  gravityTauntHandler,
  colossusHandler,
  seismicHandler,

  // GENERIC
  vitalityHandler,
  swiftHandler,
  powerHandler,
  hasteHandler,
  magnetHandler,
];

export const PERK_HANDLERS: ReadonlyMap<string, PerkHandler> = new Map(
  handlersList.map((h) => [h.id, h])
);

export function getPerkHandler(id: string): PerkHandler | undefined {
  return PERK_HANDLERS.get(id);
}

export * from './types.js';
