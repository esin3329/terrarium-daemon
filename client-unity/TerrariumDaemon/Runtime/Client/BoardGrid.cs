using System;
using System.Collections.Generic;
using UnityEngine;
using TerrariumDaemon.Shared;

namespace TerrariumDaemon.Client
{
    /// <summary>A 6×4 grid of CellViews. mirror=true flips columns so two boards' front lines face each other.</summary>
    public class BoardGrid
    {
        readonly CellView[,] _cells = new CellView[BattleEngine.GridCols, BattleEngine.GridRows];
        readonly Dictionary<string, CellView> _byUnit = new Dictionary<string, CellView>();
        readonly Dictionary<string, int> _maxHp = new Dictionary<string, int>();
        readonly bool _mirror;

        public static float Width(float cell, float gap) => BattleEngine.GridCols * cell + (BattleEngine.GridCols - 1) * gap;
        public static float Height(float cell, float gap) => BattleEngine.GridRows * cell + (BattleEngine.GridRows - 1) * gap;

        public BoardGrid(Transform parent, float x, float y, float cell, float gap, bool interactive, bool mirror,
            Action<CellView, UnityEngine.EventSystems.PointerEventData.InputButton> onClick = null)
        {
            _mirror = mirror;
            for (int gx = 0; gx < BattleEngine.GridCols; gx++)
                for (int gy = 0; gy < BattleEngine.GridRows; gy++)
                {
                    int col = mirror ? BattleEngine.GridCols - 1 - gx : gx;
                    // Row 0 is drawn at the top.
                    float px = x + col * (cell + gap);
                    float py = y + (BattleEngine.GridRows - 1 - gy) * (cell + gap);
                    var c = CellView.Create(parent, gx, gy, px, py, cell, interactive);
                    if (onClick != null) c.Clicked = onClick;
                    _cells[gx, gy] = c;
                }
        }

        public void ShowBoard(TerrariumBoard board)
        {
            _byUnit.Clear();
            _maxHp.Clear();
            foreach (var c in _cells) c.Show(null, 0, 0, 0);
            if (board == null) return;
            foreach (var u in board.units)
            {
                if (u.x < 0 || u.x >= BattleEngine.GridCols || u.y < 0 || u.y >= BattleEngine.GridRows) continue;
                var c = _cells[u.x, u.y];
                c.Show(u.role, u.level, u.hp, u.hp);
                _byUnit[u.id] = c;
                _maxHp[u.id] = u.hp;
            }
        }

        public CellView CellFor(string unitId) { _byUnit.TryGetValue(unitId, out var c); return c; }

        public void SetHp(string unitId, int hp)
        {
            if (_byUnit.TryGetValue(unitId, out var c)) c.SetHp(hp, _maxHp[unitId]);
        }

        public bool IsDead(string unitId, int hp) => _byUnit.ContainsKey(unitId) && hp <= 0;
    }
}
