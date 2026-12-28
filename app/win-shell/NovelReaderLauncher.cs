using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

namespace NovelReaderLauncher
{
    static class Program
    {
        private const int DEFAULT_PORT = 17890;
        private const int RESTART_EXIT_CODE = 75;

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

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

            string appRoot = AppDomain.CurrentDomain.BaseDirectory;
            string serverJs = Path.Combine(appRoot, "app", "server.js");
            if (!File.Exists(serverJs))
            {
                MessageBox.Show("未找到主程序文件 app\\server.js，请重新安装 NovelReader。", "NovelReader", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            string nodeExe = FindNodeExe(appRoot);
            if (string.IsNullOrEmpty(nodeExe))
            {
                MessageBox.Show("未找到 Node.js 运行时。请重新安装包含内置运行时的完整安装包，或安装 Node.js 18+。", "NovelReader", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            int port = DEFAULT_PORT;
            string extraArgs = BuildForwardArgs(args, ref port);
            string baseUrl = "http://127.0.0.1:" + port + "/";
            string dataDir = GetDataDir(args);
            string bgHex = ReadThemeBgHex(dataDir);

            // 若已有实例正在运行，直接拉起窗口后退出，避免端口冲突
            if (PingServer(baseUrl))
            {
                Process existingWin = StartWindow(appRoot, dataDir, baseUrl, bgHex);
                if (existingWin != null)
                {
                    existingWin.Dispose();
                }
                return;
            }

            RunManagedLoop(appRoot, nodeExe, serverJs, extraArgs, dataDir, baseUrl, bgHex);
        }

        private static void RunManagedLoop(string appRoot, string nodeExe, string serverJs, string extraArgs, string dataDir, string baseUrl, string bgHex)
        {
            Process activeWindow = null;

            while (true)
            {
                string nodeArgs = "\"" + serverJs + "\" --managed-restart" + extraArgs;
                ProcessStartInfo psi = new ProcessStartInfo(nodeExe, nodeArgs);
                psi.WorkingDirectory = appRoot;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.WindowStyle = ProcessWindowStyle.Hidden;

                Process nodeProc = null;
                try
                {
                    nodeProc = Process.Start(psi);
                }
                catch (Exception ex)
                {
                    MessageBox.Show("启动后台服务失败：\n" + ex.Message, "NovelReader", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return;
                }

                bool ready = false;
                for (int i = 0; i < 100; i++)
                {
                    if (nodeProc.HasExited) break;
                    if (PingServer(baseUrl))
                    {
                        ready = true;
                        break;
                    }
                    Thread.Sleep(150);
                }

                if (!ready)
                {
                    int code = nodeProc.HasExited ? nodeProc.ExitCode : -1;
                    try { if (!nodeProc.HasExited) nodeProc.Kill(); } catch { }
                    nodeProc.Dispose();
                    MessageBox.Show("NovelReader 服务未能正常就绪（退出码 " + code + "）。\n可能是端口被占用，可在设置或命令行使用 --port 指定其他端口。", "NovelReader", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return;
                }

                if (activeWindow == null || activeWindow.HasExited)
                {
                    if (activeWindow != null) activeWindow.Dispose();
                    activeWindow = StartWindow(appRoot, dataDir, baseUrl, bgHex);
                }

                // 仅使用 Browser 回退窗口时，无法准确追踪单标签关闭，直接交由后台托管
                if (activeWindow == null)
                {
                    nodeProc.Dispose();
                    return;
                }

                while (!activeWindow.HasExited && !nodeProc.HasExited)
                {
                    Thread.Sleep(250);
                }

                if (nodeProc.HasExited)
                {
                    int exitCode = nodeProc.ExitCode;
                    nodeProc.Dispose();
                    if (exitCode == RESTART_EXIT_CODE)
                    {
                        bgHex = ReadThemeBgHex(dataDir);
                        continue;
                    }
                    // 后台主动关闭（例如静默升级前触发 /api/app/shutdown）
                    TryCloseWindow(activeWindow);
                    activeWindow.Dispose();
                    return;
                }

                // 用户关闭了阅读器窗口：优雅停止后台 Node 进程
                if (activeWindow.HasExited)
                {
                    activeWindow.Dispose();
                    RequestShutdown(baseUrl);
                    if (!nodeProc.WaitForExit(2500))
                    {
                        try { nodeProc.Kill(); } catch { }
                    }
                    nodeProc.Dispose();
                    return;
                }
            }
        }

        private static string FindNodeExe(string appRoot)
        {
            string bundled = Path.Combine(appRoot, "runtime", "node.exe");
            if (File.Exists(bundled)) return bundled;
            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            string[] dirs = pathEnv.Split(';');
            foreach (string rawDir in dirs)
            {
                string dir = (rawDir ?? "").Trim().Trim('"');
                if (string.IsNullOrEmpty(dir)) continue;
                string candidate = Path.Combine(dir, "node.exe");
                if (File.Exists(candidate)) return candidate;
            }
            return null;
        }

        private static string BuildForwardArgs(string[] args, ref int port)
        {
            string envPort = Environment.GetEnvironmentVariable("NOVELREADER_PORT");
            int parsedEnv;
            if (!string.IsNullOrWhiteSpace(envPort) && int.TryParse(envPort.Trim(), out parsedEnv) && parsedEnv > 0 && parsedEnv <= 65535)
            {
                port = parsedEnv;
            }
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < args.Length; i++)
            {
                string a = args[i] ?? "";
                if (string.Equals(a, "--open", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(a, "--managed-restart", StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }
                if (string.Equals(a, "--port", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
                {
                    int parsed;
                    if (int.TryParse(args[i + 1], out parsed) && parsed > 0 && parsed <= 65535) port = parsed;
                }
                else if (a.StartsWith("--port=", StringComparison.OrdinalIgnoreCase))
                {
                    int parsed;
                    if (int.TryParse(a.Substring(7), out parsed) && parsed > 0 && parsed <= 65535) port = parsed;
                }
                sb.Append(" \"").Append(a.Replace("\"", "\\\"")).Append('"');
            }
            return sb.ToString();
        }

        private static string GetDataDir(string[] args)
        {
            for (int i = 0; i < args.Length - 1; i++)
            {
                if (string.Equals(args[i], "--data", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(args[i + 1]))
                {
                    return Path.GetFullPath(args[i + 1]);
                }
            }
            string env = Environment.GetEnvironmentVariable("NOVELREADER_DATA");
            if (!string.IsNullOrWhiteSpace(env)) return Path.GetFullPath(env);
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "NovelReader");
        }

        private static string ReadThemeBgHex(string dataDir)
        {
            try
            {
                string p = Path.Combine(dataDir, "settings.json");
                if (!File.Exists(p)) return "#f6f5f9";
                string text = File.ReadAllText(p, Encoding.UTF8);
                Match m = Regex.Match(text, "\"theme\"\\s*:\\s*\"([^\"]+)\"");
                if (m.Success)
                {
                    string t = m.Groups[1].Value;
                    if (t == "dark") return "#0f111a";
                    if (t == "sepia") return "#f2eadc";
                }
            }
            catch { }
            return "#f6f5f9";
        }

        private static bool PingServer(string baseUrl)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(baseUrl + "api/ping");
                req.Method = "GET";
                req.Timeout = 1000;
                using (HttpWebResponse res = (HttpWebResponse)req.GetResponse())
                using (StreamReader sr = new StreamReader(res.GetResponseStream(), Encoding.UTF8))
                {
                    string body = sr.ReadToEnd();
                    return res.StatusCode == HttpStatusCode.OK && body.IndexOf("\"novelreader\"", StringComparison.OrdinalIgnoreCase) >= 0;
                }
            }
            catch
            {
                return false;
            }
        }

        private static void RequestShutdown(string baseUrl)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(baseUrl + "api/app/shutdown");
                req.Method = "POST";
                req.Timeout = 1200;
                req.Headers["X-NovelReader"] = "1";
                req.ContentType = "application/json";
                byte[] payload = Encoding.UTF8.GetBytes("{}");
                req.ContentLength = payload.Length;
                using (Stream s = req.GetRequestStream())
                {
                    s.Write(payload, 0, payload.Length);
                }
                using (HttpWebResponse res = (HttpWebResponse)req.GetResponse())
                {
                    res.Close();
                }
            }
            catch { }
        }

        private static Process StartWindow(string appRoot, string dataDir, string baseUrl, string bgHex)
        {
            string bundledShell = Path.Combine(appRoot, "shell", "NovelReaderShell.exe");
            string localShell = Path.Combine(dataDir, "shell", "NovelReaderShell.exe");
            string shellExe = File.Exists(bundledShell) ? bundledShell : (File.Exists(localShell) ? localShell : null);

            if (!string.IsNullOrEmpty(shellExe) && HasWebView2Runtime())
            {
                string profileDir = Path.Combine(dataDir, "webview2-profile");
                string winArgs = string.Format("\"{0}\" \"{1}\" \"{2}\"", baseUrl, profileDir, bgHex);
                ProcessStartInfo psi = new ProcessStartInfo(shellExe, winArgs);
                psi.WorkingDirectory = Path.GetDirectoryName(shellExe);
                psi.UseShellExecute = false;
                try
                {
                    return Process.Start(psi);
                }
                catch { }
            }

            string browser = FindBrowser();
            if (!string.IsNullOrEmpty(browser))
            {
                try
                {
                    ProcessStartInfo bsi = new ProcessStartInfo(browser, "--app=" + baseUrl + " --window-size=1280,860");
                    bsi.UseShellExecute = false;
                    Process.Start(bsi);
                    return null;
                }
                catch { }
            }

            try
            {
                Process.Start(new ProcessStartInfo(baseUrl) { UseShellExecute = true });
            }
            catch { }
            return null;
        }

        private static void TryCloseWindow(Process proc)
        {
            if (proc == null) return;
            try
            {
                if (!proc.HasExited)
                {
                    proc.CloseMainWindow();
                    if (!proc.WaitForExit(1500) && !proc.HasExited)
                    {
                        proc.Kill();
                    }
                }
            }
            catch { }
        }

        private static bool HasWebView2Runtime()
        {
            string[] roots = new string[]
            {
                Environment.GetEnvironmentVariable("ProgramFiles(x86)"),
                Environment.GetEnvironmentVariable("ProgramFiles"),
                Environment.GetEnvironmentVariable("LOCALAPPDATA"),
            };
            foreach (string root in roots)
            {
                if (string.IsNullOrEmpty(root)) continue;
                string baseDir = Path.Combine(root, "Microsoft", "EdgeWebView", "Application");
                try
                {
                    if (!Directory.Exists(baseDir)) continue;
                    string[] dirs = Directory.GetDirectories(baseDir);
                    foreach (string d in dirs)
                    {
                        string name = Path.GetFileName(d);
                        if (!string.IsNullOrEmpty(name) && char.IsDigit(name[0])) return true;
                    }
                }
                catch { }
            }
            return false;
        }

        private static string FindBrowser()
        {
            string[] roots = new string[]
            {
                Environment.GetEnvironmentVariable("ProgramFiles(x86)"),
                Environment.GetEnvironmentVariable("ProgramFiles"),
                Environment.GetEnvironmentVariable("LOCALAPPDATA"),
            };
            string[][] rels = new string[][]
            {
                new string[] { "Microsoft", "Edge", "Application", "msedge.exe" },
                new string[] { "Google", "Chrome", "Application", "chrome.exe" },
            };
            foreach (string[] r in rels)
            {
                foreach (string root in roots)
                {
                    if (string.IsNullOrEmpty(root)) continue;
                    string p = Path.Combine(root, r[0], r[1], r[2], r[3]);
                    if (File.Exists(p)) return p;
                }
            }
            return null;
        }
    }
}
