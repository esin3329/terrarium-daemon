import { describe, expect, it } from 'vitest';
import {
  BIOMES, DEFAULT_BIOME_ID, boardTotalLevels, getBiome, isBiomeUnlocked, isKnownBiome, unlockedBiomes,
} from '../src/shared/biomes.js';

describe('biome catalog', () => {
  it('orders localized biomes by unlock level', () => {
    expect(DEFAULT_BIOME_ID).toBe('moss-cave');
    expect(BIOMES.map(({ id, name, unlockLevels }) => [id, name, unlockLevels])).toEqual([
      ['moss-cave', '이끼 동굴', 0], ['amber-marsh', '호박 습지', 12], ['titan-grove', '거목의 숲', 20],
    ]);
    for (const info of BIOMES) {
      expect(isKnownBiome(info.id)).toBe(true);
      expect(getBiome(info.id)).toBe(info);
      expect(info.tagline.length).toBeGreaterThan(0);
    }
    for (const id of [undefined, null, 'unknown', 12, ['moss-cave']]) {
      expect(isKnownBiome(id)).toBe(false);
      expect(getBiome(id).id).toBe(DEFAULT_BIOME_ID);
    }
  });

  it('sums only board unit levels and tolerates missing boards', () => {
    for (const board of [undefined, null, {}, { units: [] }]) expect(boardTotalLevels(board)).toBe(0);
    expect(boardTotalLevels({ units: [{ level: 5 }, { level: 7 }] })).toBe(12);
  });

  it('opens at inclusive thresholds and remembers restored biomes independently', () => {
    expect(isBiomeUnlocked('moss-cave', 0)).toBe(true);
    expect(isBiomeUnlocked('amber-marsh', 11)).toBe(false);
    expect(isBiomeUnlocked('amber-marsh', 12)).toBe(true);
    expect(isBiomeUnlocked('titan-grove', 19)).toBe(false);
    expect(isBiomeUnlocked('titan-grove', 20)).toBe(true);
    expect(unlockedBiomes(0)).toEqual(['moss-cave']);
    expect(unlockedBiomes(12)).toEqual(['moss-cave', 'amber-marsh']);
    const all = unlockedBiomes(20);
    expect(all).toEqual(['moss-cave', 'amber-marsh', 'titan-grove']);
    expect(isBiomeUnlocked('amber-marsh', 1, new Set(all))).toBe(true);
    expect(unlockedBiomes(1, all.values())).toEqual(all);
    expect(unlockedBiomes(0, ['bad', 'titan-grove'])).toEqual(['moss-cave', 'titan-grove']);
  });
});
