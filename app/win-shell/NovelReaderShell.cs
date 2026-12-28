using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace NovelReaderShell
{
    static class Program
    {
        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

        internal static bool IsAllowedLoopbackHttp(string rawUrl, out Uri parsed)
        {
            parsed = null;
            if (string.IsNullOrWhiteSpace(rawUrl)) return false;
            Uri u;
            if (!Uri.TryCreate(rawUrl, UriKind.Absolute, out u)) return false;
            if (!string.Equals(u.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase)) return false;
            if (!string.IsNullOrEmpty(u.UserInfo)) return false;
            if (!string.Equals(u.Host, "127.0.0.1", StringComparison.OrdinalIgnoreCase) &&
                !string.Equals(u.Host, "localhost", StringComparison.OrdinalIgnoreCase)) return false;
            parsed = u;
            return true;
        }

        [STAThread]
        static void Main(string[] args)
        {
            try { SetProcessDpiAwarenessContext(new IntPtr(-4)); }
            catch
            {
                try { SetProcessDPIAware(); } catch { }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            string url = args.Length > 0 ? args[0] : "http://127.0.0.1:17890/";
            string userDataDir = args.Length > 1 ? args[1] : Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "NovelReader",
                "webview2-profile"
            );
            string initBg = args.Length > 2 ? args[2] : "#f6f5f9";

            Uri startUri;
            if (!IsAllowedLoopbackHttp(url, out startUri))
            {
                MessageBox.Show("Invalid NovelReader URL.", "NovelReader", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            Application.Run(new MainForm(startUri.AbsoluteUri, userDataDir, initBg));
        }
    }

    public class MainForm : Form
    {
        private const int WM_NCCALCSIZE = 0x0083;
        private const int WM_NCHITTEST = 0x0084;
        private const int WM_NCLBUTTONDOWN = 0x00A1;
        private const int HTCAPTION = 2;

        private const int HTLEFT = 10;
        private const int HTRIGHT = 11;
        private const int HTTOP = 12;
        private const int HTTOPLEFT = 13;
        private const int HTTOPRIGHT = 14;
        private const int HTBOTTOM = 15;
        private const int HTBOTTOMLEFT = 16;
        private const int HTBOTTOMRIGHT = 17;

        private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
        private const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
        private const int DWMWCP_ROUND = 2;

        private const int SM_CXFRAME = 32;
        private const int SM_CYFRAME = 33;
        private const int SM_CXPADDEDBORDER = 92;

        private const int RESIZE_BORDER = 6;

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct NCCALCSIZE_PARAMS
        {
            public RECT rgrc0;
            public RECT rgrc1;
            public RECT rgrc2;
            public IntPtr lppos;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MARGINS
        {
            public int cxLeftWidth;
            public int cxRightWidth;
            public int cyTopHeight;
            public int cyBottomHeight;
        }

        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        [DllImport("dwmapi.dll")]
        private static extern int DwmExtendFrameIntoClientArea(IntPtr hwnd, ref MARGINS margins);

        [DllImport("user32.dll")]
        private static extern bool IsZoomed(IntPtr hwnd);

        [DllImport("user32.dll")]
        private static extern int GetSystemMetrics(int nIndex);

        [DllImport("user32.dll")]
        private static extern bool ReleaseCapture();

        [DllImport("user32.dll")]
        private static extern IntPtr SendMessage(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool DestroyIcon(IntPtr handle);

        private readonly string startUrl;
        private readonly string userDataDir;
        private readonly WebView2 webView;
        private bool isDarkTheme;

        public MainForm(string url, string userDataDir, string initBg)
        {
            this.startUrl = url;
            this.userDataDir = userDataDir;

            Color bg = ParseHexColor(initBg, Color.FromArgb(246, 245, 249));
            this.isDarkTheme = (bg.R + bg.G + bg.B) < 380;

            this.Text = "NovelReader";
            Rectangle wa = Screen.PrimaryScreen.WorkingArea;
            int targetW = (int)(wa.Width * 0.82);
            int targetH = (int)(wa.Height * 0.86);
            if (targetW < 1100) targetW = Math.Min(1100, wa.Width - 40);
            if (targetH < 740) targetH = Math.Min(740, wa.Height - 40);
            if (targetW > wa.Width - 40) targetW = wa.Width - 40;
            if (targetH > wa.Height - 40) targetH = wa.Height - 40;
            this.Size = new Size(Math.Max(640, targetW), Math.Max(480, targetH));
            this.MinimumSize = new Size(Math.Min(760, wa.Width), Math.Min(520, wa.Height));
            this.StartPosition = FormStartPosition.Manual;
            this.Location = new Point(wa.Left + (wa.Width - this.Width) / 2, wa.Top + (wa.Height - this.Height) / 2);
            this.FormBorderStyle = FormBorderStyle.Sizable;
            this.ControlBox = true;
            this.MinimizeBox = true;
            this.MaximizeBox = true;
            this.BackColor = bg;
            this.Padding = new Padding(5, 4, 5, 5);

            try { this.Icon = BuildAppIcon(); } catch { }

            this.webView = new WebView2();
            this.webView.Dock = DockStyle.Fill;
            this.webView.DefaultBackgroundColor = bg;
            this.Controls.Add(this.webView);

            this.SizeChanged += OnFormSizeChanged;
            this.Load += OnFormLoad;
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            ApplyDwmAttributes();
        }

        private void ApplyDwmAttributes()
        {
            try
            {
                int roundPref = DWMWCP_ROUND;
                DwmSetWindowAttribute(this.Handle, DWMWA_WINDOW_CORNER_PREFERENCE, ref roundPref, sizeof(int));
            }
            catch { }

            try
            {
                MARGINS margins = new MARGINS { cxLeftWidth = 0, cxRightWidth = 0, cyTopHeight = 1, cyBottomHeight = 0 };
                DwmExtendFrameIntoClientArea(this.Handle, ref margins);
            }
            catch { }

            ApplyDarkAttribute(this.isDarkTheme);
        }

        private void ApplyDarkAttribute(bool dark)
        {
            try
            {
                int val = dark ? 1 : 0;
                DwmSetWindowAttribute(this.Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref val, sizeof(int));
            }
            catch { }
        }

        private void OnFormSizeChanged(object sender, EventArgs e)
        {
            bool max = this.WindowState == FormWindowState.Maximized;
            this.Padding = max ? Padding.Empty : new Padding(5, 4, 5, 5);
            try
            {
                if (this.webView.CoreWebView2 != null)
                {
                    this.webView.CoreWebView2.PostWebMessageAsString(max ? "state:max" : "state:normal");
                }
            }
            catch { }
        }

        private async void OnFormLoad(object sender, EventArgs e)
        {
            try
            {
                Directory.CreateDirectory(this.userDataDir);
                CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, this.userDataDir, null);
                await this.webView.EnsureCoreWebView2Async(env);

                CoreWebView2 core = this.webView.CoreWebView2;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.AreDefaultContextMenusEnabled = true;
                core.Settings.AreDevToolsEnabled = true;
                core.Settings.AreBrowserAcceleratorKeysEnabled = true;

                Uri expectedStartUri;
                string expectedOrigin = Program.IsAllowedLoopbackHttp(this.startUrl, out expectedStartUri)
                    ? expectedStartUri.GetLeftPart(UriPartial.Authority)
                    : "";

                await core.AddScriptToExecuteOnDocumentCreatedAsync(
                    "if (location.origin === '" + expectedOrigin.Replace("'", "") + "') window.__NOVELREADER_SHELL__ = true;"
                );

                core.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs args)
                {
                    string rawUri = args.Uri ?? "";
                    Uri target;
                    if (!Uri.TryCreate(rawUri, UriKind.Absolute, out target)) return;
                    bool isHttp = string.Equals(target.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase) ||
                                  string.Equals(target.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase);
                    Uri loopbackCheck;
                    if (isHttp && !Program.IsAllowedLoopbackHttp(target.AbsoluteUri, out loopbackCheck))
                    {
                        args.Handled = true;
                        try
                        {
                            Process.Start(new ProcessStartInfo(target.AbsoluteUri) { UseShellExecute = true });
                        }
                        catch { }
                    }
                };

                core.WebMessageReceived += delegate(object s, CoreWebView2WebMessageReceivedEventArgs args)
                {
                    Uri srcUri;
                    if (!Program.IsAllowedLoopbackHttp(core.Source, out srcUri) ||
                        !string.Equals(srcUri.GetLeftPart(UriPartial.Authority), expectedOrigin, StringComparison.OrdinalIgnoreCase))
                    {
                        return;
                    }
                    string msg = null;
                    try { msg = args.TryGetWebMessageAsString(); } catch { return; }
                    if (string.IsNullOrEmpty(msg)) return;

                    if (msg == "win:min")
                    {
                        this.WindowState = FormWindowState.Minimized;
                    }
                    else if (msg == "win:max")
                    {
                        this.WindowState = this.WindowState == FormWindowState.Maximized
                            ? FormWindowState.Normal
                            : FormWindowState.Maximized;
                    }
                    else if (msg == "win:close")
                    {
                        this.Close();
                    }
                    else if (msg == "win:drag")
                    {
                        ReleaseCapture();
                        SendMessage(this.Handle, WM_NCLBUTTONDOWN, new IntPtr(HTCAPTION), IntPtr.Zero);
                    }
                    else if (msg.StartsWith("theme:", StringComparison.Ordinal))
                    {
                        string[] parts = msg.Split(':');
                        if (parts.Length >= 2)
                        {
                            Color next = ParseHexColor(parts[1], this.BackColor);
                            this.BackColor = next;
                            this.webView.DefaultBackgroundColor = next;
                        }
                        if (parts.Length >= 3)
                        {
                            this.isDarkTheme = parts[2] == "1";
                            ApplyDarkAttribute(this.isDarkTheme);
                        }
                    }
                };

                core.Navigate(this.startUrl);
            }
            catch (Exception ex)
            {
                MessageBox.Show("WebView2 初始化失败：\n" + ex.Message, "NovelReader", MessageBoxButtons.OK, MessageBoxIcon.Error);
                this.Close();
            }
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_NCCALCSIZE && m.WParam != IntPtr.Zero)
            {
                if (IsZoomed(this.Handle))
                {
                    NCCALCSIZE_PARAMS p = (NCCALCSIZE_PARAMS)Marshal.PtrToStructure(m.LParam, typeof(NCCALCSIZE_PARAMS));
                    int pad = GetSystemMetrics(SM_CXPADDEDBORDER);
                    int cx = GetSystemMetrics(SM_CXFRAME) + pad;
                    int cy = GetSystemMetrics(SM_CYFRAME) + pad;
                    p.rgrc0.Left += cx;
                    p.rgrc0.Top += cy;
                    p.rgrc0.Right -= cx;
                    p.rgrc0.Bottom -= cy;
                    Marshal.StructureToPtr(p, m.LParam, false);
                }
                m.Result = IntPtr.Zero;
                return;
            }

            if (m.Msg == WM_NCHITTEST)
            {
                base.WndProc(ref m);
                if (this.WindowState == FormWindowState.Normal)
                {
                    int x = unchecked((short)((long)m.LParam & 0xFFFF));
                    int y = unchecked((short)(((long)m.LParam >> 16) & 0xFFFF));
                    Point pt = this.PointToClient(new Point(x, y));

                    bool left = pt.X <= RESIZE_BORDER;
                    bool right = pt.X >= this.ClientSize.Width - RESIZE_BORDER;
                    bool top = pt.Y <= RESIZE_BORDER;
                    bool bottom = pt.Y >= this.ClientSize.Height - RESIZE_BORDER;

                    if (top && left) { m.Result = new IntPtr(HTTOPLEFT); return; }
                    if (top && right) { m.Result = new IntPtr(HTTOPRIGHT); return; }
                    if (bottom && left) { m.Result = new IntPtr(HTBOTTOMLEFT); return; }
                    if (bottom && right) { m.Result = new IntPtr(HTBOTTOMRIGHT); return; }
                    if (left) { m.Result = new IntPtr(HTLEFT); return; }
                    if (right) { m.Result = new IntPtr(HTRIGHT); return; }
                    if (top) { m.Result = new IntPtr(HTTOP); return; }
                    if (bottom) { m.Result = new IntPtr(HTBOTTOM); return; }
                }
                return;
            }

            base.WndProc(ref m);
        }

        private static Color ParseHexColor(string hex, Color fallback)
        {
            if (string.IsNullOrEmpty(hex)) return fallback;
            string s = hex.Trim().TrimStart('#');
            if (s.Length != 6) return fallback;
            try
            {
                int r = Convert.ToInt32(s.Substring(0, 2), 16);
                int g = Convert.ToInt32(s.Substring(2, 2), 16);
                int b = Convert.ToInt32(s.Substring(4, 2), 16);
                return Color.FromArgb(r, g, b);
            }
            catch
            {
                return fallback;
            }
        }

        private static Icon BuildAppIcon()
        {
            using (Bitmap bmp = new Bitmap(32, 32))
            using (Graphics g = Graphics.FromImage(bmp))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.Clear(Color.Transparent);

                using (GraphicsPath bgPath = new GraphicsPath())
                {
                    int r = 7;
                    bgPath.AddArc(1, 1, r * 2, r * 2, 180, 90);
                    bgPath.AddArc(31 - r * 2, 1, r * 2, r * 2, 270, 90);
                    bgPath.AddArc(31 - r * 2, 31 - r * 2, r * 2, r * 2, 0, 90);
                    bgPath.AddArc(1, 31 - r * 2, r * 2, r * 2, 90, 90);
                    bgPath.CloseFigure();
                    using (LinearGradientBrush brush = new LinearGradientBrush(
                        new Rectangle(0, 0, 32, 32),
                        Color.FromArgb(94, 80, 196),
                        Color.FromArgb(59, 130, 196),
                        45f))
                    {
                        g.FillPath(brush, bgPath);
                    }
                }

                using (Pen pen = new Pen(Color.White, 2f))
                {
                    pen.LineJoin = LineJoin.Round;
                    g.DrawRectangle(pen, 9, 7, 14, 18);
                    g.DrawLine(pen, 12, 12, 20, 12);
                    g.DrawLine(pen, 12, 16, 18, 16);
                }

                IntPtr hIcon = bmp.GetHicon();
                try
                {
                    using (Icon tmp = Icon.FromHandle(hIcon))
                    {
                        return (Icon)tmp.Clone();
                    }
                }
                finally
                {
                    DestroyIcon(hIcon);
                }
            }
        }
    }
}
