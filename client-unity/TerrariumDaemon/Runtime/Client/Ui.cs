using System;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.UI;

namespace TerrariumDaemon.Client
{
    /// <summary>Small helpers to build uGUI from code, so the client needs no scene or prefab files.</summary>
    public static class Ui
    {
        static Font _font;
        public static Font Font
        {
            get
            {
                if (_font == null)
                    _font = Font.CreateDynamicFontFromOSFont(new[] { "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans CJK KR", "Arial" }, 14);
                return _font;
            }
        }

        public static readonly Color PanelBg = new Color(0.07f, 0.10f, 0.08f, 0.86f);
        public static readonly Color EmptyCell = new Color(0.22f, 0.25f, 0.22f, 0.55f);
        public static readonly Color ButtonBg = new Color(0.20f, 0.34f, 0.24f, 0.95f);
        public static readonly Color TextColor = new Color(0.90f, 0.95f, 0.88f, 1f);

        public static Color RoleColor(string role)
        {
            switch (role)
            {
                case Shared.Roles.Producer: return new Color(0.33f, 0.70f, 0.33f, 0.95f);
                case Shared.Roles.Predator: return new Color(0.82f, 0.33f, 0.25f, 0.95f);
                case Shared.Roles.Guardian: return new Color(0.38f, 0.45f, 0.85f, 0.95f);
                default: return EmptyCell;
            }
        }

        public static string RoleShort(string role)
        {
            switch (role)
            {
                case Shared.Roles.Producer: return "생";
                case Shared.Roles.Predator: return "포";
                case Shared.Roles.Guardian: return "방";
                default: return "";
            }
        }

        /// <summary>Creates a child RectTransform anchored at the parent's bottom-left corner.</summary>
        public static RectTransform Rect(Transform parent, string name, float x, float y, float w, float h)
        {
            var go = new GameObject(name, typeof(RectTransform));
            var rt = (RectTransform)go.transform;
            rt.SetParent(parent, false);
            rt.anchorMin = rt.anchorMax = rt.pivot = Vector2.zero;
            rt.anchoredPosition = new Vector2(x, y);
            rt.sizeDelta = new Vector2(w, h);
            return rt;
        }

        public static Image Panel(Transform parent, string name, float x, float y, float w, float h, Color color)
        {
            var img = Rect(parent, name, x, y, w, h).gameObject.AddComponent<Image>();
            img.color = color;
            return img;
        }

        public static Text Label(Transform parent, string text, float x, float y, float w, float h, int size = 13,
            TextAnchor align = TextAnchor.MiddleLeft)
        {
            var t = Rect(parent, "Label", x, y, w, h).gameObject.AddComponent<Text>();
            t.font = Font;
            t.fontSize = size;
            t.color = TextColor;
            t.alignment = align;
            t.horizontalOverflow = HorizontalWrapMode.Overflow;
            t.verticalOverflow = VerticalWrapMode.Truncate;
            t.raycastTarget = false;
            t.text = text;
            return t;
        }

        public static Button MakeButton(Transform parent, string text, float x, float y, float w, float h, Action onClick)
        {
            var img = Panel(parent, "Button:" + text, x, y, w, h, ButtonBg);
            var b = img.gameObject.AddComponent<Button>();
            b.targetGraphic = img;
            b.onClick.AddListener(() => onClick());
            Label(img.transform, text, 0, 0, w, h, 13, TextAnchor.MiddleCenter);
            return b;
        }

        public static ScrollRect VerticalScroll(Transform parent, float x, float y, float w, float h)
        {
            // A transparent raycast target keeps wheel and drag working between rows.
            var root = Panel(parent, "ScrollView", x, y, w, h, Color.clear);
            var scroll = root.gameObject.AddComponent<ScrollRect>();
            var viewport = Rect(root.transform, "Viewport", 0, 0, 0, 0);
            viewport.anchorMax = Vector2.one;
            viewport.gameObject.AddComponent<RectMask2D>();

            var content = Rect(viewport, "Content", 0, 0, 0, 0);
            content.anchorMin = content.pivot = new Vector2(0, 1);
            content.anchorMax = Vector2.one;
            var layout = content.gameObject.AddComponent<VerticalLayoutGroup>();
            layout.childAlignment = TextAnchor.UpperLeft;
            layout.childControlWidth = layout.childControlHeight = true;
            layout.childForceExpandWidth = true;
            layout.childForceExpandHeight = false;
            layout.spacing = 4;
            var fitter = content.gameObject.AddComponent<ContentSizeFitter>();
            fitter.verticalFit = ContentSizeFitter.FitMode.PreferredSize;

            scroll.viewport = viewport;
            scroll.content = content;
            scroll.horizontal = false;
            scroll.vertical = true;
            scroll.scrollSensitivity = 30;
            scroll.movementType = ScrollRect.MovementType.Clamped;
            return scroll;
        }

        /// <summary>Makes sure an EventSystem exists, using whichever input backend the project has enabled.</summary>
        public static void EnsureEventSystem()
        {
            if (EventSystem.current != null) return;
            var go = new GameObject("EventSystem", typeof(EventSystem));
#if ENABLE_INPUT_SYSTEM && TD_INPUT_SYSTEM
            go.AddComponent<UnityEngine.InputSystem.UI.InputSystemUIInputModule>();
#else
            go.AddComponent<StandaloneInputModule>();
#endif
        }
    }

    /// <summary>One square of a 6×4 grid: colour by role, label, HP bar, left/right click.</summary>
    public class CellView : MonoBehaviour, IPointerClickHandler
    {
        public int X, Y;
        public Action<CellView, PointerEventData.InputButton> Clicked;

        Image _bg;
        Image _sprite;
        Text _label;
        RectTransform _hpFill;
        float _size;
        Color _base;
        bool _dead;

        public static CellView Create(Transform parent, int x, int y, float px, float py, float size, bool interactive)
        {
            var bg = Ui.Panel(parent, "Cell " + x + "," + y, px, py, size, size, Ui.EmptyCell);
            bg.raycastTarget = interactive;
            var cell = bg.gameObject.AddComponent<CellView>();
            cell.X = x; cell.Y = y; cell._bg = bg; cell._size = size;
            cell._sprite = Ui.Panel(bg.transform, "Creature", 2, 6, size - 4, size - 8, Color.white);
            cell._sprite.preserveAspect = true;
            cell._sprite.raycastTarget = false;
            cell._label = Ui.Label(bg.transform, "", 0, 3, size, size - 3, Mathf.RoundToInt(size * 0.38f), TextAnchor.MiddleCenter);
            cell._label.gameObject.AddComponent<Shadow>().effectDistance = new Vector2(1, -1);
            var hpBack = Ui.Panel(bg.transform, "HpBack", 2, 2, size - 4, 3, new Color(0, 0, 0, 0.5f));
            hpBack.raycastTarget = false;
            var fill = Ui.Panel(hpBack.transform, "HpFill", 0, 0, size - 4, 3, new Color(0.95f, 0.85f, 0.3f, 1f));
            fill.raycastTarget = false;
            cell._hpFill = fill.rectTransform;
            cell.Show(null, 0, 0, 0);
            return cell;
        }

        public void Show(string role, int level, int hp, int maxHp)
        {
            var rc = Ui.RoleColor(role);
            var sprite = TerrariumAssets.CreatureSprite(role, level);
            bool hasArt = sprite != null;
            _sprite.sprite = sprite;
            _sprite.enabled = hasArt;
            _base = hasArt ? new Color(rc.r * 0.35f, rc.g * 0.35f, rc.b * 0.35f, 0.90f) : rc;
            _bg.color = _base;
            _label.rectTransform.anchoredPosition = new Vector2(hasArt ? 2 : 0, 3);
            _label.alignment = hasArt ? TextAnchor.UpperLeft : TextAnchor.MiddleCenter;
            _label.fontSize = hasArt ? Mathf.Clamp(Mathf.RoundToInt(_size * 0.25f), 9, 14) : Mathf.RoundToInt(_size * 0.38f);
            _label.text = role == null ? "" : (hasArt ? "L" : Ui.RoleShort(role)) + level;
            _hpFill.parent.gameObject.SetActive(role != null && maxHp > 0);
            SetHp(hp, maxHp);
        }

        public void SetHp(int hp, int maxHp)
        {
            float frac = maxHp > 0 ? Mathf.Clamp01((float)hp / maxHp) : 0;
            _hpFill.sizeDelta = new Vector2((_size - 4) * frac, 3);
            // A living unit may be flashing until the replay calls Restore.
            bool dead = hp <= 0 && (maxHp > 0 || _sprite.enabled);
            if (dead || _dead) Restore(dead);
            else _sprite.color = Color.white;
        }

        public void Flash(Color c) { _bg.color = c; }
        public void Restore(bool dead)
        {
            _dead = dead;
            _bg.color = dead ? new Color(0.15f, 0.15f, 0.15f, 0.7f) : _base;
            _sprite.color = dead ? new Color(0.35f, 0.35f, 0.35f, 0.6f) : Color.white;
        }

        public void OnPointerClick(PointerEventData e) { if (Clicked != null) Clicked(this, e.button); }
    }
}
