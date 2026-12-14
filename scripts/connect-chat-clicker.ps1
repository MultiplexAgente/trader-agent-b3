param(
    [switch]$DryRun
)

Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System;
using System.Text;
using System.Threading;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

public class ConnectClicker {
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool EnumDesktopWindows(IntPtr hDesktop, EnumWindowsProc lpfn, IntPtr lParam);
    [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

    public static int[] CaptureProfitRect(string pngPath) {
        SetProcessDPIAware();
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        int[] res = null;
        Thread th = new Thread(() => {
            if (hDesk != IntPtr.Zero) SetThreadDesktop(hDesk);
            IntPtr mainHwnd = IntPtr.Zero;
            RECT wr = new RECT();
            EnumDesktopWindows(hDesk, (h, lp) => {
                if (!IsWindowVisible(h)) return true;
                var cls = new StringBuilder(256); GetClassName(h, cls, 256);
                var title = new StringBuilder(256); GetWindowText(h, title, 256);
                if (cls.ToString() == "TProfitChartForm" || title.ToString().Contains("Toro") || title.ToString().Contains("Profit")) {
                    GetWindowRect(h, out wr);
                    if ((wr.Right - wr.Left) > 400 && (wr.Bottom - wr.Top) > 300) {
                        mainHwnd = h;
                        return false;
                    }
                }
                return true;
            }, IntPtr.Zero);
            if (mainHwnd == IntPtr.Zero) return;
            int w = wr.Right - wr.Left; int rectH = wr.Bottom - wr.Top;
            using (Bitmap bmp = new Bitmap(w, rectH, PixelFormat.Format32bppArgb)) {
                using (Graphics g = Graphics.FromImage(bmp)) {
                    g.CopyFromScreen(wr.Left, wr.Top, 0, 0, new Size(w, rectH));
                }
                bmp.Save(pngPath, ImageFormat.Png);
            }
            res = new int[] { wr.Left, wr.Top, w, rectH };
        });
        th.SetApartmentState(ApartmentState.STA);
        th.Start(); th.Join(5000);
        if (hDesk != IntPtr.Zero) CloseDesktop(hDesk);
        return res;
    }

    public static void ClickAt(int x, int y) {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            if (hDesk != IntPtr.Zero) SetThreadDesktop(hDesk);
            SetCursorPos(x, y);
            Thread.Sleep(60);
            mouse_event(0x02, 0, 0, 0, 0);
            Thread.Sleep(30);
            mouse_event(0x04, 0, 0, 0, 0);
        });
        th.SetApartmentState(ApartmentState.STA);
        th.Start(); th.Join(2000);
        if (hDesk != IntPtr.Zero) CloseDesktop(hDesk);
    }
}
"@

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
function Await($WinRtTask, $ResultType) {
    $netTask = $asTaskGeneric.MakeGenericMethod($ResultType).Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
}
[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics,ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime] | Out-Null
$ocr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()

function Find-BottomMost($pngPath, $rectArr, $rx, $minX, $maxX, $minY = 0, $maxY = 99999) {
    $f = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($pngPath)) ([Windows.Storage.StorageFile])
    $st = Await ($f.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    try {
        $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($st)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $sb = Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        $res = Await ($ocr.RecognizeAsync($sb)) ([Windows.Media.Ocr.OcrResult])
        $best = $null
        foreach ($line in $res.Lines) {
            if ($line.Text -match $rx) {
                $words = @($line.Words)
                $first = $words[0].BoundingRect
                $last = $words[$words.Count - 1].BoundingRect
                $cx = [int](($first.X + $last.X + $last.Width) / 2)
                $cy = [int]($first.Y + $first.Height / 2)
                if ($cx -ge $minX -and $cx -le $maxX -and $cy -ge $minY -and $cy -le $maxY) {
                    if (-not $best -or $cy -gt $best.cy) {
                        $best = @{ x = $rectArr[0] + $cx; y = $rectArr[1] + $cy; cy = $cy; text = $line.Text }
                    }
                }
            }
        }
        return $best
    } finally { $st.Dispose() }
}

$tmpPng = "D:\Desenvolvimento\Projetos\trader-agent-b3\screenshots\tmp_connect_click.png"
$r1 = [ConnectClicker]::CaptureProfitRect($tmpPng)
if (-not $r1) { Write-Output '{"success":false,"error":"NO_WINDOW"}'; exit }
if ($DryRun) { Write-Output (@{ success = $true; dryRun = $true; rect = $r1 } | ConvertTo-Json -Compress); exit }

# 0. Se já houver um modal de ativo NÃO-WIN aberto (ex: WDO ou BIT), fecha imediatamente clicando no X (65.1% X, 30.3% Y)
$nonWinOpen = Find-BottomMost $tmpPng $r1 "(?i)\b(WDO|BIT)[A-Z]\d{2}\b" ([int]($r1[2] * 0.30)) ([int]($r1[2] * 0.70)) ([int]($r1[3] * 0.25)) ([int]($r1[3] * 0.60))
if ($nonWinOpen) {
    $closeX = $r1[0] + [int]($r1[2] * 0.651)
    $closeY = $r1[1] + [int]($r1[3] * 0.303)
    [ConnectClicker]::ClickAt($closeX, $closeY)
    Start-Sleep -Milliseconds 350
    $r1 = [ConnectClicker]::CaptureProfitRect($tmpPng)
    if (-not $r1) { Write-Output '{"success":false,"error":"NO_WINDOW"}'; exit }
}

# 0.5 TRAVA DE POSIÇÃO/ORDEM ABERTA DIRETO NA TELA: se houver posição (Comprado/Vendido/1C/1V) ou ordem pendente (Compra/Venda Stop/Limite 1) no gráfico/boleta, ABORTA
$openOrderCheck = Find-BottomMost $tmpPng $r1 "(?i)\b(Comprado|Vendido)\s*\d|\b(Compra|Venda)\s+(Stop|Limite)\s*\d|\b[1-9]\s*[CV]\b" ([int]($r1[2] * 0.35)) $r1[2] ([int]($r1[3] * 0.12)) ([int]($r1[3] * 0.92))
if ($openOrderCheck) {
    Write-Output (@{ success = $false; error = "OPEN_ORDER_OR_POSITION_ON_SCREEN"; match = $openOrderCheck.text } | ConvertTo-Json -Compress)
    exit
}

# 1. Verifica se o modal WIN já está aberto na tela (evita falhar em Visualizar se o modal já abriu)
$alreadyAsset = Find-BottomMost $tmpPng $r1 "(?i)W[I1l]N[A-Z]\d{2}" ([int]($r1[2] * 0.30)) ([int]($r1[2] * 0.70)) ([int]($r1[3] * 0.25)) ([int]($r1[3] * 0.60))
$alreadyBtn = if ($alreadyAsset) { Find-BottomMost $tmpPng $r1 "(?i)(Compra|Venda|Stop|Limite|Mercado)" ([int]($r1[2] * 0.52)) ([int]($r1[2] * 0.72)) ([int]($r1[3] * 0.66)) ([int]($r1[3] * 0.82)) } else { $null }
if ($alreadyAsset -and -not $alreadyBtn) {
    $alreadyBtn = @{ x = $r1[0] + [int]($r1[2] * 0.619); y = $r1[1] + [int]($r1[3] * 0.735); text = "MODAL_BTN_FALLBACK_XY" }
}

$visY = 0
if ($alreadyAsset -and $alreadyBtn) {
    $btn = $alreadyBtn
    $r2 = $r1
} else {
    $vis = Find-BottomMost $tmpPng $r1 "(?i)Visualizar" 0 ([int]($r1[2] * 0.38))
    if (-not $vis) { Write-Output '{"success":false,"error":"VISUALIZAR_NOT_FOUND"}'; exit }
    $visY = $vis.y
    [ConnectClicker]::ClickAt($vis.x, $vis.y)
    Start-Sleep -Milliseconds 450

    $r2 = [ConnectClicker]::CaptureProfitRect($tmpPng)
    if (-not $r2) { Write-Output '{"success":false,"error":"NO_WINDOW_MODAL"}'; exit }

    # TRAVA DUPLA: validar que o modal aberto é estritamente WIN (nunca WDO, BIT ou outro ativo)
    $modalAsset = Find-BottomMost $tmpPng $r2 "(?i)W[I1l]N[A-Z]\d{2}" ([int]($r2[2] * 0.30)) ([int]($r2[2] * 0.70)) ([int]($r2[3] * 0.25)) ([int]($r2[3] * 0.60))
    if (-not $modalAsset) {
        # Fecha imediatamente o modal indesejado clicando no X exato (65.1% X, 30.3% Y)
        $closeX = $r2[0] + [int]($r2[2] * 0.651)
        $closeY = $r2[1] + [int]($r2[3] * 0.303)
        [ConnectClicker]::ClickAt($closeX, $closeY)
        Write-Output '{"success":false,"error":"MODAL_ASSET_NOT_WIN_CLOSED"}'
        exit
    }

    $btn = Find-BottomMost $tmpPng $r2 "(?i)(Compra|Venda|Stop|Limite|Mercado)" ([int]($r2[2] * 0.52)) ([int]($r2[2] * 0.72)) ([int]($r2[3] * 0.66)) ([int]($r2[3] * 0.82))
    if (-not $btn) {
        # Fallback exato medido em 1920x1020: centro do botão Compra/Venda Stop = (61.9% X, 73.5% Y)
        $btn = @{ x = $r2[0] + [int]($r2[2] * 0.619); y = $r2[1] + [int]($r2[3] * 0.735); text = "MODAL_BTN_FALLBACK_XY" }
    }
}

# 2. Clica no botão do modal (Compra Stop / Venda Stop / Limite / Mercado)
[ConnectClicker]::ClickAt($btn.x, $btn.y)
Start-Sleep -Milliseconds 450

# 3. Se abrir caixa de confirmação extra (Sim / Confirmar / OK), clica automaticamente
$r3 = [ConnectClicker]::CaptureProfitRect($tmpPng)
if ($r3) {
    $confirmBtn = Find-BottomMost $tmpPng $r3 "(?i)^(Sim|Confirmar|OK|Enviar)$" ([int]($r3[2] * 0.30)) ([int]($r3[2] * 0.75)) ([int]($r3[3] * 0.35)) ([int]($r3[3] * 0.80))
    if ($confirmBtn) {
        [ConnectClicker]::ClickAt($confirmBtn.x, $confirmBtn.y)
    }
}

Write-Output (@{ success = $true; clicked = $btn.text; visY = $visY } | ConvertTo-Json -Compress)
