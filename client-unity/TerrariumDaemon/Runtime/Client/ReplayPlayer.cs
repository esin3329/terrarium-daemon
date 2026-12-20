using System.Collections;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.UI;
using TerrariumDaemon.Shared;

namespace TerrariumDaemon.Client
{
    /// <summary>
    /// Plays a battle as a ~30 second highlight. The fight is recomputed locally from the two frozen boards
    /// and the rng_seed; the server only stores the seed and the result.
    /// </summary>
    public class ReplayPlayer : MonoBehaviour
    {
        public const float TargetSeconds = 30f;

        BoardGrid _attacker, _defender;
        Text _caption, _line;
        RectTransform _progress;
        float _progressWidth;
        Coroutine _running;

        public bool IsPlaying => _running != null;
        public SoundEffects Sfx { get; set; }

        public void Build(Transform panel, float x, float y)
        {
            const float cell = 24, gap = 2;
            float gw = BoardGrid.Width(cell, gap), gh = BoardGrid.Height(cell, gap);
            float top = y + 34;
            _attacker = new BoardGrid(panel, x, top, cell, gap, false, false);
            Ui.Label(panel, "VS", x + gw, top, 40, gh, 14, TextAnchor.MiddleCenter);
            _defender = new BoardGrid(panel, x + gw + 40, top, cell, gap, false, true);
            _caption = Ui.Label(panel, "리플레이 대기 중", x, top + gh + 2, gw * 2 + 40, 16, 12, TextAnchor.MiddleCenter);
            _line = Ui.Label(panel, "", x, y + 10, gw * 2 + 40, 20, 12, TextAnchor.MiddleCenter);
            _progressWidth = gw * 2 + 40;
            var back = Ui.Panel(panel, "ProgressBack", x, y + 2, _progressWidth, 4, new Color(0, 0, 0, 0.4f));
            back.raycastTarget = false;
            var fill = Ui.Panel(back.transform, "Progress", 0, 0, 0, 4, new Color(0.6f, 0.9f, 0.5f, 1f));
            fill.raycastTarget = false;
            _progress = fill.rectTransform;
        }

        public void Play(string title, TerrariumBoard attackerBoard, TerrariumBoard defenderBoard, int seed, string expectedWinner, bool viewerIsAttacker = true)
        {
            var outcome = BattleEngine.ResolveAsyncBattle(attackerBoard, defenderBoard, seed);
            if (expectedWinner != null && outcome.winnerSide != expectedWinner)
                Debug.LogWarning("[Replay] Local engine disagrees with the server result. Engine versions may differ.");
            if (_running != null) StopCoroutine(_running);
            _running = StartCoroutine(Run(title, attackerBoard, defenderBoard, outcome, expectedWinner, viewerIsAttacker));
        }

        IEnumerator Run(string title, TerrariumBoard atkBoard, TerrariumBoard defBoard, AsyncBattleOutcome o, string expectedWinner, bool viewerIsAttacker)
        {
            _attacker.ShowBoard(atkBoard);
            _defender.ShowBoard(defBoard);
            _caption.text = title;
            float step = Mathf.Clamp(TargetSeconds / Mathf.Max(1, o.log.Count), 0.08f, 1.2f);
            var yellow = new Color(1f, 0.9f, 0.35f, 1f);
            var red = new Color(1f, 0.3f, 0.3f, 1f);

            for (int i = 0; i < o.log.Count; i++)
            {
                var e = o.log[i];
                if (Sfx != null) Sfx.Play("attack", 0.75f);
                if (e.reflected > 0 && Sfx != null) Sfx.Play("reflect", 0.85f);
                bool atk = e.actorSide == Sides.Attacker;
                var actorGrid = atk ? _attacker : _defender;
                var targetGrid = atk ? _defender : _attacker;
                var actorCell = actorGrid.CellFor(e.actorId);
                var targetCell = targetGrid.CellFor(e.targetId);

                if (actorCell != null) actorCell.Flash(yellow);
                if (targetCell != null)
                {
                    targetCell.Flash(red);
                    targetCell.PlayHitFx("fx_slash", "-" + e.damage, new Color(1f, 0.52f, 0.45f, 1f));
                }
                if (e.reflected > 0 && actorCell != null)
                    actorCell.PlayHitFx("fx_reflect", "반사 -" + e.reflected, new Color(0.55f, 0.88f, 1f, 1f));
                targetGrid.SetHp(e.targetId, e.targetRemainingHp);
                actorGrid.SetHp(e.actorId, e.actorRemainingHp);
                _line.text = e.tick + "틱  " + (atk ? "공격" : "방어") + " " + e.actorId + " → " + e.targetId + "  -" + e.damage +
                             (e.reflected > 0 ? "  (반사 " + e.reflected + ")" : "");
                _progress.sizeDelta = new Vector2(_progressWidth * (i + 1) / o.log.Count, 4);

                yield return new WaitForSeconds(step * 0.6f);
                if (actorCell != null) actorCell.Restore(e.actorRemainingHp <= 0);
                if (targetCell != null) targetCell.Restore(e.targetRemainingHp <= 0);
                yield return new WaitForSeconds(step * 0.4f);
            }

            bool won = o.winnerSide == Sides.Attacker;
            bool viewerWon = viewerIsAttacker ? won : o.winnerSide == Sides.Defender;
            if (Sfx != null) Sfx.Play(viewerWon ? "win" : "loss");
            _line.text = (won ? "침공 성공" : "방어 성공") + "  ·  보상 바이오매스 " + o.rewardBiomass + " / 포자 " + o.rewardSpores +
                         (expectedWinner != null && expectedWinner != o.winnerSide ? "  ·  ⚠ 서버 결과와 다름" : "");
            _running = null;
        }
    }
}
