// Practice Room 练习室 —— 便携式桌面程序（WinForms + WebView2）：视奏 / 节奏 / 即兴训练
// 所有依赖（WebView2 托管库、加载器、页面 HTML）都嵌入在 exe 内；
// 数据（预设、练习记录）保存在 exe 同目录的 “PracticeRoom_数据” 文件夹中（会自动迁移旧的 “视奏练习_数据”）。
using System;
using System.Drawing;
using System.IO;
using System.Net;
using System.Threading.Tasks;
using System.Reflection;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("Practice Room 练习室")]
[assembly: AssemblyProduct("Practice Room")]
[assembly: AssemblyVersion("2.2.0.0")]

namespace PracticeRoom
{
    static class Program
    {
        public static string DataDir;

        static byte[] Res(string name)
        {
            using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
            {
                if (s == null) return null;
                var ms = new MemoryStream();
                s.CopyTo(ms);
                return ms.ToArray();
            }
        }

        [STAThread]
        static void Main()
        {
            AppDomain.CurrentDomain.AssemblyResolve += (o, e) =>
            {
                string n = new AssemblyName(e.Name).Name + ".dll";
                byte[] b = Res(n);
                return b == null ? null : Assembly.Load(b);
            };
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try { Run(); }
            catch (Exception ex)
            {
                MessageBox.Show("启动失败：" + ex.Message + "\n\n如果提示缺少 WebView2，请安装 Microsoft Edge WebView2 运行时（Windows 11 已自带）。",
                    "Practice Room", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        static void Run()
        {
            string exeDir = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
            DataDir = Path.Combine(exeDir, "PracticeRoom_数据");
            // 旧版本数据目录迁移：视奏练习_数据 → PracticeRoom_数据（保留预设与练习记录）
            string oldDir = Path.Combine(exeDir, "视奏练习_数据");
            try { if (!Directory.Exists(DataDir) && Directory.Exists(oldDir)) Directory.Move(oldDir, DataDir); } catch { }
            try { Directory.CreateDirectory(DataDir); File.WriteAllText(Path.Combine(DataDir, ".w"), ""); }
            catch
            {   // exe 所在目录不可写（如放在受保护目录）时，退回到用户目录
                DataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PracticeRoom");
                Directory.CreateDirectory(DataDir);
            }
            string bin = Path.Combine(DataDir, "bin");
            string site = Path.Combine(DataDir, "site");
            Directory.CreateDirectory(bin);
            Directory.CreateDirectory(site);
            WriteIfChanged(Path.Combine(bin, "WebView2Loader.dll"), Res("WebView2Loader.dll"));
            WriteIfChanged(Path.Combine(site, "index.html"), Res("index.html"));
            Application.Run(new MainForm(bin, site));
        }

        static void WriteIfChanged(string path, byte[] data)
        {
            try
            {
                if (File.Exists(path) && new FileInfo(path).Length == data.Length)
                {
                    byte[] old = File.ReadAllBytes(path);
                    bool same = true;
                    for (int i = 0; i < old.Length; i++) if (old[i] != data[i]) { same = false; break; }
                    if (same) return;
                }
                File.WriteAllBytes(path, data);
            }
            catch (IOException) { /* 文件被占用（另一实例在运行）时沿用旧文件 */ }
        }
    }

    class MainForm : Form
    {
        readonly WebView2 web = new WebView2();
        readonly string bin, site;
        FormWindowState prevState;
        FormBorderStyle prevBorder;
        bool isFull;

        public MainForm(string bin, string site)
        {
            this.bin = bin; this.site = site;
            Text = "Practice Room 练习室";
            BackColor = Color.Black;
            StartPosition = FormStartPosition.CenterScreen;
            Rectangle wa = Screen.PrimaryScreen.WorkingArea;
            Size = new Size(Math.Min(1500, wa.Width * 9 / 10), Math.Min(950, wa.Height * 9 / 10));
            try { Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location); } catch { }
            web.Dock = DockStyle.Fill;
            web.DefaultBackgroundColor = Color.Black;
            Controls.Add(web);
            Load += async (s, e) =>
            {
                try
                {
                    CoreWebView2Environment.SetLoaderDllFolderPath(bin);
                    var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Program.DataDir, "WebView2"), null);
                    await web.EnsureCoreWebView2Async(env);
                    var cw = web.CoreWebView2;
                    cw.SetVirtualHostNameToFolderMapping("sightreading.local", site, CoreWebView2HostResourceAccessKind.Allow);
                    cw.Settings.AreDevToolsEnabled = false;
                    cw.Settings.IsStatusBarEnabled = false;
                    cw.Settings.AreBrowserAcceleratorKeysEnabled = false;
                    cw.Settings.IsZoomControlEnabled = false;
                    cw.ContainsFullScreenElementChanged += (o, a) => SetFull(cw.ContainsFullScreenElement);
                    cw.DocumentTitleChanged += (o, a) => { };
                    cw.NewWindowRequested += (o, a) => { a.Handled = true; };
                    // 页面请求下载网页（iReal 歌单导入）：消息格式 "fetch\n<id>\n<url>"，回复 "fetch\n<id>\n<1|0>\n<内容或错误>"
                    cw.WebMessageReceived += (o, a) =>
                    {
                        string m; try { m = a.TryGetWebMessageAsString(); } catch { return; }
                        if (m == null) return;
                        string[] p = m.Split(new[] { '\n' }, 3);
                        if (p.Length < 3 || p[0] != "fetch") return;
                        string id = p[1], url = p[2];
                        Task.Run(() =>
                        {
                            string res; bool ok = false;
                            try { res = FetchText(url); ok = true; }
                            catch (Exception ex) { res = ex.Message; }
                            BeginInvoke(new Action(() => { try { web.CoreWebView2.PostWebMessageAsString("fetch\n" + id + "\n" + (ok ? "1" : "0") + "\n" + res); } catch { } }));
                        });
                    };
                    // 只对本程序自己的页面允许麦克风（节奏练习的振幅显示与复盘）
                    cw.PermissionRequested += (o, a) =>
                    {
                        if (a.Uri.StartsWith("https://sightreading.local/") && a.PermissionKind == CoreWebView2PermissionKind.Microphone)
                            a.State = CoreWebView2PermissionState.Allow;
                    };
                    // 导出文件：默认保存到 exe 同目录的“导出”文件夹
                    cw.DownloadStarting += (o, a) =>
                    {
                        string dir = Path.Combine(Path.GetDirectoryName(Program.DataDir), "PracticeRoom_导出");
                        Directory.CreateDirectory(dir);
                        string name = Path.GetFileName(a.ResultFilePath);
                        a.ResultFilePath = Path.Combine(dir, name);
                        a.Handled = true;
                        string target = a.ResultFilePath;
                        a.DownloadOperation.StateChanged += (o2, a2) =>
                        {
                            if (a.DownloadOperation.State == CoreWebView2DownloadState.Completed)
                                BeginInvoke(new Action(() => System.Diagnostics.Process.Start("explorer.exe", "/select,\"" + target + "\"")));
                        };
                    };
                    cw.Navigate("https://sightreading.local/index.html");
                }
                catch (Exception ex)
                {
                    MessageBox.Show("无法启动 WebView2：" + ex.Message, "Practice Room", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    Close();
                }
            };
            KeyPreview = true;
        }

        /* 只允许 http / https，最多 20 MB；使用系统代理设置 */
        static string FetchText(string url)
        {
            Uri u;
            if (!Uri.TryCreate(url, UriKind.Absolute, out u) || (u.Scheme != "https" && u.Scheme != "http")) throw new Exception("只支持 http / https 网址");
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            var req = (HttpWebRequest)WebRequest.Create(u);
            req.UserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) PracticeRoom";
            req.Timeout = 30000; req.ReadWriteTimeout = 30000;
            req.AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate;
            using (var resp = (HttpWebResponse)req.GetResponse())
            using (var s = resp.GetResponseStream())
            using (var ms = new MemoryStream())
            {
                var buf = new byte[65536]; int n;
                while ((n = s.Read(buf, 0, buf.Length)) > 0)
                {
                    ms.Write(buf, 0, n);
                    if (ms.Length > 20 * 1024 * 1024) throw new Exception("网页太大（超过 20 MB）");
                }
                return System.Text.Encoding.UTF8.GetString(ms.ToArray());
            }
        }

        void SetFull(bool full)
        {
            if (full == isFull) return;
            isFull = full;
            if (full)
            {
                prevState = WindowState; prevBorder = FormBorderStyle;
                FormBorderStyle = FormBorderStyle.None;
                if (WindowState == FormWindowState.Maximized) WindowState = FormWindowState.Normal;
                WindowState = FormWindowState.Maximized;
            }
            else
            {
                FormBorderStyle = prevBorder;
                WindowState = prevState;
            }
        }
    }
}
