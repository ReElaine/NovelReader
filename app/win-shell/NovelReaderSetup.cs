using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace NovelReaderSetup
{
    static class Program
    {
        private const string UNINSTALL_REG_KEY = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\NovelReader";
        private static readonly byte[] MAGIC = Encoding.ASCII.GetBytes("NRSETUP1");

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

        [STAThread]
        static int Main(string[] args)
        {
            try { SetProcessDpiAwarenessContext(new IntPtr(-4)); }
            catch
            {
                try { SetProcessDPIAware(); } catch { }
            }

            SetupOptions opts = ParseArgs(args);
            PayloadMeta meta;
            if (!TryLocatePayload(out meta))
            {
                if (!opts.Silent)
                {
                    MessageBox.Show("安装包结构不完整或已损坏，请重新下载官方安装包。", "NovelReader 安装程序", MessageBoxButtons.OK, MessageBoxIcon.Error);
                }
                return 2;
            }

            if (string.IsNullOrWhiteSpace(opts.InstallDir))
            {
                opts.InstallDir = GetDefaultInstallDir();
            }

            if (opts.Silent)
            {
                try
                {
                    InstallEngine.Run(opts, meta, null);
                    return 0;
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine(ex.ToString());
                    return 1;
                }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (SetupForm form = new SetupForm(opts, meta))
            {
                Application.Run(form);
                return form.Succeeded ? 0 : 1;
            }
        }

        internal static SetupOptions ParseArgs(string[] args)
        {
            SetupOptions o = new SetupOptions();
            o.CreateDesktop = true;
            o.CreateStartMenu = true;
            o.Relaunch = false;

            for (int i = 0; i < args.Length; i++)
            {
                string raw = args[i] ?? "";
                string low = raw.ToLowerInvariant();
                if (low == "/s" || low == "-s" || low == "/silent" || low == "/verysilent")
                {
                    o.Silent = true;
                }
                else if (low.StartsWith("/dir="))
                {
                    o.InstallDir = raw.Substring(5).Trim().Trim('"');
                }
                else if (low.StartsWith("--dir="))
                {
                    o.InstallDir = raw.Substring(6).Trim().Trim('"');
                }
                else if (low.StartsWith("/waitpid="))
                {
                    int pid;
                    if (int.TryParse(raw.Substring(9), out pid)) o.WaitPid = pid;
                }
                else if (low == "/relaunch")
                {
                    o.Relaunch = true;
                }
                else if (low == "/nodesktop")
                {
                    o.CreateDesktop = false;
                }
                else if (low == "/nostartmenu")
                {
                    o.CreateStartMenu = false;
                }
                else if (low == "/noreg")
                {
                    o.NoReg = true;
                }
            }
            return o;
        }

        private static string GetDefaultInstallDir()
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(UNINSTALL_REG_KEY))
                {
                    if (key != null)
                    {
                        string existing = key.GetValue("InstallLocation") as string;
                        if (!string.IsNullOrWhiteSpace(existing)) return existing;
                    }
                }
            }
            catch { }
            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Programs",
                "NovelReader"
            );
        }

        private static bool TryLocatePayload(out PayloadMeta meta)
        {
            meta = null;
            string exePath = Assembly.GetExecutingAssembly().Location;
            if (string.IsNullOrEmpty(exePath) || !File.Exists(exePath)) return false;

            using (FileStream fs = new FileStream(exePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            {
                if (fs.Length < 24) return false;
                fs.Seek(-24, SeekOrigin.End);
                byte[] footer = new byte[24];
                if (fs.Read(footer, 0, 24) != 24) return false;
                for (int i = 0; i < 8; i++)
                {
                    if (footer[i] != MAGIC[i]) return false;
                }
                long offset = BitConverter.ToInt64(footer, 8);
                long length = BitConverter.ToInt64(footer, 16);
                if (offset <= 0 || length <= 0 || offset + length > fs.Length - 24) return false;

                meta = new PayloadMeta
                {
                    ExePath = exePath,
                    Offset = offset,
                    Length = length,
                    Version = ReadZipVersion(fs, offset, length),
                };
                return true;
            }
        }

        private static string ReadZipVersion(FileStream fs, long offset, long length)
        {
            try
            {
                using (SubStream sub = new SubStream(fs, offset, length))
                using (ZipArchive zip = new ZipArchive(sub, ZipArchiveMode.Read, true))
                {
                    ZipArchiveEntry entry = zip.GetEntry("package.json");
                    if (entry != null)
                    {
                        using (StreamReader sr = new StreamReader(entry.Open(), Encoding.UTF8))
                        {
                            string text = sr.ReadToEnd();
                            System.Text.RegularExpressions.Match m = System.Text.RegularExpressions.Regex.Match(text, "\"version\"\\s*:\\s*\"([^\"]+)\"");
                            if (m.Success) return m.Groups[1].Value;
                        }
                    }
                }
            }
            catch { }
            return "0.1.0";
        }
    }

    internal class SetupOptions
    {
        public bool Silent;
        public string InstallDir;
        public int WaitPid;
        public bool Relaunch;
        public bool CreateDesktop;
        public bool CreateStartMenu;
        public bool NoReg;
    }

    internal class PayloadMeta
    {
        public string ExePath;
        public long Offset;
        public long Length;
        public string Version;
    }

    internal sealed class SubStream : Stream
    {
        private readonly Stream inner;
        private readonly long baseOffset;
        private readonly long length;
        private long pos;

        public SubStream(Stream inner, long offset, long length)
        {
            this.inner = inner;
            this.baseOffset = offset;
            this.length = length;
            this.pos = 0;
            this.inner.Seek(offset, SeekOrigin.Begin);
        }

        public override bool CanRead { get { return true; } }
        public override bool CanSeek { get { return true; } }
        public override bool CanWrite { get { return false; } }
        public override long Length { get { return length; } }
        public override long Position
        {
            get { return pos; }
            set { Seek(value, SeekOrigin.Begin); }
        }

        public override int Read(byte[] buffer, int offset, int count)
        {
            long remain = length - pos;
            if (remain <= 0) return 0;
            int toRead = (int)Math.Min(count, remain);
            inner.Seek(baseOffset + pos, SeekOrigin.Begin);
            int n = inner.Read(buffer, offset, toRead);
            pos += n;
            return n;
        }

        public override long Seek(long offset, SeekOrigin origin)
        {
            long target = origin == SeekOrigin.Begin ? offset : (origin == SeekOrigin.Current ? pos + offset : length + offset);
            if (target < 0) target = 0;
            if (target > length) target = length;
            pos = target;
            return inner.Seek(baseOffset + pos, SeekOrigin.Begin) - baseOffset;
        }

        public override void Flush() { }
        public override void SetLength(long value) { throw new NotSupportedException(); }
        public override void Write(byte[] buffer, int offset, int count) { throw new NotSupportedException(); }
    }

    internal static class InstallEngine
    {
        private const string UNINSTALL_REG_KEY = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\NovelReader";

        public static void Run(SetupOptions opts, PayloadMeta meta, Action<int, string> onProgress)
        {
            Action<int, string> report = onProgress ?? delegate { };
            string installDir = Path.GetFullPath(opts.InstallDir.TrimEnd('\\', '/'));
            if (installDir.Length < 4 || !Path.IsPathRooted(installDir))
            {
                throw new InvalidOperationException("安装路径无效：" + installDir);
            }

            if (opts.WaitPid > 0)
            {
                report(5, "等待旧版进程退出…");
                WaitForPid(opts.WaitPid, 10000);
            }

            report(10, "正在停止正在运行的 NovelReader…");
            StopRunningInstances(installDir);

            report(15, "正在准备安装目录…");
            Directory.CreateDirectory(installDir);

            long totalBytes = 0;
            using (FileStream fs = new FileStream(meta.ExePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            using (SubStream sub = new SubStream(fs, meta.Offset, meta.Length))
            using (ZipArchive zip = new ZipArchive(sub, ZipArchiveMode.Read, true))
            {
                int totalCount = Math.Max(1, zip.Entries.Count);
                int index = 0;
                string rootWithSep = installDir.EndsWith("\\") ? installDir : (installDir + "\\");

                foreach (ZipArchiveEntry entry in zip.Entries)
                {
                    index++;
                    string rel = (entry.FullName ?? "").Replace('/', '\\').TrimStart('\\');
                    if (string.IsNullOrEmpty(rel)) continue;

                    string target = Path.GetFullPath(Path.Combine(installDir, rel));
                    if (!target.StartsWith(rootWithSep, StringComparison.OrdinalIgnoreCase) &&
                        !string.Equals(target, installDir, StringComparison.OrdinalIgnoreCase))
                    {
                        throw new InvalidOperationException("安装包内存在非法路径：" + entry.FullName);
                    }

                    if (rel.EndsWith("\\"))
                    {
                        Directory.CreateDirectory(target);
                        continue;
                    }

                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    using (Stream src = entry.Open())
                    using (FileStream dst = CreateWithRetry(target))
                    {
                        src.CopyTo(dst);
                    }
                    totalBytes += entry.Length;

                    int pct = 15 + (int)Math.Round(70.0 * index / totalCount);
                    if (index == totalCount || index % 8 == 0)
                    {
                        report(pct, "正在解压文件 (" + index + "/" + totalCount + ")…");
                    }
                }
            }

            string exeTarget = Path.Combine(installDir, "NovelReader.exe");
            string iconTarget = Path.Combine(installDir, "app-icon.ico");
            string uninstallTarget = Path.Combine(installDir, "Uninstall.exe");

            if (!opts.NoReg)
            {
                report(90, "正在创建快捷方式与注册信息…");
                if (opts.CreateStartMenu)
                {
                    string sm = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.StartMenu), "Programs", "NovelReader.lnk");
                    CreateShortcut(sm, exeTarget, installDir, iconTarget, "NovelReader 星光书斋");
                }
                if (opts.CreateDesktop)
                {
                    string dk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "NovelReader.lnk");
                    CreateShortcut(dk, exeTarget, installDir, iconTarget, "NovelReader 星光书斋");
                }
                WriteUninstallRegistry(installDir, uninstallTarget, File.Exists(iconTarget) ? iconTarget : exeTarget, meta.Version, totalBytes);
            }

            report(98, "安装完成！");

            if (opts.Relaunch && File.Exists(exeTarget))
            {
                ProcessStartInfo psi = new ProcessStartInfo(exeTarget);
                psi.WorkingDirectory = installDir;
                psi.UseShellExecute = true;
                Process.Start(psi);
            }

            report(100, "已完成安装。");
        }

        private static FileStream CreateWithRetry(string path)
        {
            for (int i = 0; i < 12; i++)
            {
                try
                {
                    return new FileStream(path, FileMode.Create, FileAccess.Write, FileShare.None);
                }
                catch (IOException)
                {
                    if (i == 11) throw;
                    Thread.Sleep(250);
                }
                catch (UnauthorizedAccessException)
                {
                    if (i == 11) throw;
                    Thread.Sleep(250);
                }
            }
            return new FileStream(path, FileMode.Create, FileAccess.Write, FileShare.None);
        }

        private static void WaitForPid(int pid, int timeoutMs)
        {
            try
            {
                using (Process p = Process.GetProcessById(pid))
                {
                    p.WaitForExit(timeoutMs);
                }
            }
            catch { }
        }

        private static void StopRunningInstances(string installDir)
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

            string dirPrefix = installDir.EndsWith("\\") ? installDir : (installDir + "\\");
            int selfPid = Process.GetCurrentProcess().Id;

            for (int round = 0; round < 2; round++)
            {
                bool anyMatched = false;
                Process[] all = Process.GetProcesses();
                foreach (Process p in all)
                {
                    try
                    {
                        if (p.Id == selfPid) continue;
                        string file = p.MainModule != null ? p.MainModule.FileName : "";
                        if (!string.IsNullOrEmpty(file) && file.StartsWith(dirPrefix, StringComparison.OrdinalIgnoreCase))
                        {
                            anyMatched = true;
                            if (round == 0)
                            {
                                p.CloseMainWindow();
                            }
                            else if (!p.HasExited)
                            {
                                p.Kill();
                                p.WaitForExit(1500);
                            }
                        }
                    }
                    catch { }
                    finally { p.Dispose(); }
                }
                if (!anyMatched) break;
                Thread.Sleep(round == 0 ? 1200 : 300);
            }
        }

        private static void CreateShortcut(string lnkPath, string targetPath, string workingDir, string iconPath, string desc)
        {
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(lnkPath));
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType == null) return;
                object shell = Activator.CreateInstance(shellType);
                object sc = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { lnkPath });
                Type scType = sc.GetType();
                scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, sc, new object[] { targetPath });
                scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, sc, new object[] { workingDir });
                scType.InvokeMember("Description", BindingFlags.SetProperty, null, sc, new object[] { desc });
                if (File.Exists(iconPath))
                {
                    scType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, sc, new object[] { iconPath + ",0" });
                }
                scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, sc, null);
                Marshal.FinalReleaseComObject(sc);
                Marshal.FinalReleaseComObject(shell);
            }
            catch { }
        }

        private static void WriteUninstallRegistry(string installDir, string uninstallExe, string displayIcon, string version, long bytes)
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.CreateSubKey(UNINSTALL_REG_KEY))
                {
                    if (key == null) return;
                    key.SetValue("DisplayName", "NovelReader（星光书斋）");
                    key.SetValue("DisplayVersion", version ?? "0.1.0");
                    key.SetValue("Publisher", "NovelReader");
                    key.SetValue("DisplayIcon", displayIcon);
                    key.SetValue("InstallLocation", installDir);
                    key.SetValue("UninstallString", "\"" + uninstallExe + "\"");
                    key.SetValue("QuietUninstallString", "\"" + uninstallExe + "\" /S");
                    key.SetValue("EstimatedSize", Math.Max(1024, (int)(bytes / 1024)), RegistryValueKind.DWord);
                    key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                    key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                }
            }
            catch { }
        }
    }

    internal class SetupForm : Form
    {
        private readonly SetupOptions opts;
        private readonly PayloadMeta meta;
        private TextBox txtDir;
        private CheckBox chkDesktop;
        private CheckBox chkStartMenu;
        private CheckBox chkLaunch;
        private ProgressBar progress;
        private Label lblStatus;
        private Button btnInstall;
        private Button btnBrowse;
        private bool running;

        public bool Succeeded { get; private set; }

        public SetupForm(SetupOptions opts, PayloadMeta meta)
        {
            this.opts = opts;
            this.meta = meta;
            InitUi();
        }

        private void InitUi()
        {
            Text = "NovelReader v" + meta.Version + " 安装程序";
            ClientSize = new Size(520, 360);
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(246, 245, 249);
            ForeColor = Color.FromArgb(24, 24, 34);
            Font = new Font("Microsoft YaHei UI", 9.5f);
            try { Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location); } catch { }

            Label lblTitle = new Label
            {
                Text = "NovelReader · 星光书斋",
                Font = new Font("Microsoft YaHei UI", 16f, FontStyle.Bold),
                ForeColor = Color.FromArgb(43, 37, 66),
                Location = new Point(28, 22),
                AutoSize = true,
            };

            Label lblSub = new Label
            {
                Text = "版本 v" + meta.Version + " · 阅读进度、书库设置与本地缓存独立保存，覆盖升级不丢失任何数据。",
                ForeColor = Color.FromArgb(104, 102, 122),
                Location = new Point(30, 58),
                Size = new Size(460, 36),
            };

            Label lblDirCap = new Label
            {
                Text = "安装位置：",
                Location = new Point(30, 106),
                AutoSize = true,
            };

            txtDir = new TextBox
            {
                Text = opts.InstallDir,
                Location = new Point(30, 130),
                Size = new Size(370, 28),
            };

            btnBrowse = new Button
            {
                Text = "浏览…",
                Location = new Point(408, 128),
                Size = new Size(82, 30),
                FlatStyle = FlatStyle.System,
            };
            btnBrowse.Click += delegate
            {
                using (FolderBrowserDialog fbd = new FolderBrowserDialog())
                {
                    fbd.SelectedPath = txtDir.Text;
                    fbd.Description = "选择 NovelReader 安装文件夹";
                    if (fbd.ShowDialog(this) == DialogResult.OK && !string.IsNullOrWhiteSpace(fbd.SelectedPath))
                    {
                        string sel = fbd.SelectedPath;
                        if (!sel.EndsWith("NovelReader", StringComparison.OrdinalIgnoreCase))
                        {
                            sel = Path.Combine(sel, "NovelReader");
                        }
                        txtDir.Text = sel;
                    }
                }
            };

            chkDesktop = new CheckBox
            {
                Text = "创建桌面快捷方式",
                Checked = true,
                Location = new Point(32, 174),
                AutoSize = true,
            };
            chkStartMenu = new CheckBox
            {
                Text = "添加到开始菜单",
                Checked = true,
                Location = new Point(196, 174),
                AutoSize = true,
            };
            chkLaunch = new CheckBox
            {
                Text = "安装完成后立即启动 NovelReader",
                Checked = true,
                Location = new Point(32, 206),
                AutoSize = true,
            };

            progress = new ProgressBar
            {
                Location = new Point(30, 246),
                Size = new Size(460, 18),
                Minimum = 0,
                Maximum = 100,
                Value = 0,
            };

            lblStatus = new Label
            {
                Text = "准备就绪，点击下方按钮开始安装。",
                ForeColor = Color.FromArgb(95, 92, 114),
                Location = new Point(30, 272),
                Size = new Size(460, 20),
            };

            btnInstall = new Button
            {
                Text = "立即安装",
                Location = new Point(358, 304),
                Size = new Size(132, 36),
                BackColor = Color.FromArgb(94, 80, 196),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat,
                Font = new Font("Microsoft YaHei UI", 10f, FontStyle.Bold),
            };
            btnInstall.FlatAppearance.BorderSize = 0;
            btnInstall.Click += OnInstallClick;

            Controls.AddRange(new Control[]
            {
                lblTitle, lblSub, lblDirCap, txtDir, btnBrowse,
                chkDesktop, chkStartMenu, chkLaunch, progress, lblStatus, btnInstall
            });
        }

        private void OnInstallClick(object sender, EventArgs e)
        {
            if (running) return;
            running = true;
            opts.InstallDir = txtDir.Text.Trim();
            opts.CreateDesktop = chkDesktop.Checked;
            opts.CreateStartMenu = chkStartMenu.Checked;
            opts.Relaunch = chkLaunch.Checked;

            txtDir.Enabled = false;
            btnBrowse.Enabled = false;
            chkDesktop.Enabled = false;
            chkStartMenu.Enabled = false;
            chkLaunch.Enabled = false;
            btnInstall.Enabled = false;
            btnInstall.Text = "正在安装…";

            Task.Run(delegate
            {
                try
                {
                    InstallEngine.Run(opts, meta, delegate(int pct, string msg)
                    {
                        BeginInvoke((MethodInvoker)delegate
                        {
                            progress.Value = Math.Max(0, Math.Min(100, pct));
                            lblStatus.Text = msg;
                        });
                    });
                    BeginInvoke((MethodInvoker)delegate
                    {
                        Succeeded = true;
                        Close();
                    });
                }
                catch (Exception ex)
                {
                    BeginInvoke((MethodInvoker)delegate
                    {
                        running = false;
                        txtDir.Enabled = true;
                        btnBrowse.Enabled = true;
                        chkDesktop.Enabled = true;
                        chkStartMenu.Enabled = true;
                        chkLaunch.Enabled = true;
                        btnInstall.Enabled = true;
                        btnInstall.Text = "重试安装";
                        lblStatus.Text = "安装失败：" + ex.Message;
                        MessageBox.Show("安装过程中出现错误：\n" + ex.Message, "NovelReader 安装程序", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    });
                }
            });
        }
    }
}
