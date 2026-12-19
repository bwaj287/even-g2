using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal static class Glance
{
    const string Home = "http://127.0.0.1:5178/";
    const string Signature = "glance-v1";

    static bool Ready()
    {
        var request = (HttpWebRequest)WebRequest.Create(Home + "health");
        request.Proxy = null;
        request.AllowAutoRedirect = false;
        request.KeepAlive = false;
        request.Timeout = request.ReadWriteTimeout = 500;
        try
        {
            using (var response = (HttpWebResponse)request.GetResponse())
            using (var reader = new BinaryReader(response.GetResponseStream()))
            {
                return response.StatusCode == HttpStatusCode.OK &&
                    Encoding.ASCII.GetString(reader.ReadBytes(Signature.Length + 1)) == Signature;
            }
        }
        catch (WebException) { return false; }
        catch (IOException) { return false; }
    }

    static void EnsureRunning()
    {
        // Only the first of several simultaneous key presses should launch Node.
        bool first;
        using (var gate = new Mutex(true, @"Local\EvenG2.Glance.Start", out first))
        {
            try
            {
                if (Ready()) return;
                if (first)
                {
                    var root = AppDomain.CurrentDomain.BaseDirectory;
                    var start = new ProcessStartInfo(Path.Combine(root, "node.exe"),
                        "--env-file-if-exists=.env.local scripts/desktop.mjs") {
                        WorkingDirectory = root,
                        UseShellExecute = false,
                        CreateNoWindow = true,
                        WindowStyle = ProcessWindowStyle.Hidden
                    };
                    Process.Start(start).Dispose();
                }
                var timer = Stopwatch.StartNew();
                do
                {
                    Thread.Sleep(150);
                    if (Ready()) return;
                } while (timer.ElapsedMilliseconds < 10000);
                throw new TimeoutException("G2 本地服务未就绪，请检查端口 5178 和安装文件。");
            }
            finally { if (first) gate.ReleaseMutex(); }
        }
    }

    [STAThread]
    static int Main(string[] args)
    {
        bool check = Array.IndexOf(args, "--check") >= 0;
        try
        {
            EnsureRunning();
            if (!check) Process.Start(new ProcessStartInfo(Home) { UseShellExecute = true });
            return 0;
        }
        catch (Exception error)
        {
            if (!check) MessageBox.Show(error.Message, "G2 Glance", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
