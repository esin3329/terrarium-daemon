using System;
using System.Collections.Generic;

namespace TerrariumDaemon.Shared
{
    /// <summary>
    /// C# port of the server's src/shared/battle.ts. It must stay bit-for-bit identical:
    /// same RNG (mulberry32), same IEEE double maths, same JavaScript rounding, same unit order.
    /// Tests/EditMode/EngineParityTests.cs replays golden cases exported from the TypeScript engine.
    /// Never use UnityEngine.Random, Mathf or float here.
    /// </summary>
    public static class BattleEngine
    {
        public const int EngineVersion = 2;
        public const int GridCols = 6;
        public const int GridRows = 4;
        public const int MaxUnits = GridCols * GridRows;
        public const long MaxOfflineSeconds = 24 * 60 * 60;
        public const int MaxTicks = 60;

        public const double GuardianDamageReduction = 0.2;
        public const double GuardianReflectRatio = 0.25;
        public const int PredatorUpkeepBiomassPerLevelMin = 1;

        public const int WinBiomass = 180, WinSpores = 25, LossBiomass = 45, LossSpores = 5;

        /// <summary>JavaScript Math.round: halves round toward +infinity (C# Math.Round would use banker's rounding).</summary>
        public static double JsRound(double v)
        {
            double f = Math.Floor(v);
            return v - f >= 0.5 ? f + 1 : f;
        }

        static double RolePowerMult(string role)
        {
            switch (role)
            {
                case Roles.Predator: return 1.25;
                case Roles.Guardian: return 1.15;
                default: return 0.8;
            }
        }

        public static List<string> ValidateBoard(TerrariumBoard board)
        {
            var errors = new List<string>();
            var units = board.units ?? new List<TerrariumUnit>();
            if (units.Count == 0) errors.Add("board has no units");
            if (units.Count > MaxUnits) errors.Add("board has more than " + MaxUnits + " units");
            var ids = new HashSet<string>();
            var cells = new HashSet<int>();
            foreach (var u in units)
            {
                if (string.IsNullOrEmpty(u.id) || u.id.Length > 32) errors.Add("unit id must be a string of 1..32 characters");
                if (Array.IndexOf(Roles.All, u.role) < 0) errors.Add("invalid unit role");
                if (u.level < UnitRules.MinUnitLevel || u.level > UnitRules.MaxUnitLevel) errors.Add("invalid unit level");
                if (!ids.Add(u.id)) errors.Add("duplicate unit id \"" + u.id + "\"");
                if (u.x < 0 || u.x >= GridCols || u.y < 0 || u.y >= GridRows)
                {
                    errors.Add("unit \"" + u.id + "\" is outside the 6x4 grid");
                    continue;
                }
                if (!cells.Add(u.y * GridCols + u.x)) errors.Add("cell (" + u.x + "," + u.y + ") is occupied twice");
            }
            return errors;
        }

        public static int ComputePowerRating(TerrariumBoard board)
        {
            double sum = 0;
            foreach (var u in board.units) // same order as Array.reduce: floating-point sums are order-sensitive
            {
                double positionMult = u.role == Roles.Guardian && u.x <= 1 ? 1.1 : 1;
                sum = sum + (u.hp * 0.4 + u.atk * 2.2) * (1 + u.level * 0.12) * RolePowerMult(u.role) * positionMult;
            }
            return (int)JsRound(sum);
        }

        public static OfflineYield CalculateOfflineYield(TerrariumBoard board, long lastSyncedAtSec, long nowSec, int colonyLevel = 1)
        {
            long elapsed = Math.Max(0, Math.Min(MaxOfflineSeconds, nowSec - lastSyncedAtSec));
            double minutes = elapsed / 60.0;
            // Mirror TS: base + reduce(sum, 0) — sum first, then add the base.
            double producerBiomass = 0, producerSpores = 0, upkeepPerMin = 0;
            int leaves = 0, remains = 0, appetite = 0;
            foreach (var u in board.units)
            {
                if (u.role == Roles.Producer)
                {
                    leaves += u.level;
                    producerBiomass += 3 * u.level;
                    producerSpores += 0.5 * u.level;
                }
                else if (u.role == Roles.Guardian) appetite += u.level;
                else if (u.role == Roles.Predator)
                {
                    remains += u.level;
                    upkeepPerMin += PredatorUpkeepBiomassPerLevelMin * u.level;
                }
            }
            int grazed = Math.Min(leaves, appetite);
            int organic = grazed + remains;
            int nutrients = Math.Min(5, Math.Min(leaves / 2, organic));
            // Match the weakest-link threshold in forestBalance, including missing roles.
            int prey = grazed / 2;
            int capacity = colonyLevel >= 8 ? 7 : colonyLevel >= 4 ? 6 : 5;
            double load = leaves >= 2 ? Math.Min(leaves / 2.0, organic) : 0;
            bool Fits(int a, int b) => Math.Min(a, b) > 0 && 5 * Math.Min(a, b) >= 4 * Math.Max(a, b);
            bool stable = Fits(leaves, appetite) && Fits(prey, remains) && load > 0 && 5 * capacity >= 4 * load;
            double biomassPerMin = 4 + producerBiomass + nutrients + (stable ? 1 : 0);
            double sporesPerMin = 1 + producerSpores;

            long gross = (long)Math.Floor(minutes * biomassPerMin);
            long upkeep = Math.Min(gross, (long)Math.Floor(minutes * upkeepPerMin));
            return new OfflineYield
            {
                elapsedSeconds = elapsed,
                biomassEarned = gross - upkeep,
                sporesEarned = (long)Math.Floor(minutes * sporesPerMin),
                biomassUpkeep = upkeep,
            };
        }

        /// <summary>mulberry32, identical to the TypeScript createRng.</summary>
        public sealed class Rng
        {
            uint _a;
            public Rng(int seed) { _a = unchecked((uint)seed); }

            public double Next()
            {
                unchecked
                {
                    _a = _a + 0x6d2b79f5u;
                    uint t = (_a ^ (_a >> 15)) * (1u | _a);
                    t = (t + (t ^ (t >> 7)) * (61u | t)) ^ t;
                    return (t ^ (t >> 14)) / 4294967296.0;
                }
            }
        }

        static int CompareOrdinal(string a, string b)
        {
            // JS `<` on strings compares UTF-16 code units, which is what string.CompareOrdinal does.
            int c = string.CompareOrdinal(a, b);
            return c < 0 ? -1 : c > 0 ? 1 : 0;
        }

        static List<TerrariumUnit> CanonicalTeam(TerrariumBoard board)
        {
            var team = new List<TerrariumUnit>(board.units.Count);
            foreach (var u in board.units) team.Add(u.Clone());
            // Stable sort (JS Array.prototype.sort is stable); List.Sort is not, so keep the original index.
            var indexed = new List<KeyValuePair<int, TerrariumUnit>>();
            for (int i = 0; i < team.Count; i++) indexed.Add(new KeyValuePair<int, TerrariumUnit>(i, team[i]));
            indexed.Sort((p, q) =>
            {
                var a = p.Value; var b = q.Value;
                int c = a.x - b.x;
                if (c == 0) c = a.y - b.y;
                if (c == 0) c = CompareOrdinal(a.id, b.id);
                return c != 0 ? c : p.Key - q.Key;
            });
            var result = new List<TerrariumUnit>(team.Count);
            foreach (var p in indexed) result.Add(p.Value);
            return result;
        }

        static List<TerrariumUnit> Alive(List<TerrariumUnit> team)
        {
            var list = new List<TerrariumUnit>();
            foreach (var u in team) if (u.hp > 0) list.Add(u);
            return list;
        }

        static int NextAliveIndex(List<TerrariumUnit> team, int startIdx)
        {
            for (int offset = 0; offset < team.Count; offset++)
            {
                int idx = (startIdx + offset) % team.Count;
                if (team[idx].hp > 0) return idx;
            }
            return -1;
        }

        static TerrariumUnit PickTarget(List<TerrariumUnit> candidates, Rng rng)
        {
            var pool = new List<TerrariumUnit>();
            foreach (var u in candidates) if (u.role == Roles.Guardian) pool.Add(u);
            if (pool.Count == 0)
            {
                int frontX = int.MaxValue;
                foreach (var u in candidates) frontX = Math.Min(frontX, u.x);
                foreach (var u in candidates) if (u.x == frontX) pool.Add(u);
            }
            return pool[(int)Math.Floor(rng.Next() * pool.Count)];
        }

        static BattleLogEntry Strike(int tick, string side, TerrariumUnit actor, TerrariumUnit target, Rng rng)
        {
            int roll = actor.atk <= 0 ? 0 : Math.Max(1, (int)JsRound(actor.atk * (0.9 + rng.Next() * 0.25)));
            int damage = roll;
            int reflected = 0;
            if (roll > 0 && target.role == Roles.Guardian)
            {
                damage = Math.Max(1, (int)JsRound(roll * (1 - GuardianDamageReduction)));
                reflected = (int)JsRound(damage * GuardianReflectRatio);
            }
            target.hp = Math.Max(0, target.hp - damage);
            actor.hp = Math.Max(0, actor.hp - reflected);
            return new BattleLogEntry
            {
                tick = tick,
                actorSide = side,
                actorId = actor.id,
                targetId = target.id,
                damage = damage,
                targetRemainingHp = target.hp,
                reflected = reflected,
                actorRemainingHp = actor.hp,
            };
        }

        /// <summary>Same boards + same seed => identical outcome and log as the server. Inputs are not mutated.</summary>
        public static AsyncBattleOutcome ResolveAsyncBattle(TerrariumBoard attackerBoard, TerrariumBoard defenderBoard, int rngSeed)
        {
            var rng = new Rng(rngSeed);
            var atkTeam = CanonicalTeam(attackerBoard);
            var defTeam = CanonicalTeam(defenderBoard);
            var log = new List<BattleLogEntry>();

            int atkCursor = 0, defCursor = 0;
            int tick = 0;
            while (tick < MaxTicks)
            {
                if (Alive(atkTeam).Count == 0 || Alive(defTeam).Count == 0) break;
                tick += 1;
                for (int s = 0; s < 2; s++)
                {
                    bool attacking = s == 0;
                    var actors = attacking ? atkTeam : defTeam;
                    int actorIdx = NextAliveIndex(actors, attacking ? atkCursor : defCursor);
                    var targets = Alive(attacking ? defTeam : atkTeam);
                    if (actorIdx == -1 || targets.Count == 0) break;
                    if (attacking) atkCursor = (actorIdx + 1) % atkTeam.Count;
                    else defCursor = (actorIdx + 1) % defTeam.Count;
                    var actor = actors[actorIdx];
                    log.Add(Strike(tick, attacking ? Sides.Attacker : Sides.Defender, actor, PickTarget(targets, rng), rng));
                }
            }

            int attackerSurvivors = Alive(atkTeam).Count;
            int defenderSurvivors = Alive(defTeam).Count;
            bool attackerWon = attackerSurvivors > 0 && defenderSurvivors == 0;
            return new AsyncBattleOutcome
            {
                rngSeed = rngSeed,
                winnerSide = attackerWon ? Sides.Attacker : Sides.Defender,
                totalTicks = tick,
                rewardBiomass = attackerWon ? WinBiomass : LossBiomass,
                rewardSpores = attackerWon ? WinSpores : LossSpores,
                attackerSurvivors = attackerSurvivors,
                defenderSurvivors = defenderSurvivors,
                log = log,
            };
        }
    }
}
