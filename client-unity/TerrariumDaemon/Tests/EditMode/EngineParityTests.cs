using System;
using System.Collections.Generic;
using NUnit.Framework;
using UnityEditor;
using UnityEngine;
using TerrariumDaemon.Net;
using TerrariumDaemon.Shared;

namespace TerrariumDaemon.Tests
{
    /// <summary>
    /// Replays golden cases exported from the server's TypeScript engine (scripts/export-golden.ts).
    /// If any case differs, the client would show a replay that does not match the server's result.
    /// </summary>
    public class EngineParityTests
    {
        [Serializable] class BattleCase { public TerrariumBoard attacker; public TerrariumBoard defender; public int seed; public AsyncBattleOutcome expected; }
        [Serializable] class YieldCase { public TerrariumBoard board; public long lastSyncedAt; public long now; public int colonyLevel; public OfflineYield expected; }
        [Serializable] class PowerCase { public TerrariumBoard board; public int expected; }
        [Serializable] class UnitRuleCase { public string role; public int level, hp, atk, biomass, spores; }
        [Serializable] class Golden { public int engineVersion; public List<BattleCase> battles; public List<YieldCase> yields; public List<PowerCase> powers; public List<UnitRuleCase> unitRules; }

        static Golden _golden;

        [Test]
        public void SyncReadsEcosystemAndMissionState()
        {
            var response = JsonUtility.FromJson<SyncResponse>(
                "{\"soil\":{\"leaves\":61,\"organic\":32,\"nutrients\":120},\"care\":{\"revision\":7,\"level\":4}," +
                "\"progress\":{\"daily\":{\"raids\":3,\"wins\":2,\"claims\":1},\"lifetime\":{\"claims\":12},\"resetInSeconds\":900}," +
                "\"raidCooldownSeconds\":42,\"syncedAtMs\":1700000000123}");
            Assert.AreEqual(61, response.soil.leaves);
            Assert.AreEqual(32, response.soil.organic);
            Assert.AreEqual(120, response.soil.nutrients);
            Assert.AreEqual(7, response.care.revision);
            Assert.AreEqual(4, response.care.level);
            Assert.AreEqual(3, response.progress.daily.raids);
            Assert.AreEqual(2, response.progress.daily.wins);
            Assert.AreEqual(1, response.progress.daily.claims);
            Assert.AreEqual(12, response.progress.lifetime.claims);
            Assert.AreEqual(900, response.progress.resetInSeconds);
            Assert.AreEqual(42, response.raidCooldownSeconds);
            Assert.AreEqual(1700000000123L, response.syncedAtMs);
        }

        [Test]
        public void PlainSyncOmitsFeed()
        {
            var json = JsonUtility.ToJson(new SyncRequest { userId = "guest", board = new TerrariumBoard() });
            StringAssert.DoesNotContain("\"feed\"", json);
        }

        [Test]
        public void DecomposerFeedOmitsUnitId()
        {
            var json = JsonUtility.ToJson(new DecomposerFeedSyncRequest
            {
                userId = "guest", board = new TerrariumBoard(),
                feed = new DecomposerFeedRequest { revision = 5 }
            });
            StringAssert.Contains("\"feed\"", json);
            StringAssert.Contains("\"role\":\"DECOMPOSER\"", json);
            StringAssert.Contains("\"revision\":5", json);
            StringAssert.DoesNotContain("\"unitId\"", json);
        }

        [Test]
        public void UnitFeedIncludesTargetAndRevision()
        {
            var json = JsonUtility.ToJson(new UnitFeedSyncRequest
            {
                userId = "guest", board = new TerrariumBoard(),
                feed = new UnitFeedRequest { role = Roles.Guardian, unitId = "g1", revision = 6 }
            });
            StringAssert.Contains("\"feed\"", json);
            StringAssert.Contains("\"role\":\"GUARDIAN\"", json);
            StringAssert.Contains("\"unitId\":\"g1\"", json);
            StringAssert.Contains("\"revision\":6", json);
        }

        [Test]
        public void AccountWithoutSnapshotReadsStarterTotals()
        {
            var state = JsonUtility.FromJson<AccountStateResponse>(
                "{\"ok\":true,\"userId\":\"guest\",\"hasSnapshot\":false,\"totals\":{\"biomass\":100},\"syncedAt\":0}");
            Assert.IsTrue(state.ok);
            Assert.IsFalse(state.hasSnapshot);
            Assert.AreEqual("guest", state.userId);
            Assert.AreEqual(100L, state.totals.biomass);
        }

        [Test]
        public void AccountWithSnapshotReadsBoardAndEcosystem()
        {
            var state = JsonUtility.FromJson<AccountStateResponse>(
                "{\"ok\":true,\"userId\":\"guest\",\"hasSnapshot\":true,\"board\":{\"biomeId\":\"moss\",\"units\":[]}," +
                "\"powerRating\":45,\"soil\":{\"nutrients\":125},\"care\":{\"revision\":2},\"totals\":{\"spores\":9}," +
                "\"syncedAt\":1700000000,\"syncedAtMs\":1700000000123,\"progress\":{\"daily\":{\"wins\":4}},\"raidCooldownSeconds\":23}");
            Assert.IsTrue(state.hasSnapshot);
            Assert.AreEqual("moss", state.board.biomeId);
            Assert.AreEqual(45, state.powerRating);
            Assert.AreEqual(125, state.soil.nutrients);
            Assert.AreEqual(2, state.care.revision);
            Assert.AreEqual(9L, state.totals.spores);
            Assert.AreEqual(1700000000L, state.syncedAt);
            Assert.AreEqual(1700000000123L, state.syncedAtMs);
            Assert.AreEqual(4, state.progress.daily.wins);
            Assert.AreEqual(23, state.raidCooldownSeconds);
        }

        static Golden Load()
        {
            if (_golden != null) return _golden;
            var guids = AssetDatabase.FindAssets("battle-golden t:TextAsset");
            Assert.IsNotEmpty(guids, "battle-golden.json not found");
            var text = AssetDatabase.LoadAssetAtPath<TextAsset>(AssetDatabase.GUIDToAssetPath(guids[0])).text;
            _golden = JsonUtility.FromJson<Golden>(text);
            return _golden;
        }

        [Test]
        public void EngineVersionMatchesGolden() => Assert.AreEqual(BattleEngine.EngineVersion, Load().engineVersion);

        [Test]
        public void UnitRulesMatchServer()
        {
            var cases = Load().unitRules;
            Assert.AreEqual(30, cases.Count);
            foreach (var c in cases)
            {
                var stats = UnitRules.GetUnitStats(c.role, c.level);
                var cost = UnitRules.GetUnitTotalCost(c.role, c.level);
                var label = c.role + " level " + c.level;
                Assert.AreEqual(c.hp, stats.hp, label);
                Assert.AreEqual(c.atk, stats.atk, label);
                Assert.AreEqual(c.biomass, cost.biomass, label);
                Assert.AreEqual(c.spores, cost.spores, label);
            }
        }

        [Test]
        public void StarterBoardFitsBudget()
        {
            var cost = UnitRules.GetBoardCost(UnitRules.CreateStarterBoard());
            Assert.LessOrEqual(cost.biomass, UnitRules.StarterBudgetBiomass);
            Assert.LessOrEqual(cost.spores, UnitRules.StarterBudgetSpores);
        }

        [Test]
        public void BattlesMatchServerExactly()
        {
            var g = Load();
            Assert.Greater(g.battles.Count, 0);
            foreach (var c in g.battles)
            {
                var got = BattleEngine.ResolveAsyncBattle(c.attacker, c.defender, c.seed);
                Assert.AreEqual(JsonUtility.ToJson(c.expected), JsonUtility.ToJson(got), "seed " + c.seed);
            }
        }

        [Test]
        public void OfflineYieldMatchesServer()
        {
            foreach (var c in Load().yields)
                Assert.AreEqual(JsonUtility.ToJson(c.expected), JsonUtility.ToJson(BattleEngine.CalculateOfflineYield(c.board, c.lastSyncedAt, c.now, c.colonyLevel)));
        }

        [Test]
        public void PowerRatingMatchesServer()
        {
            foreach (var c in Load().powers)
                Assert.AreEqual(c.expected, BattleEngine.ComputePowerRating(c.board));
        }

        [Test]
        public void JsRoundDiffersFromBankersRounding()
        {
            Assert.AreEqual(3, BattleEngine.JsRound(2.5));
            Assert.AreEqual(-2, BattleEngine.JsRound(-2.5));
        }

        [Test]
        public void ResolveDoesNotMutateInputs()
        {
            var c = Load().battles[0];
            var before = JsonUtility.ToJson(c.attacker) + JsonUtility.ToJson(c.defender);
            BattleEngine.ResolveAsyncBattle(c.attacker, c.defender, c.seed);
            Assert.AreEqual(before, JsonUtility.ToJson(c.attacker) + JsonUtility.ToJson(c.defender));
        }

        [Test]
        public void InboxJsonParses()
        {
            const string json = "{\"userId\":\"alice\",\"unclaimedBattles\":[{\"battleId\":\"b1\",\"attackerId\":\"alice\",\"defenderId\":\"bob\"," +
                "\"rngSeed\":7,\"winnerSide\":\"ATTACKER\",\"reward\":{\"biomass\":180,\"spores\":25},\"createdAt\":1," +
                "\"attackerBoard\":{\"biomeId\":\"m\",\"units\":[{\"id\":\"a\",\"role\":\"GUARDIAN\",\"level\":1,\"hp\":10,\"atk\":1,\"x\":0,\"y\":0}]}," +
                "\"defenderBoard\":{\"biomeId\":\"n\",\"units\":[]}}],\"defenseReports\":[]}";
            var r = JsonUtility.FromJson<InboxResponse>(json);
            Assert.AreEqual(1, r.unclaimedBattles.Count);
            Assert.AreEqual("GUARDIAN", r.unclaimedBattles[0].attackerBoard.units[0].role);
            Assert.AreEqual(180, r.unclaimedBattles[0].reward.biomass);
        }
    }
}
