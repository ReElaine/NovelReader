using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace NovelReaderUninstall
{
    static class Program
    {
        private const string UNINSTALL_REG_KEY = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\NovelReader";

        [STAThread]
        static int Main(string[] args)
        {
            bool silent = false;
            bool removeData = false;
            foreach (string raw in args)
            {
                string low = (raw ?? "").ToLowerInvariant();
                if (low == "/s" || low == "-s" || low == "/silent") silent = true;
                else if (low == "/removedata") removeData = true;
            }

            string installDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');

            if (!silent)
            {
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                using (Form dlg = new Form())
                {
                    dlg.Text = "卸载 NovelReader";
                    dlg.ClientSize = new System.Drawing.Size(420, 175);
                    dlg.FormBorderStyle = FormBorderStyle.FixedDialog;
                    dlg.MaximizeBox = false;
                    dlg.MinimizeBox = false;
                    dlg.StartPosition = FormStartPosition.CenterScreen;
                    dlg.Font = new System.Drawing.Font("Microsoft YaHei UI", 9.5f);

                    Label lbl = new Label
                    {
                        Text = "确定要卸载桌面版 NovelReader 吗？\n安装目录：" + installDir,
                        Location = new System.Drawing.Point(22, 18),
                        Size = new System.Drawing.Size(376, 48),
                    };
                    CheckBox chk = new CheckBox
                    {
                        Text = "同时删除本机阅读进度、排版设置与本地缓存（不影响托管书库）",
                        Checked = false,
                        Location = new System.Drawing.Point(24, 76),
                        AutoSize = true,
                    };
                    Button btnOk = new Button
                    {
                        Text = "确认卸载",
                        DialogResult = DialogResult.OK,
                        Location = new System.Drawing.Point(224, 122),
                        Size = new System.Drawing.Size(86, 30),
                    };
                    Button btnCancel = new Button
                    {
                        Text = "取消",
                        DialogResult = DialogResult.Cancel,
                        Location = new System.Drawing.Point(318, 122),
                        Size = new System.Drawing.Size(80, 30),
                    };
                    dlg.Controls.AddRange(new Control[] { lbl, chk, btnOk, btnCancel });
                    dlg.AcceptButton = btnOk;
                    dlg.CancelButton = btnCancel;
                    if (dlg.ShowDialog() != DialogResult.OK) return 0;
                    removeData = chk.Checked;
                }
            }

            StopRunning(installDir);
            DeleteShortcuts();
            DeleteRegistry();

            if (removeData)
            {
                try
                {
                    // 仅清理阅读进度、设置、密钥与缓存；绝不删除 libraries/ 下的用户书库。
                    string dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "NovelReader");
                    if (Directory.Exists(dataDir))
                    {
                        string[] files = new string[] { "settings.json", "progress.json", "source-state.json", "server-secret.key" };
                        foreach (string f in files)
                        {
                            try
                            {
                                string fp = Path.Combine(dataDir, f);
                                if (File.Exists(fp)) File.Delete(fp);
                            }
                            catch { }
                        }
                        string[] dirs = new string[] { "cache", "shell", "webview2-profile", "updates" };
                        foreach (string d in dirs)
                        {
                            try
                            {
                                string dp = Path.Combine(dataDir, d);
                                if (Directory.Exists(dp)) Directory.Delete(dp, true);
                            }
                            catch { }
                        }
                    }
                }
                catch { }
            }

            ScheduleSelfDelete(installDir);
            if (!silent)
            {
                MessageBox.Show("NovelReader 已卸载。", "卸载完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
            return 0;
        }

        private static void StopRunning(string installDir)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:17890/api/app/shutdown");
                req.Method = "POST";
                req.Timeout = 800;
                req.Headers["X-NovelReader"] = "1";
                req.ContentType = "application/json";
                byte[] b = Encoding.UTF8.GetBytes("{}");
                req.ContentLength = b.Length;
                using (Stream s = req.GetRequestStream()) s.Write(b, 0, b.Length);
                using (HttpWebResponse r = (HttpWebResponse)req.GetResponse()) r.Close();
            }
            catch { }

            string prefix = installDir.EndsWith("\\") ? installDir : (installDir + "\\");
            int self = Process.GetCurrentProcess().Id;
            Thread.Sleep(500);
            foreach (Process p in Process.GetProcesses())
            {
                try
                {
                    if (p.Id == self) continue;
                    string f = p.MainModule != null ? p.MainModule.FileName : "";
                    if (!string.IsNullOrEmpty(f) && f.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                    {
                        p.Kill();
                        p.WaitForExit(1500);
                    }
                }
                catch { }
                finally { p.Dispose(); }
            }
        }

        private static void DeleteShortcuts()
        {
            string[] paths = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "NovelReader.lnk"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.StartMenu), "Programs", "NovelReader.lnk"),
            };
            foreach (string p in paths)
            {
                try { if (File.Exists(p)) File.Delete(p); } catch { }
            }
        }

        private static void DeleteRegistry()
        {
            try { Registry.CurrentUser.DeleteSubKeyTree(UNINSTALL_REG_KEY, false); } catch { }
        }

        private static void ScheduleSelfDelete(string installDir)
        {
            try
            {
                string full = Path.GetFullPath(installDir ?? "").TrimEnd('\\', '/');
                if (string.IsNullOrEmpty(full) || full.Length <= 3) return;
                // 仅在确认属于 NovelReader 安装目录时才执行清理，防止误删任意目录。
                if (!File.Exists(Path.Combine(full, "install-meta.json")) ||
                    !File.Exists(Path.Combine(full, "NovelReader.exe")))
                {
                    return;
                }
                string tempDir = Path.GetTempPath();
                string escaped = full.Replace("'", "''");
                string ps = "Start-Sleep -Seconds 3; Remove-Item -LiteralPath '" + escaped + "' -Recurse -Force -ErrorAction SilentlyContinue";
                string encoded = Convert.ToBase64String(Encoding.Unicode.GetBytes(ps));
                ProcessStartInfo psi = new ProcessStartInfo("powershell.exe", "-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand " + encoded);
                psi.WorkingDirectory = tempDir;
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                Process.Start(psi);
            }
            catch { }
        }
    }
}
