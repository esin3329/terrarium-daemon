export type BiomeId = 'moss-cave' | 'amber-marsh' | 'titan-grove';

export interface BiomeInfo {
  id: BiomeId;
  name: string;
  tagline: string;
  unlockLevels: number;
}

export const DEFAULT_BIOME_ID: BiomeId = 'moss-cave';
export const BIOMES: readonly BiomeInfo[] = [
  { id: 'moss-cave', name: '이끼 동굴', tagline: '촉촉한 이끼와 포자가 자라는 기본 서식지', unlockLevels: 0 },
  { id: 'amber-marsh', name: '호박 습지', tagline: '따뜻한 호박빛 안개가 감도는 성숙한 습지', unlockLevels: 12 },
  { id: 'titan-grove', name: '거목의 숲', tagline: '고대 거목과 태양문이 어우러진 최상위 테라리움', unlockLevels: 20 },
] as const;

export function isKnownBiome(id: unknown): id is BiomeId {
  return BIOMES.some(info => info.id === id);
}

export function getBiome(id: unknown): BiomeInfo {
  return BIOMES.find(info => info.id === id) ?? BIOMES[0];
}

export function boardTotalLevels(board: { units?: Array<{ level: number }> } | null | undefined): number {
  return board?.units?.reduce((total, unit) => total + unit.level, 0) ?? 0;
}

export function isBiomeUnlocked(id: BiomeId, totalLevels: number, unlockedIds?: Iterable<string>): boolean {
  return totalLevels >= getBiome(id).unlockLevels || new Set(unlockedIds).has(id);
}

export function unlockedBiomes(totalLevels: number, unlockedIds?: Iterable<string>): BiomeId[] {
  const remembered = new Set(unlockedIds);
  return BIOMES.filter(info => totalLevels >= info.unlockLevels || remembered.has(info.id)).map(info => info.id);
}
