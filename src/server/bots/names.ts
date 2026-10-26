export const BOT_NAMES: readonly string[] = [
  'Aegis',
  'Valkyrie',
  'Zephyr',
  'Kaelen',
  'Nyx',
  'Orion',
  'Solas',
  'Vex',
  'Lyra',
  'Draven',
  'Astra',
  'Cypher',
  'Thane',
  'Seraph',
  'Kira',
  'Bastion',
  'Riven',
  'Nova',
  'Garrick',
  'Freya',
  'Talon',
  'Echo',
  'Valen',
  'Sora',
];

export function pickBotName(
  usedNames: Iterable<string>,
  rng: () => number = Math.random
): string {
  const used = new Set(usedNames);
  const available = BOT_NAMES.filter((name) => !used.has(name));
  if (available.length > 0) {
    const idx = Math.floor(rng() * available.length) % available.length;
    return available[idx];
  }
  const base = BOT_NAMES[Math.floor(rng() * BOT_NAMES.length) % BOT_NAMES.length];
  let suffix = 2;
  while (used.has(`${base}-${suffix}`)) {
    suffix++;
  }
  return `${base}-${suffix}`;
}
