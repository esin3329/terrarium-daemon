using System;
using System.Collections.Generic;

namespace TerrariumDaemon.Shared
{
    /// <summary>Role names match the server strings exactly ("PRODUCER", "PREDATOR", "GUARDIAN").</summary>
    public static class Roles
    {
        public const string Producer = "PRODUCER";
        public const string Predator = "PREDATOR";
        public const string Guardian = "GUARDIAN";
        public static readonly string[] All = { Producer, Predator, Guardian };
    }

    public static class Sides
    {
        public const string Attacker = "ATTACKER";
        public const string Defender = "DEFENDER";
    }

    // Plain public fields so JsonUtility (Unity) and System.Text.Json (IncludeFields) both map the
    // server's camelCase JSON without extra attributes.

    [Serializable]
    public class UnitStats { public int hp; public int atk; }

    [Serializable]
    public class ResourceCost { public int biomass; public int spores; }

    [Serializable]
    public class TerrariumUnit
    {
        public string id;
        public string role;
        public int level;
        public int hp;
        public int atk;
        /// <summary>Column 0..5. Column 0 is the front line.</summary>
        public int x;
        /// <summary>Row 0..3.</summary>
        public int y;

        public TerrariumUnit Clone()
        {
            return new TerrariumUnit { id = id, role = role, level = level, hp = hp, atk = atk, x = x, y = y };
        }
    }

    [Serializable]
    public class TerrariumBoard
    {
        public string biomeId;
        public List<TerrariumUnit> units = new List<TerrariumUnit>();
    }

    [Serializable]
    public class OfflineYield
    {
        public long elapsedSeconds;
        public long biomassEarned;
        public long sporesEarned;
        public long biomassUpkeep;
    }

    [Serializable]
    public class BattleLogEntry
    {
        public int tick;
        public string actorSide;
        public string actorId;
        public string targetId;
        public int damage;
        public int targetRemainingHp;
        public int reflected;
        public int actorRemainingHp;
    }

    [Serializable]
    public class AsyncBattleOutcome
    {
        public int rngSeed;
        public string winnerSide;
        public int totalTicks;
        public int rewardBiomass;
        public int rewardSpores;
        public int attackerSurvivors;
        public int defenderSurvivors;
        public List<BattleLogEntry> log = new List<BattleLogEntry>();
    }
}
