using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using UnityEngine;
using UnityEngine.EventSystems;

namespace TerrariumDaemon.Client
{
    /// <summary>
    /// Turns the player window into a borderless, transparent, always-on-top strip that sits on the bottom
    /// 15% of the primary monitor's work area (above the taskbar). Mouse clicks pass through to the desktop
    /// except where the cursor is over our own UI. Windows standalone builds only; elsewhere it does nothing,
    /// so the game still runs normally in the Editor.
    /// Requires: Built-in RP (or URP with alpha kept), camera background alpha 0, and the player settings
    /// applied by "Terrarium Daemon > Apply Overlay Player Settings".
    /// </summary>
    public class DesktopOverlayWindow : MonoBehaviour
    {
        [Range(0.05f, 0.5f)] public float heightFraction = 0.15f;
        public bool clickThroughOutsideUi = true;

        public static int OverlayWidth { get; private set; } = 1920;
        public static int OverlayHeight { get; private set; } = 162;

#if UNITY_STANDALONE_WIN && !UNITY_EDITOR
        const int GWL_STYLE = -16, GWL_EXSTYLE = -20;
        const uint WS_POPUP = 0x80000000, WS_VISIBLE = 0x10000000;
        const uint WS_EX_LAYERED = 0x00080000, WS_EX_TRANSPARENT = 0x00000020, WS_EX_TOOLWINDOW = 0x00000080, WS_EX_TOPMOST = 0x00000008;
        const uint SWP_SHOWWINDOW = 0x0040, SWP_FRAMECHANGED = 0x0020, SWP_NOMOVE = 0x0002, SWP_NOSIZE = 0x0001, SWP_NOACTIVATE = 0x0010;
        const uint SPI_GETWORKAREA = 0x0030;
        static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);

        [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
        [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
        [StructLayout(LayoutKind.Sequential)] struct MARGINS { public int Left, Right, Top, Bottom; }
        delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hWnd, System.Text.StringBuilder s, int max);
        [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW", ExactSpelling = true)] static extern IntPtr SetWindowLongPtr64(IntPtr hWnd, int idx, IntPtr v);
        [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW", ExactSpelling = true)] static extern IntPtr GetWindowLongPtr64(IntPtr hWnd, int idx);
        [DllImport("user32.dll", EntryPoint = "SetWindowLongW", ExactSpelling = true)] static extern int SetWindowLong32(IntPtr hWnd, int idx, int v);
        [DllImport("user32.dll", EntryPoint = "GetWindowLongW", ExactSpelling = true)] static extern int GetWindowLong32(IntPtr hWnd, int idx);
        [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr hWnd, out RECT r);
        [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int w, int h, uint flags);
        [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint action, uint param, ref RECT r, uint winIni);
        [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
        [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr hWnd, ref POINT p);
        [DllImport("dwmapi.dll")] static extern int DwmExtendFrameIntoClientArea(IntPtr hWnd, ref MARGINS m);

        static uint GetStyle(IntPtr hwnd, int index) => IntPtr.Size == 8
            ? unchecked((uint)GetWindowLongPtr64(hwnd, index).ToInt64())
            : unchecked((uint)GetWindowLong32(hwnd, index));

        static void SetStyle(IntPtr hwnd, int index, uint style)
        {
            if (IntPtr.Size == 8) SetWindowLongPtr64(hwnd, index, new IntPtr((long)style));
            else SetWindowLong32(hwnd, index, unchecked((int)style));
        }

        IntPtr _hwnd;
        bool _passThrough;
        readonly List<RaycastResult> _hits = new List<RaycastResult>();

        static IntPtr FindOwnWindow()
        {
            uint myPid = (uint)System.Diagnostics.Process.GetCurrentProcess().Id;
            IntPtr found = IntPtr.Zero;
            EnumWindows((h, _) =>
            {
                GetWindowThreadProcessId(h, out uint pid);
                if (pid != myPid) return true;
                var sb = new System.Text.StringBuilder(64);
                GetClassName(h, sb, sb.Capacity);
                if (sb.ToString() == "UnityWndClass") { found = h; return false; }
                return true;
            }, IntPtr.Zero);
            return found;
        }

        void Start()
        {
            _hwnd = FindOwnWindow();
            if (_hwnd == IntPtr.Zero) { Debug.LogWarning("[Overlay] Unity window not found"); return; }

            var work = new RECT();
            SystemParametersInfo(SPI_GETWORKAREA, 0, ref work, 0);
            int width = work.Right - work.Left;
            int height = Mathf.Max(120, Mathf.RoundToInt((work.Bottom - work.Top) * heightFraction));
            OverlayWidth = width; OverlayHeight = height;
            Screen.SetResolution(width, height, FullScreenMode.Windowed);

            SetStyle(_hwnd, GWL_STYLE, (WS_POPUP | WS_VISIBLE));
            SetStyle(_hwnd, GWL_EXSTYLE, (WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_TOPMOST));
            var margins = new MARGINS { Left = -1, Right = -1, Top = -1, Bottom = -1 };
            DwmExtendFrameIntoClientArea(_hwnd, ref margins); // per-pixel alpha from the swap chain
            SetWindowPos(_hwnd, HWND_TOPMOST, work.Left, work.Bottom - height, width, height, SWP_FRAMECHANGED | SWP_SHOWWINDOW);
        }

        void Update()
        {
            if (_hwnd == IntPtr.Zero || !clickThroughOutsideUi) return;
            bool overUi = IsCursorOverUi();
            if (overUi == !_passThrough) return;
            _passThrough = !overUi;
            uint ex = GetStyle(_hwnd, GWL_EXSTYLE);
            ex = _passThrough ? (ex | WS_EX_TRANSPARENT) : (ex & ~WS_EX_TRANSPARENT);
            SetStyle(_hwnd, GWL_EXSTYLE, ex);
            SetWindowPos(_hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED);
        }

        /// <summary>Uses the OS cursor (Unity gets no mouse events while the window is click-through).</summary>
        bool IsCursorOverUi()
        {
            if (EventSystem.current == null || !GetCursorPos(out POINT p) || !ScreenToClient(_hwnd, ref p)) return false;
            if (!GetClientRect(_hwnd, out RECT client)) return false;
            float clientW = client.Right - client.Left;
            float clientH = client.Bottom - client.Top;
            if (clientW <= 0 || clientH <= 0) return false;
            float ux = p.X * (Screen.width / clientW);
            float uy = Screen.height - p.Y * (Screen.height / clientH);
            var data = new PointerEventData(EventSystem.current) { position = new Vector2(ux, uy) };
            _hits.Clear();
            EventSystem.current.RaycastAll(data, _hits);
            return _hits.Count > 0;
        }
#else
        void Start()
        {
            OverlayWidth = Screen.width;
            OverlayHeight = Screen.height;
        }
#endif
    }
}
