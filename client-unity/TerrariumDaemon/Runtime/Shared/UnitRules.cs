using System;

namespace TerrariumDaemon.Shared
{
    /// <summary>Mirrors src/shared/units.ts. Golden cases cover every role and level.</summary>
    public static class UnitRules
    {
        public const int MinUnitLevel = 1;
        public const int MaxUnitLevel = 10;
        public const int StarterBudgetBiomass = 500;
        public const int StarterBudgetSpores = 80;

        public static UnitStats GetUnitStats(string role, int level)
        {
            switch (role)
            {
                case Roles.Producer: return new UnitStats { hp = 30 + 8 * level, atk = 2 + level };
                case Roles.Predator: return new UnitStats { hp = 50 + 12 * level, atk = 10 + 4 * level };
                case Roles.Guardian: return new UnitStats { hp = 90 + 20 * level, atk = 4 + 2 * level };
                default: throw new ArgumentOutOfRangeException(nameof(role));
            }
        }

        public static ResourceCost GetUnitTotalCost(string role, int level)
        {
            int tri = level * (level - 1) / 2;
            switch (role)
            {
                case Roles.Producer: return new ResourceCost { biomass = 40 + 30 * tri, spores = 5 * tri };
                case Roles.Predator: return new ResourceCost { biomass = 70 + 50 * tri, spores = 10 + 10 * tri };
                case Roles.Guardian: return new ResourceCost { biomass = 60 + 45 * tri, spores = 5 + 8 * tri };
                default: throw new ArgumentOutOfRangeException(nameof(role));
            }
        }

        public static ResourceCost GetBoardCost(TerrariumBoard board)
        {
            var total = new ResourceCost();
            foreach (var unit in board.units)
            {
                var cost = GetUnitTotalCost(unit.role, unit.level);
                total.biomass += cost.biomass;
                total.spores += cost.spores;
            }
            return total;
        }

        public static TerrariumUnit HydrateUnit(TerrariumUnit unit)
        {
            var clone = unit.Clone();
            var stats = GetUnitStats(unit.role, unit.level);
            clone.hp = stats.hp;
            clone.atk = stats.atk;
            return clone;
        }

        public static TerrariumBoard HydrateBoard(TerrariumBoard board)
        {
            return new TerrariumBoard { biomeId = board.biomeId, units = board.units.ConvertAll(HydrateUnit) };
        }

        public static TerrariumUnit CreateUnit(string role, int level, int x, int y, string id = null)
        {
            var stats = GetUnitStats(role, level);
            return new TerrariumUnit
            {
                id = id ?? "u" + x + y, role = role, level = level, x = x, y = y, hp = stats.hp, atk = stats.atk
            };
        }

        public static TerrariumBoard CreateStarterBoard()
        {
            return new TerrariumBoard
            {
                biomeId = "moss-cave",
                units =
                {
                    CreateUnit(Roles.Guardian, 2, 0, 1),
                    CreateUnit(Roles.Guardian, 2, 0, 2),
                    CreateUnit(Roles.Predator, 2, 1, 1),
                    CreateUnit(Roles.Producer, 2, 3, 0),
                    CreateUnit(Roles.Producer, 2, 3, 3),
                }
            };
        }
    }
}
