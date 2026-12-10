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
                        Text = "同时删除本机阅读进度、排版设置与本地缓存数据",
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
                    string dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "NovelReader");
                    if (Directory.Exists(dataDir)) Directory.Delete(dataDir, true);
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
                string tempDir = Path.GetTempPath();
                string cmd = string.Format("/c ping 127.0.0.1 -n 3 >nul & rmdir /s /q \"{0}\"", installDir);
                ProcessStartInfo psi = new ProcessStartInfo("cmd.exe", cmd);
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
