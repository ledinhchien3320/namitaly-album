# ==============================================================
#  NAMITALY COPY RAW  -  app cho phong hau ky
#  Doc so sao Bridge ghi trong JPEG o "Thu muc Anh chon",
#  tim RAW cung ten trong "Thu muc anh goc" va copy RAW vao
#  chung thu muc voi JPEG. Chi copy, khong xoa / di chuyen file goc.
#  Ban 1.2: anh khach chon theo muc (album, phong, ban, file) chep vao thu muc con
#  Ban 1.1: tab "Khach chon" tu chep RAW cac anh khach da chon tren
#  web album Namitaly sang Thu muc hau ky.
# ==============================================================

Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase, System.Windows.Forms

# Neu co loi khi mo app: hien thong bao thay vi tat im lang
trap {
    [System.Windows.MessageBox]::Show("Copy RAW gặp lỗi:`n`n$($_.Exception.Message)`n`n(dòng $($_.InvocationInfo.ScriptLineNumber))", 'Copy RAW') | Out-Null
    exit 1
}

# ------------------------------------------------------------------
# PHAN LOI: dung chung cho giao dien va cac luong chay nen
# ------------------------------------------------------------------
$CoreCode = @'
$RawExt = @('.cr2','.cr3','.crw','.nef','.nrw','.arw','.srf','.sr2','.raf','.dng','.orf','.rw2','.rwl','.pef','.srw','.3fr','.iiq','.x3f','.raw')
$JpgExt = @('.jpg','.jpeg')

function Test-UnderPath([string]$Child, [string]$Parent) {
    $c = $Child.TrimEnd('\') + '\'
    $p = $Parent.TrimEnd('\') + '\'
    return $c.StartsWith($p, [System.StringComparison]::OrdinalIgnoreCase)
}

# Liet ke file (de quy), bo qua thu muc he thong cua NAS (@eaDir, #recycle, .xxx)
function Get-FilesSafe([string]$Root) {
    $list  = New-Object 'System.Collections.Generic.List[System.IO.FileInfo]'
    $stack = New-Object System.Collections.Stack
    $stack.Push((New-Object System.IO.DirectoryInfo($Root)))
    while ($stack.Count -gt 0) {
        $d = $stack.Pop()
        try {
            foreach ($f in $d.GetFiles()) { $list.Add($f) }
            foreach ($s in $d.GetDirectories()) {
                $n = $s.Name
                if ($n.StartsWith('@') -or $n.StartsWith('#') -or $n.StartsWith('.')) { continue }
                if ($s.Attributes -band [System.IO.FileAttributes]::ReparsePoint) { continue }
                $stack.Push($s)
            }
        } catch { }
    }
    return ,$list
}

# Doc so sao (xmp:Rating) trong JPEG: chi doc phan dau file, rat nhanh tren NAS
function Get-JpegRating([string]$Path) {
    $fs = $null
    try {
        $fs = New-Object System.IO.FileStream($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite, 8192)
        $br = New-Object System.IO.BinaryReader($fs)
        if ($br.ReadByte() -ne 0xFF -or $br.ReadByte() -ne 0xD8) { return 0 }
        $latin = [System.Text.Encoding]::GetEncoding(28591)
        while ($fs.Position -lt ($fs.Length - 4)) {
            if ($br.ReadByte() -ne 0xFF) { continue }
            $m = $br.ReadByte()
            while ($m -eq 0xFF) { $m = $br.ReadByte() }
            if ($m -eq 0xD9 -or $m -eq 0xDA) { break }
            if (($m -ge 0xD0 -and $m -le 0xD7) -or $m -eq 0x01 -or $m -eq 0x00) { continue }
            $len = ([int]$br.ReadByte() * 256) + [int]$br.ReadByte()
            if ($len -lt 2) { break }
            $dataLen = $len - 2
            if ($m -eq 0xE1) {
                $data = $br.ReadBytes($dataLen)
                $txt = $latin.GetString($data)
                if ($txt.StartsWith('http://ns.adobe.com/xap/1.0/')) {
                    $r = [regex]::Match($txt, 'xmp:Rating\s*(?:=\s*["'']|>)\s*(-?\d+)')
                    if ($r.Success) { return [int]$r.Groups[1].Value }
                    return 0
                }
            } else {
                [void]$fs.Seek($dataLen, [System.IO.SeekOrigin]::Current)
            }
        }
        return 0
    } catch {
        return 0
    } finally {
        if ($fs) { $fs.Dispose() }
    }
}

# Lap ke hoach copy: anh nao duoc chon, RAW nao tuong ung, anh nao thieu
function Get-CopyPlan([string]$ChonDir, [string[]]$GocDirs, [int]$MinRating, $Progress) {
    $ChonDir = $ChonDir.TrimEnd('\')
    $GocDirs = @($GocDirs | ForEach-Object { $_.TrimEnd('\') } | Where-Object { $_ })
    # Thu muc goc nam ben trong thu muc Anh chon: khong lay JPEG o do
    $gocInsideChon = @($GocDirs | Where-Object { (Test-UnderPath $_ $ChonDir) -and ($_ -ne $ChonDir) })

    if ($Progress) { $Progress.Text = 'Đang đọc thư mục Ảnh chọn…' }
    $chonFiles = Get-FilesSafe $ChonDir
    $existing = @{}
    $jpgs = New-Object System.Collections.ArrayList
    foreach ($f in $chonFiles) {
        $existing[$f.FullName.ToLower()] = $f.Length
        if ($JpgExt -contains $f.Extension.ToLower()) {
            $skip = $false
            foreach ($g in $gocInsideChon) { if (Test-UnderPath $f.FullName $g) { $skip = $true; break } }
            if ($skip) { continue }
            [void]$jpgs.Add($f)
        }
    }

    $selected = New-Object System.Collections.ArrayList
    $i = 0
    foreach ($j in $jpgs) {
        $i++
        if ($Progress -and ($i % 25 -eq 0)) { $Progress.Text = "Đang đọc số sao $i / $($jpgs.Count)…" }
        if ($MinRating -le 0) { [void]$selected.Add($j); continue }
        if ((Get-JpegRating $j.FullName) -ge $MinRating) { [void]$selected.Add($j) }
    }

    $rawIndex = @{}
    $xmpSet = @{}
    $seen = @{}
    $gi = 0
    foreach ($g in $GocDirs) {
        $gi++
        if ($Progress) { $Progress.Text = "Đang tìm RAW trong thư mục ảnh gốc $gi / $($GocDirs.Count)…" }
        # Bo qua thu muc Anh chon khi tim RAW (tru khi thu muc goc nam trong no)
        $skipChon = -not (Test-UnderPath $g $ChonDir)
        foreach ($f in (Get-FilesSafe $g)) {
            $full = $f.FullName.ToLower()
            if ($seen.ContainsKey($full)) { continue }
            $seen[$full] = $true
            if ($skipChon -and (Test-UnderPath $f.FullName $ChonDir)) { continue }
            $ext = $f.Extension.ToLower()
            if ($ext -eq '.xmp') { $xmpSet[$full] = $f; continue }
            if ($RawExt -contains $ext) {
                $k = $f.BaseName.ToLower()
                if (-not $rawIndex.ContainsKey($k)) { $rawIndex[$k] = New-Object System.Collections.ArrayList }
                [void]$rawIndex[$k].Add($f)
            }
        }
    }

    $pairs   = New-Object System.Collections.ArrayList
    $missing = New-Object System.Collections.ArrayList
    $toCopy = 0
    foreach ($j in $selected) {
        $k = $j.BaseName.ToLower()
        if (-not $rawIndex.ContainsKey($k)) { [void]$missing.Add($j.Name); continue }
        $cands = @($rawIndex[$k])
        $raw = $null
        if ($cands.Count -eq 1) { $raw = $cands[0] }
        else {
            $same = @($cands | Where-Object { $_.DirectoryName -eq $j.DirectoryName })
            if ($same.Count -ge 1) { $raw = $same[0] }
            else { [void]$missing.Add("$($j.Name) (trùng tên $($cands.Count) RAW)"); continue }
        }
        $dst = Join-Path $j.DirectoryName $raw.Name
        $already = $existing.ContainsKey($dst.ToLower()) -and ($existing[$dst.ToLower()] -eq $raw.Length)
        if (-not $already) { $toCopy++ }
        $xmpPath = [System.IO.Path]::ChangeExtension($raw.FullName, '.xmp')
        $xmpName = $null
        if ($xmpSet.ContainsKey($xmpPath.ToLower())) { $xmpName = $xmpSet[$xmpPath.ToLower()].Name }
        [void]$pairs.Add([pscustomobject]@{
            SrcDir = $raw.DirectoryName; Name = $raw.Name; Size = $raw.Length
            DstDir = $j.DirectoryName;   XmpName = $xmpName; Already = $already
        })
    }

    return [pscustomobject]@{
        Selected = $selected.Count; Pairs = $pairs; Missing = $missing; ToCopy = $toCopy
    }
}
'@

# Luong chay nen: quet de xem truoc
$ScanScript = "param(`$Sync, `$Id, `$Chon, `$Goc, `$Min, `$Prog)`n" + $CoreCode + @'

try {
    $plan = Get-CopyPlan $Chon $Goc $Min $Prog
    $Sync["Scan$Id"] = @{ Id = $Id; Plan = $plan; Chon = $Chon; Goc = ($Goc -join '|'); Min = $Min }
} catch {
    $Sync["Scan$Id"] = @{ Id = $Id; Error = $_.Exception.Message }
}
'@

# Luong chay nen: copy lan luot tung thu muc trong hang doi
$WorkerScript = "param(`$Sync)`n" + $CoreCode + @'

try {
    while (-not $Sync.Stop) {
        $item = $null
        foreach ($it in $Sync.Items.ToArray()) { if ($it.Status -eq 'cho') { $item = $it; break } }
        if (-not $item) { break }
        try {
            $plan = $item.Plan
            if (-not $plan) {
                $item.Status = 'quet'
                $plan = Get-CopyPlan $item.ChonDir $item.GocDirs $item.MinRating $item
            }
            $item.Plan = $null
            $item.Missing = @($plan.Missing)
            $item.Total = $plan.Pairs.Count
            $todo = @($plan.Pairs | Where-Object { -not $_.Already })
            $item.Done = $item.Total - $todo.Count
            $item.DoneAtStart = $item.Done
            $item.StartTime = Get-Date
            $item.Status = 'copy'

            # Copy theo tung nhom (cung thu muc nguon -> dich), moi lan toi da 30 RAW
            $groups = $todo | Group-Object { $_.SrcDir + '|' + $_.DstDir }
            foreach ($g in $groups) {
                $list = @($g.Group)
                for ($s = 0; $s -lt $list.Count; $s += 30) {
                    while ($Sync.Pause -and -not $Sync.Stop) { Start-Sleep -Milliseconds 300 }
                    if ($Sync.Stop) { break }
                    $chunk = @($list[$s..([Math]::Min($s + 29, $list.Count - 1))])
                    $names = New-Object System.Collections.ArrayList
                    foreach ($p in $chunk) { [void]$names.Add($p.Name); if ($p.XmpName) { [void]$names.Add($p.XmpName) } }
                    $rc = @($chunk[0].SrcDir, $chunk[0].DstDir) + $names + @('/MT:8', '/R:10', '/W:10', '/NP', '/NFL', '/NDL', '/NJH', '/NJS', '/XJ')
                    & robocopy.exe @rc | Out-Null
                    $item.Done = $item.Done + $chunk.Count
                }
                if ($Sync.Stop) { break }
            }
            if ($Sync.Stop) { $item.Status = 'cho'; break }

            # Kiem tra lai: file dich phai ton tai va dung dung luong
            $item.Status = 'kiemtra'
            $failed = New-Object System.Collections.ArrayList
            $dstFiles = @{}
            foreach ($d in @($plan.Pairs | ForEach-Object { $_.DstDir } | Select-Object -Unique)) {
                try { foreach ($f in (New-Object System.IO.DirectoryInfo($d)).GetFiles()) { $dstFiles[$f.FullName.ToLower()] = $f.Length } } catch { }
            }
            foreach ($p in $plan.Pairs) {
                $t = (Join-Path $p.DstDir $p.Name).ToLower()
                if (-not $dstFiles.ContainsKey($t) -or $dstFiles[$t] -ne $p.Size) { [void]$failed.Add($p.Name) }
            }
            $item.Failed = @($failed)
            $item.Done = $item.Total - $failed.Count
            $item.Status = 'xong'
        } catch {
            $item.Error = $_.Exception.Message
            $item.Status = 'loi'
        }
    }
} finally {
    $Sync.WorkerRunning = $false
}
'@

# Luong chay nen: hoi web album, chep RAW anh khach chon sang Thu muc hau ky
$KhachScript = "param(`$K)`n" + $CoreCode + @'

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ProgressPreference = 'SilentlyContinue'

function Call-Api([string]$Method, [string]$Path, [string]$Token, $Body) {
    # HttpWebRequest thay cho Invoke-WebRequest: Invoke-WebRequest cua Windows PowerShell 5.1 hong voi lenh PATCH
    $req = [System.Net.HttpWebRequest]::Create($K.Url + $Path)
    $req.Method = $Method
    $req.Timeout = 60000
    $req.Headers.Add('apikey', $K.Key)
    $req.Headers.Add('Authorization', 'Bearer ' + $Token)
    $req.Headers.Add('Prefer', 'return=minimal')
    $req.ContentType = 'application/json; charset=utf-8'
    $json = '{}'
    if ($null -ne $Body) { $json = ($Body | ConvertTo-Json -Depth 6 -Compress) }
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
    $req.ContentLength = $bytes.Length
    $resp = $null
    try {
        $s = $req.GetRequestStream(); $s.Write($bytes, 0, $bytes.Length); $s.Close()
        $resp = $req.GetResponse()
    } catch {
        $ex = $_.Exception
        while ($ex.InnerException -and -not ($ex -is [System.Net.WebException])) { $ex = $ex.InnerException }
        $msg = $ex.Message
        if ($ex -is [System.Net.WebException] -and $ex.Response) {
            try { $er = New-Object System.IO.StreamReader($ex.Response.GetResponseStream(), [System.Text.Encoding]::UTF8); $msg = $er.ReadToEnd(); $er.Close() } catch { }
        }
        throw $msg
    }
    $sr = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
    $txt = $sr.ReadToEnd(); $sr.Close(); $resp.Close()
    if (-not $txt -or -not $txt.Trim()) { return $null }
    return ($txt | ConvertFrom-Json)
}

function Safe-Name([string]$Name) {
    $n = ($Name -replace '[\\/:*?"<>|]', ' ').Trim().TrimEnd('.')
    if (-not $n) { $n = 'Album' }
    return $n
}

try {
    # Lam moi phien dang nhap (ma moi phai luu lai, ma cu het hieu luc)
    $tok = Call-Api 'POST' '/auth/v1/token?grant_type=refresh_token' $K.Key @{ refresh_token = $K.Refresh }
    $K.NewRefresh = $tok.refresh_token
    $access = $tok.access_token

    $queue = @(Call-Api 'POST' '/rest/v1/rpc/raw_copy_queue' $access @{})
    $queue = @($queue | Where-Object { $_ -and $_.id })
    foreach ($a in $queue) {
        if ($K.Stop) { break }
        $id = [string]$a.id
        if ($K.FailAt.ContainsKey($id) -and ((Get-Date) - $K.FailAt[$id]).TotalMinutes -lt 10) { continue }
        $title = [string]$a.title
        $row = [hashtable]::Synchronized(@{ Id = $id; Title = $title; Text = 'Đang tìm RAW…'; Tone = 'run' })
        [void]$K.Rows.Add($row)
        try {
            $src = ([string]$a.nas_folder).Trim().Trim('"').TrimEnd('\')
            if (-not (Test-Path -LiteralPath $src -PathType Container)) { throw "không mở được thư mục NAS: $src" }
            $dest = Join-Path $K.HauKy (Safe-Name $title)
            if (-not (Test-Path -LiteralPath $dest)) { New-Item -ItemType Directory -Path $dest -Force | Out-Null }

            # Danh muc RAW trong thu muc cua cap doi (moi the nho mot thu muc con)
            $idx = @{}
            foreach ($f in (Get-FilesSafe $src)) {
                if (Test-UnderPath $f.FullName $K.HauKy) { continue }
                $ext = $f.Extension.ToLower()
                if (($RawExt -contains $ext) -or $ext -eq '.xmp') {
                    # khong dat ten $k: PowerShell khong phan biet hoa thuong, $k se de len $K
                    $nameKey = $f.BaseName.ToLower()
                    if (-not $idx.ContainsKey($nameKey)) { $idx[$nameKey] = New-Object System.Collections.ArrayList }
                    [void]$idx[$nameKey].Add($f)
                }
            }

            # Album chia muc (anh album, phong, ban, file): moi ma kem ten thu muc con; album thuong: chep thang vao $dest
            $items = @()
            if ($a.items) { $items = @($a.items | Where-Object { $_ -and $_.code } | ForEach-Object { @{ Code = [string]$_.code; Folder = [string]$_.folder } }) }
            if ($items.Count -eq 0) { $items = @($a.codes | ForEach-Object { [string]$_ } | Where-Object { $_ } | ForEach-Object { @{ Code = $_; Folder = '' } }) }
            $codes = @($items | ForEach-Object { $_.Code })
            $missing = New-Object System.Collections.ArrayList
            $failed  = New-Object System.Collections.ArrayList
            $ok = 0; $i = 0
            foreach ($item in $items) {
                $code = $item.Code
                $i++
                $row.Text = "Đang chép $i / $($codes.Count)…"
                $into = $dest
                if ($item.Folder) {
                    $into = Join-Path $dest (Safe-Name $item.Folder)
                    if (-not (Test-Path -LiteralPath $into)) { New-Item -ItemType Directory -Path $into -Force | Out-Null }
                }
                $all = @(); if ($idx.ContainsKey($code.ToLower())) { $all = @($idx[$code.ToLower()]) }
                $raws = @($all | Where-Object { $RawExt -contains $_.Extension.ToLower() })
                if ($raws.Count -eq 0) { [void]$missing.Add($code); continue }
                $good = $true
                foreach ($f in $all) {
                    # Hai may anh trung so file: giu ca hai, ghi them ten thu muc the
                    $name = $f.Name
                    if ($raws.Count -gt 1) { $name = $f.Directory.Name + '_' + $f.Name }
                    $to = Join-Path $into $name
                    try {
                        if (-not ((Test-Path -LiteralPath $to) -and ((Get-Item -LiteralPath $to).Length -eq $f.Length))) {
                            [System.IO.File]::Copy($f.FullName, $to, $true)
                        }
                        if ((Get-Item -LiteralPath $to).Length -ne $f.Length) { throw 'sai dung lượng' }
                    } catch { $good = $false; [void]$failed.Add($f.Name) }
                }
                if ($good) { $ok++ }
            }

            # Ghi chu cua khach cho tung anh
            $notes = @($a.notes | Where-Object { $_ })
            if ($notes.Count -gt 0) {
                $byLower = @{}; foreach ($c in $codes) { $byLower[$c.ToLower()] = $c }
                $lines = foreach ($n in $notes) {
                    $c = [string]$n.code; if ($byLower.ContainsKey($c.ToLower())) { $c = $byLower[$c.ToLower()] } else { $c = $c.ToUpper() }
                    "$c`t$([string]$n.text)"
                }
                [System.IO.File]::WriteAllText((Join-Path $dest 'GHI CHU KHACH.txt'), (($lines -join "`r`n") + "`r`n"), (New-Object System.Text.UTF8Encoding $true))
            }

            if ($failed.Count -gt 0) {
                $note = "Lỗi chép $($failed.Count) file: " + ((@($failed) | Select-Object -First 8) -join ', ')
                $row.Tone = 'bad'
            } elseif ($missing.Count -gt 0) {
                $note = "Thiếu $($missing.Count)/$($codes.Count) RAW: " + ((@($missing) | Select-Object -First 10) -join ', ')
                if ($missing.Count -gt 10) { $note += ' …' }
                $row.Tone = 'bad'
            } else {
                $note = "Đã chép $ok/$($codes.Count) RAW vào thư mục $(Split-Path $dest -Leaf)"
                $row.Tone = 'ok'
            }
            $row.Text = $note

            # Bao ve web; moc thoi gian khong som hon luc khach gui de khong chep lai lien tuc
            $now = [DateTime]::UtcNow
            $sub = ([DateTimeOffset]::Parse([string]$a.submitted_at, [Globalization.CultureInfo]::InvariantCulture)).UtcDateTime
            if ($now -lt $sub) { $now = $sub }
            [void](Call-Api 'PATCH' ('/rest/v1/albums?id=eq.' + $id) $access @{ raw_copied_at = $now.ToString('o'); raw_copy_note = $note })
            if ($K.FailAt.ContainsKey($id)) { $K.FailAt.Remove($id) }
        } catch {
            $msg = [string]$_.Exception.Message
            if ($_.InvocationInfo -and $_.InvocationInfo.ScriptLineNumber) { $msg += " (dòng $($_.InvocationInfo.ScriptLineNumber))" }
            $row.Text = 'Lỗi: ' + $msg; $row.Tone = 'bad'
            $K.FailAt[$id] = Get-Date
            try { [void](Call-Api 'PATCH' ('/rest/v1/albums?id=eq.' + $id) $access @{ raw_copy_note = ('Lỗi: ' + $msg) }) } catch { }
        }
    }
    $K.Checked = Get-Date
    $K.Found = $queue.Count
} catch {
    $K.Error = [string]$_
    if ($_.InvocationInfo -and $_.InvocationInfo.ScriptLineNumber) { $K.Error += " (dòng $($_.InvocationInfo.ScriptLineNumber))" }
} finally {
    $K.Running = $false
}
'@

. ([scriptblock]::Create($CoreCode))

# ------------------------------------------------------------------
# GIAO DIEN
# ------------------------------------------------------------------
[xml]$Xaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="Namitaly · Copy RAW 1.2" Width="820" Height="720" MinWidth="620" MinHeight="560"
        Background="#141518" Foreground="#E8E9EC" FontFamily="Segoe UI" FontSize="15"
        WindowStartupLocation="CenterScreen" AllowDrop="True">
  <Window.Resources>
    <Style x:Key="Btn" TargetType="Button">
      <Setter Property="Foreground" Value="#E8E9EC"/>
      <Setter Property="Background" Value="#2B2D33"/>
      <Setter Property="BorderBrush" Value="Transparent"/>
      <Setter Property="BorderThickness" Value="0"/>
      <Setter Property="Padding" Value="18,0"/>
      <Setter Property="MinHeight" Value="44"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border x:Name="b" Background="{TemplateBinding Background}" BorderBrush="{TemplateBinding BorderBrush}"
                    BorderThickness="{TemplateBinding BorderThickness}" CornerRadius="8" Padding="{TemplateBinding Padding}">
              <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsMouseOver" Value="True"><Setter TargetName="b" Property="Opacity" Value="0.85"/></Trigger>
              <Trigger Property="IsEnabled" Value="False"><Setter TargetName="b" Property="Opacity" Value="0.35"/></Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
    <Style x:Key="Primary" TargetType="Button" BasedOn="{StaticResource Btn}">
      <Setter Property="Background" Value="#4A9EFF"/>
      <Setter Property="Foreground" Value="#0D1B2E"/>
      <Setter Property="FontWeight" Value="Bold"/>
      <Setter Property="Padding" Value="32,0"/>
      <Setter Property="MinHeight" Value="50"/>
    </Style>
    <Style x:Key="Outline" TargetType="Button" BasedOn="{StaticResource Btn}">
      <Setter Property="Background" Value="Transparent"/>
      <Setter Property="BorderBrush" Value="#3A3D45"/>
      <Setter Property="BorderThickness" Value="1"/>
      <Setter Property="FontWeight" Value="SemiBold"/>
      <Setter Property="MinHeight" Value="50"/>
    </Style>
    <Style x:Key="Tab" TargetType="RadioButton">
      <Setter Property="Foreground" Value="#B4B7BF"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Margin" Value="0,0,4,0"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="RadioButton">
            <Border x:Name="b" Background="Transparent" CornerRadius="8" Padding="16,8">
              <ContentPresenter/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsChecked" Value="True">
                <Setter TargetName="b" Property="Background" Value="#2A3A52"/>
                <Setter Property="Foreground" Value="#CFE4FF"/>
                <Setter Property="FontWeight" Value="SemiBold"/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
    <Style x:Key="Pill" TargetType="RadioButton">
      <Setter Property="Foreground" Value="#B4B7BF"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Margin" Value="0,0,8,8"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="RadioButton">
            <Border x:Name="b" Background="Transparent" BorderBrush="#3A3D45" BorderThickness="1" CornerRadius="8" Padding="16,0" MinHeight="44">
              <ContentPresenter VerticalAlignment="Center"/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsChecked" Value="True">
                <Setter TargetName="b" Property="Background" Value="#1F3350"/>
                <Setter TargetName="b" Property="BorderBrush" Value="#4A9EFF"/>
                <Setter TargetName="b" Property="BorderThickness" Value="2"/>
                <Setter Property="Foreground" Value="#E8E9EC"/>
                <Setter Property="FontWeight" Value="SemiBold"/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
    <Style TargetType="TextBox">
      <Setter Property="Background" Value="#1C1D21"/>
      <Setter Property="Foreground" Value="#E8E9EC"/>
      <Setter Property="BorderBrush" Value="#2B2D33"/>
      <Setter Property="CaretBrush" Value="#E8E9EC"/>
      <Setter Property="FontFamily" Value="Consolas"/>
      <Setter Property="FontSize" Value="14"/>
      <Setter Property="Padding" Value="8,0"/>
      <Setter Property="MinHeight" Value="44"/>
      <Setter Property="VerticalContentAlignment" Value="Center"/>
    </Style>
  </Window.Resources>

  <DockPanel>
    <Border DockPanel.Dock="Top" Background="#1C1D21" BorderBrush="#2B2D33" BorderThickness="0,0,0,1" Height="56" Padding="24,0">
      <StackPanel Orientation="Horizontal" VerticalAlignment="Center">
        <TextBlock Text="Copy RAW" FontWeight="Bold" FontSize="16" VerticalAlignment="Center" Margin="0,0,24,0"/>
        <RadioButton x:Name="TabCopy" Content="Copy" Style="{StaticResource Tab}" GroupName="tabs" IsChecked="True"/>
        <RadioButton x:Name="TabQueue" Content="Hàng đợi" Style="{StaticResource Tab}" GroupName="tabs"/>
        <RadioButton x:Name="TabKhach" Content="Khách chọn" Style="{StaticResource Tab}" GroupName="tabs"/>
      </StackPanel>
    </Border>

    <Grid>
      <!-- TRANG COPY -->
      <ScrollViewer x:Name="PageCopy" VerticalScrollBarVisibility="Auto">
        <StackPanel Margin="24,28" MaxWidth="720">
          <TextBlock Text="Thư mục Ảnh chọn" FontWeight="SemiBold" Margin="0,0,0,8"/>
          <DockPanel>
            <Button x:Name="BtnChon" DockPanel.Dock="Right" Content="Chọn" Style="{StaticResource Btn}" Margin="8,0,0,0"/>
            <TextBox x:Name="TxtChon"/>
          </DockPanel>
          <TextBlock Text="Kéo thả thư mục vào cửa sổ, hoặc dán đường dẫn rồi bấm Enter" FontSize="12" Foreground="#8A8E97" Margin="0,6,0,0"/>

          <TextBlock Text="Thư mục ảnh gốc" FontWeight="SemiBold" Margin="0,22,0,8"/>
          <Border x:Name="GocBox" Background="#1C1D21" BorderBrush="#2B2D33" BorderThickness="1" CornerRadius="8" Padding="12" AllowDrop="True">
            <StackPanel>
              <TextBlock x:Name="TxtGocNote" Text="Chưa có thư mục nào." Foreground="#8A8E97" FontSize="13" Margin="0,0,0,8" TextWrapping="Wrap"/>
              <StackPanel x:Name="GocList"/>
              <Button x:Name="BtnGoc" Content="+ Thêm thư mục ảnh gốc" Style="{StaticResource Btn}" HorizontalAlignment="Left"/>
            </StackPanel>
          </Border>
          <TextBlock Text="Thêm được nhiều thư mục (mỗi thẻ một thư mục). Kéo thả nhiều thư mục vào khung này cũng được." FontSize="12" Foreground="#8A8E97" Margin="0,6,0,0" TextWrapping="Wrap"/>

          <TextBlock Text="Lấy ảnh" FontWeight="SemiBold" Margin="0,22,0,8"/>
          <WrapPanel>
            <RadioButton x:Name="R1" Content="Từ 1 sao" Style="{StaticResource Pill}" GroupName="sao" IsChecked="True"/>
            <RadioButton x:Name="R2" Content="Từ 2 sao" Style="{StaticResource Pill}" GroupName="sao"/>
            <RadioButton x:Name="R3" Content="Từ 3 sao" Style="{StaticResource Pill}" GroupName="sao"/>
            <RadioButton x:Name="R0" Content="Tất cả ảnh" Style="{StaticResource Pill}" GroupName="sao"/>
          </WrapPanel>

          <Border Background="#1C1D21" BorderBrush="#2B2D33" BorderThickness="1" CornerRadius="12" Padding="20" Margin="0,16,0,0">
            <StackPanel>
              <TextBlock x:Name="TxtStatus" Foreground="#9EA2AB" FontSize="13" TextWrapping="Wrap" Text="Chọn thư mục Ảnh chọn để bắt đầu."/>
              <WrapPanel Margin="0,10,0,0">
                <StackPanel Margin="0,0,40,0">
                  <TextBlock Text="Ảnh đã chọn" FontSize="13" Foreground="#9EA2AB"/>
                  <TextBlock x:Name="NumSel" Text="–" FontSize="32" FontWeight="Bold"/>
                </StackPanel>
                <StackPanel Margin="0,0,40,0">
                  <TextBlock Text="Có RAW" FontSize="13" Foreground="#9EA2AB"/>
                  <TextBlock x:Name="NumRaw" Text="–" FontSize="32" FontWeight="Bold" Foreground="#5FD08A"/>
                </StackPanel>
                <StackPanel>
                  <TextBlock Text="Thiếu RAW" FontSize="13" Foreground="#9EA2AB"/>
                  <TextBlock x:Name="NumMiss" Text="–" FontSize="32" FontWeight="Bold" Foreground="#FF7B7E"/>
                </StackPanel>
              </WrapPanel>
              <TextBlock x:Name="TxtMissing" TextWrapping="Wrap" FontSize="13" Foreground="#B4B7BF" Margin="0,8,0,0" Visibility="Collapsed"/>
            </StackPanel>
          </Border>

          <StackPanel Orientation="Horizontal" HorizontalAlignment="Right" Margin="0,20,0,0">
            <Button x:Name="BtnQueue" Content="Thêm vào hàng đợi" Style="{StaticResource Outline}" IsEnabled="False"/>
            <Button x:Name="BtnCopy" Content="Copy" Style="{StaticResource Primary}" Margin="12,0,0,0" IsEnabled="False"/>
          </StackPanel>
        </StackPanel>
      </ScrollViewer>

      <!-- TRANG HANG DOI -->
      <DockPanel x:Name="PageQueue" Visibility="Collapsed" Margin="24,28" MaxWidth="720">
        <DockPanel DockPanel.Dock="Bottom" Margin="0,16,0,0" LastChildFill="False">
          <Button x:Name="BtnPause" DockPanel.Dock="Right" Content="Tạm dừng" Style="{StaticResource Outline}"/>
          <Button x:Name="BtnClear" DockPanel.Dock="Right" Content="Xoá mục đã xong" Style="{StaticResource Outline}" Margin="0,0,12,0"/>
        </DockPanel>
        <TextBlock x:Name="TxtQueueEmpty" DockPanel.Dock="Top" Text="Chưa có thư mục nào trong hàng đợi." Foreground="#9EA2AB"/>
        <ScrollViewer VerticalScrollBarVisibility="Auto">
          <StackPanel x:Name="QueueList"/>
        </ScrollViewer>
      </DockPanel>

      <!-- TRANG KHACH CHON: tu chep RAW anh khach chon tren web album -->
      <ScrollViewer x:Name="PageKhach" Visibility="Collapsed" VerticalScrollBarVisibility="Auto">
        <StackPanel Margin="24,28" MaxWidth="720">
          <TextBlock Text="Khi khách bấm Gửi lựa chọn trên web album, app tự chép RAW những ảnh khách chọn vào Thư mục hậu kỳ. Cứ để app mở là được."
                     TextWrapping="Wrap" Foreground="#9EA2AB" FontSize="13" Margin="0,0,0,20"/>

          <StackPanel x:Name="KLoginBox">
            <TextBlock Text="Đăng nhập tài khoản web album" FontWeight="SemiBold" Margin="0,0,0,8"/>
            <TextBox x:Name="KEmail" FontFamily="Segoe UI" Margin="0,0,0,8"/>
            <PasswordBox x:Name="KPass" Background="#1C1D21" Foreground="#E8E9EC" BorderBrush="#2B2D33" CaretBrush="#E8E9EC"
                         FontSize="14" Padding="8,0" MinHeight="44" VerticalContentAlignment="Center"/>
            <TextBlock Text="Email ở ô trên, mật khẩu ở ô dưới. Chỉ cần đăng nhập một lần trên máy này." FontSize="12" Foreground="#8A8E97" Margin="0,6,0,0"/>
            <Button x:Name="BtnKLogin" Content="Đăng nhập" Style="{StaticResource Btn}" HorizontalAlignment="Left" Margin="0,12,0,0"/>
          </StackPanel>
          <DockPanel x:Name="KUserBox" Visibility="Collapsed" Margin="0,0,0,4">
            <Button x:Name="BtnKLogout" DockPanel.Dock="Right" Content="Đăng xuất" Style="{StaticResource Btn}" MinHeight="36" Padding="14,0"/>
            <TextBlock x:Name="KUser" VerticalAlignment="Center" Foreground="#B4B7BF"/>
          </DockPanel>

          <TextBlock Text="Thư mục hậu kỳ" FontWeight="SemiBold" Margin="0,22,0,8"/>
          <DockPanel>
            <Button x:Name="BtnHauKy" DockPanel.Dock="Right" Content="Chọn" Style="{StaticResource Btn}" Margin="8,0,0,0"/>
            <TextBox x:Name="TxtHauKy"/>
          </DockPanel>
          <TextBlock Text="RAW của mỗi album nằm trong một thư mục con mang tên album." FontSize="12" Foreground="#8A8E97" Margin="0,6,0,0"/>

          <CheckBox x:Name="ChkAuto" Content="Tự chép khi khách gửi lựa chọn" Foreground="#E8E9EC" Margin="0,20,0,0" IsChecked="True"/>

          <Border Background="#1C1D21" BorderBrush="#2B2D33" BorderThickness="1" CornerRadius="12" Padding="20" Margin="0,16,0,0">
            <StackPanel>
              <DockPanel>
                <Button x:Name="BtnKNow" DockPanel.Dock="Right" Content="Kiểm tra ngay" Style="{StaticResource Btn}" MinHeight="36" Padding="14,0"/>
                <TextBlock x:Name="KStatus" Text="Chưa kiểm tra." Foreground="#9EA2AB" FontSize="13" TextWrapping="Wrap" VerticalAlignment="Center"/>
              </DockPanel>
              <StackPanel x:Name="KList" Margin="0,12,0,0"/>
            </StackPanel>
          </Border>
        </StackPanel>
      </ScrollViewer>
    </Grid>
  </DockPanel>
</Window>
'@

$Win = [Windows.Markup.XamlReader]::Load((New-Object System.Xml.XmlNodeReader $Xaml))
$xns = 'http://schemas.microsoft.com/winfx/2006/xaml'
foreach ($n in $Xaml.SelectNodes("//*[@*[local-name()='Name']]")) {
    $nm = $n.GetAttribute('Name', $xns)
    if ($nm) { Set-Variable -Name $nm -Value $Win.FindName($nm) -Scope Script }
}

function Brush([string]$Hex) { return (New-Object System.Windows.Media.BrushConverter).ConvertFromString($Hex) }

# ------------------------------------------------------------------
# TRANG THAI CHUNG
# ------------------------------------------------------------------
$Sync = [hashtable]::Synchronized(@{
    Items = [System.Collections.ArrayList]::Synchronized((New-Object System.Collections.ArrayList))
    Pause = $false; Stop = $false; WorkerRunning = $false
})
$script:ScanId    = 0
$script:ScanProg  = $null
$script:ScanJobs  = New-Object System.Collections.ArrayList
$script:Plan      = $null
$script:PlanKey   = ''
$script:GocAuto   = $true
$script:NextId    = 0
$script:Rows      = @{}
$script:LastChon  = ''
$script:LastGoc   = ''
$script:GocDirs   = New-Object System.Collections.ArrayList

# Cai dat ghi nho giua cac lan mo app
$SettingsDir  = Join-Path $env:APPDATA 'NamitalyCopyRAW'
$SettingsFile = Join-Path $SettingsDir 'settings.json'
$Settings = @{ LastBrowse = ''; MinRating = 1; HauKy = ''; KEmail = ''; KToken = ''; KAuto = $true }
try {
    if (Test-Path -LiteralPath $SettingsFile) {
        $j = Get-Content -LiteralPath $SettingsFile -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($j.LastBrowse) { $Settings.LastBrowse = [string]$j.LastBrowse }
        if ($null -ne $j.MinRating) { $Settings.MinRating = [int]$j.MinRating }
        if ($j.HauKy) { $Settings.HauKy = [string]$j.HauKy }
        if ($j.KEmail) { $Settings.KEmail = [string]$j.KEmail }
        if ($j.KToken) { $Settings.KToken = [string]$j.KToken }
        if ($null -ne $j.KAuto) { $Settings.KAuto = [bool]$j.KAuto }
    }
} catch { }
function Save-Settings {
    try {
        if (-not (Test-Path -LiteralPath $SettingsDir)) { New-Item -ItemType Directory -Path $SettingsDir | Out-Null }
        ($Settings | ConvertTo-Json) | Set-Content -LiteralPath $SettingsFile -Encoding UTF8
    } catch { }
}
switch ($Settings.MinRating) { 0 { $R0.IsChecked = $true } 2 { $R2.IsChecked = $true } 3 { $R3.IsChecked = $true } default { $R1.IsChecked = $true } }

function Get-MinRating {
    if ($R0.IsChecked) { return 0 }
    if ($R2.IsChecked) { return 2 }
    if ($R3.IsChecked) { return 3 }
    return 1
}

function Pick-Folder([string]$Title, [string]$Start) {
    $dlg = New-Object System.Windows.Forms.FolderBrowserDialog
    $dlg.Description = $Title
    $dlg.ShowNewFolderButton = $false
    if ($Start -and (Test-Path -LiteralPath $Start)) { $dlg.SelectedPath = $Start }
    elseif ($Settings.LastBrowse -and (Test-Path -LiteralPath $Settings.LastBrowse)) { $dlg.SelectedPath = $Settings.LastBrowse }
    if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
        $Settings.LastBrowse = $dlg.SelectedPath
        Save-Settings
        return $dlg.SelectedPath
    }
    return $null
}

function Short-Name([string]$Path) {
    $p = $Path.TrimEnd('\')
    $leaf = Split-Path $p -Leaf
    $parent = Split-Path $p -Parent
    if ($parent) { return (Split-Path $parent -Leaf) + '\' + $leaf }
    return $leaf
}

# ------------------------------------------------------------------
# XEM TRUOC
# ------------------------------------------------------------------
function Reset-Preview([string]$Message) {
    $script:Plan = $null
    $NumSel.Text = '–'; $NumRaw.Text = '–'; $NumMiss.Text = '–'
    $TxtMissing.Visibility = 'Collapsed'
    $BtnCopy.Content = 'Copy'; $BtnCopy.IsEnabled = $false; $BtnQueue.IsEnabled = $false
    $TxtStatus.Foreground = Brush '#9EA2AB'
    $TxtStatus.Text = $Message
}

function Render-Goc {
    $GocList.Children.Clear()
    foreach ($g in $script:GocDirs) {
        $row = New-Object System.Windows.Controls.DockPanel
        $row.Margin = '0,0,0,8'
        $btn = New-Object System.Windows.Controls.Button
        $btn.Style = $Win.FindResource('Btn'); $btn.MinHeight = 32; $btn.Padding = '12,0'
        $btn.Margin = '8,0,0,0'; $btn.Content = 'Bỏ'; $btn.Tag = $g
        [System.Windows.Controls.DockPanel]::SetDock($btn, 'Right')
        $btn.Add_Click({ param($s, $e) Remove-Goc ([string]$s.Tag) })
        $t = New-Object System.Windows.Controls.TextBlock
        $t.Text = $g; $t.ToolTip = $g; $t.FontFamily = 'Consolas'; $t.FontSize = 14
        $t.VerticalAlignment = 'Center'; $t.TextTrimming = 'CharacterEllipsis'
        [void]$row.Children.Add($btn); [void]$row.Children.Add($t)
        [void]$GocList.Children.Add($row)
    }
    if ($script:GocDirs.Count -eq 0) { $TxtGocNote.Text = 'Chưa có thư mục nào.'; $TxtGocNote.Visibility = 'Visible' }
    elseif ($script:GocAuto) { $TxtGocNote.Text = 'Tự điền: thư mục chứa Ảnh chọn. Nếu RAW nằm chỗ khác, bấm Bỏ rồi thêm đúng các thư mục thẻ.'; $TxtGocNote.Visibility = 'Visible' }
    else { $TxtGocNote.Visibility = 'Collapsed' }
}

function Add-Goc([string[]]$Paths) {
    if ($script:GocAuto) { $script:GocDirs.Clear(); $script:GocAuto = $false }
    foreach ($p in $Paths) {
        $p = ([string]$p).Trim().TrimEnd('\')
        if (-not $p -or -not (Test-Path -LiteralPath $p -PathType Container)) { continue }
        $dup = $false
        foreach ($g in $script:GocDirs) { if ($g -ieq $p) { $dup = $true } }
        if (-not $dup) { [void]$script:GocDirs.Add($p) }
    }
    Render-Goc
    Start-Scan
}

function Remove-Goc([string]$Path) {
    foreach ($g in @($script:GocDirs)) { if ($g -ieq $Path) { $script:GocDirs.Remove($g) } }
    $script:GocAuto = $false
    Render-Goc
    Start-Scan
}

function Set-ChonFolder([string]$Path) {
    $TxtChon.Text = $Path
    if ($script:GocAuto -or $script:GocDirs.Count -eq 0) {
        $script:GocDirs.Clear()
        $parent = Split-Path $Path.TrimEnd('\') -Parent
        if ($parent) { [void]$script:GocDirs.Add($parent) }
        $script:GocAuto = $true
        Render-Goc
    }
    Start-Scan
}

function Start-Scan {
    $chon = $TxtChon.Text.Trim().TrimEnd('\')
    $gocs = [string[]]@($script:GocDirs)
    $goc  = $gocs -join '|'
    $script:LastChon = $chon; $script:LastGoc = $goc
    $script:ScanId++
    if (-not $chon) { Reset-Preview 'Chọn thư mục Ảnh chọn để bắt đầu.'; return }
    if (-not (Test-Path -LiteralPath $chon -PathType Container)) { Reset-Preview 'Không tìm thấy thư mục Ảnh chọn.'; $TxtStatus.Foreground = Brush '#FF7B7E'; return }
    if ($gocs.Count -eq 0) { Reset-Preview 'Thêm thư mục ảnh gốc (thư mục chứa RAW).'; return }
    foreach ($g in $gocs) { if (-not (Test-Path -LiteralPath $g -PathType Container)) { Reset-Preview "Không tìm thấy thư mục ảnh gốc: $g"; $TxtStatus.Foreground = Brush '#FF7B7E'; return } }

    Reset-Preview 'Đang quét…'
    $NumSel.Text = '…'; $NumRaw.Text = '…'; $NumMiss.Text = '…'
    $min = Get-MinRating
    $script:ScanProg = [hashtable]::Synchronized(@{ Id = $script:ScanId; Text = 'Đang quét…' })
    $rs = [runspacefactory]::CreateRunspace(); $rs.Open()
    $ps = [powershell]::Create(); $ps.Runspace = $rs
    [void]$ps.AddScript($ScanScript).AddArgument($Sync).AddArgument($script:ScanId).AddArgument($chon).AddArgument($gocs).AddArgument($min).AddArgument($script:ScanProg)
    $h = $ps.BeginInvoke()
    [void]$script:ScanJobs.Add(@{ Ps = $ps; Handle = $h })
}

function Apply-ScanResult($r) {
    if ($r.Error) { Reset-Preview ('Lỗi khi quét: ' + $r.Error); $TxtStatus.Foreground = Brush '#FF7B7E'; return }
    $p = $r.Plan
    $script:Plan = $p
    $script:PlanKey = "$($r.Chon)|$($r.Goc)|$($r.Min)"
    $NumSel.Text  = '{0:N0}' -f $p.Selected
    $NumRaw.Text  = '{0:N0}' -f $p.Pairs.Count
    $NumMiss.Text = '{0:N0}' -f $p.Missing.Count
    if ($p.Missing.Count -gt 0) {
        $names = @($p.Missing | Select-Object -First 30)
        $txt = 'Thiếu: ' + ($names -join ', ')
        if ($p.Missing.Count -gt 30) { $txt += " … và $($p.Missing.Count - 30) ảnh khác" }
        $TxtMissing.Text = $txt
        $TxtMissing.Visibility = 'Visible'
    }
    $TxtStatus.Foreground = Brush '#9EA2AB'
    if ($p.Selected -eq 0) {
        $TxtStatus.Text = 'Không có ảnh nào được gắn sao trong thư mục này.'
        return
    }
    if ($p.ToCopy -gt 0) {
        $TxtStatus.Text = 'RAW sẽ được copy vào chung thư mục Ảnh chọn.'
        $BtnCopy.Content = ('Copy {0:N0} RAW' -f $p.ToCopy)
        $BtnCopy.IsEnabled = $true; $BtnQueue.IsEnabled = $true
    } elseif ($p.Pairs.Count -gt 0) {
        $TxtStatus.Text = 'Thư mục Ảnh chọn đã có đủ RAW.'
        $BtnCopy.Content = 'Đã đủ RAW'
    }
}

# ------------------------------------------------------------------
# HANG DOI
# ------------------------------------------------------------------
function Add-ToQueue {
    if (-not $script:Plan) { return $false }
    $chon = $script:LastChon
    foreach ($it in $Sync.Items.ToArray()) {
        if ($it.ChonDir -eq $chon -and @('cho','quet','copy','kiemtra') -contains $it.Status) {
            [System.Windows.MessageBox]::Show('Thư mục này đã có trong hàng đợi.', 'Copy RAW') | Out-Null
            return $false
        }
    }
    $script:NextId++
    $item = [hashtable]::Synchronized(@{
        Id = $script:NextId; ChonDir = $chon; GocDirs = [string[]]@($script:GocDirs); MinRating = (Get-MinRating)
        Plan = $script:Plan; Status = 'cho'; Total = $script:Plan.Pairs.Count; Done = 0; DoneAtStart = 0
        StartTime = $null; Missing = @($script:Plan.Missing); Failed = @(); Error = ''; Text = ''
    })
    [void]$Sync.Items.Add($item)
    $Settings.MinRating = (Get-MinRating); Save-Settings

    # Lam trong form de chon thu muc tiep theo
    $TxtChon.Text = ''; $script:GocDirs.Clear(); $script:GocAuto = $true; Render-Goc
    $script:LastChon = ''; $script:LastGoc = ''; $script:ScanId++
    Reset-Preview 'Đã thêm vào hàng đợi. Chọn thư mục tiếp theo.'
    $TxtStatus.Foreground = Brush '#5FD08A'
    Update-Queue
    return $true
}

function New-Row($item) {
    $b = New-Object System.Windows.Controls.Border
    $b.Background = Brush '#1C1D21'; $b.BorderBrush = Brush '#2B2D33'
    $b.BorderThickness = 1; $b.CornerRadius = 12; $b.Padding = 18; $b.Margin = '0,0,0,12'
    $sp = New-Object System.Windows.Controls.StackPanel
    $top = New-Object System.Windows.Controls.DockPanel

    $btn = New-Object System.Windows.Controls.Button
    $btn.Style = $Win.FindResource('Btn'); $btn.MinHeight = 36; $btn.Padding = '14,0'
    $btn.Margin = '12,0,0,0'; $btn.Visibility = 'Collapsed'; $btn.Tag = $item.Id
    [System.Windows.Controls.DockPanel]::SetDock($btn, 'Right')
    $btn.Add_Click({ param($s, $e) Invoke-RowButton $s.Tag })

    $status = New-Object System.Windows.Controls.TextBlock
    $status.FontSize = 14; $status.VerticalAlignment = 'Center'
    [System.Windows.Controls.DockPanel]::SetDock($status, 'Right')

    $name = New-Object System.Windows.Controls.TextBlock
    $name.Text = Short-Name $item.ChonDir; $name.ToolTip = $item.ChonDir
    $name.FontFamily = 'Consolas'; $name.FontWeight = [System.Windows.FontWeights]::SemiBold; $name.VerticalAlignment = 'Center'
    $name.TextTrimming = 'CharacterEllipsis'

    [void]$top.Children.Add($btn); [void]$top.Children.Add($status); [void]$top.Children.Add($name)
    $bar = New-Object System.Windows.Controls.ProgressBar
    $bar.Height = 8; $bar.Margin = '0,12,0,0'; $bar.BorderThickness = 0
    $bar.Background = Brush '#141518'; $bar.Foreground = Brush '#4A9EFF'; $bar.Visibility = 'Collapsed'
    [void]$sp.Children.Add($top); [void]$sp.Children.Add($bar)
    $b.Child = $sp
    [void]$QueueList.Children.Add($b)
    $script:Rows[$item.Id] = @{ Border = $b; Status = $status; Btn = $btn; Bar = $bar }
}

function Invoke-RowButton($Id) {
    $item = $null
    foreach ($it in $Sync.Items.ToArray()) { if ($it.Id -eq $Id) { $item = $it } }
    if (-not $item) { return }
    if ($item.Status -eq 'loi' -or ($item.Status -eq 'xong' -and $item.Failed.Count -gt 0)) {
        $item.Failed = @(); $item.Error = ''; $item.Plan = $null; $item.Status = 'cho'
        return
    }
    $list = @($item.Missing)
    if ($list.Count -gt 0) {
        try { [System.Windows.Clipboard]::SetText(($list -join "`r`n")) } catch { }
        $show = @($list | Select-Object -First 40) -join "`n"
        if ($list.Count -gt 40) { $show += "`n… và $($list.Count - 40) ảnh khác" }
        [System.Windows.MessageBox]::Show("Thiếu RAW ($($list.Count) ảnh):`n`n$show`n`n(Đã copy danh sách vào clipboard)", 'Ảnh thiếu RAW') | Out-Null
    }
}

function Format-Remain($item) {
    if (-not $item.StartTime) { return '' }
    $did = $item.Done - $item.DoneAtStart
    $sec = ((Get-Date) - $item.StartTime).TotalSeconds
    if ($did -le 0 -or $sec -lt 3) { return '' }
    $left = ($item.Total - $item.Done) / ($did / $sec)
    if ($left -lt 60) { return ' · còn < 1 phút' }
    return (' · còn ~{0} phút' -f [Math]::Ceiling($left / 60))
}

function Update-Queue {
    $items = $Sync.Items.ToArray()
    $active = 0
    foreach ($it in $items) {
        if (-not $script:Rows.ContainsKey($it.Id)) { New-Row $it }
        $r = $script:Rows[$it.Id]
        $r.Btn.Visibility = 'Collapsed'; $r.Bar.Visibility = 'Collapsed'
        $r.Status.Foreground = Brush '#B4B7BF'
        switch ($it.Status) {
            'cho'     { $active++; $r.Status.Text = 'Đang chờ'; $r.Status.Foreground = Brush '#9EA2AB' }
            'quet'    { $active++; $r.Status.Text = 'Đang quét…' }
            'kiemtra' { $active++; $r.Status.Text = 'Đang kiểm tra lại…' }
            'copy' {
                $active++
                $t = '{0:N0} / {1:N0}' -f $it.Done, $it.Total
                if ($Sync.Pause) { $r.Status.Text = "Tạm dừng · $t" } else { $r.Status.Text = $t + (Format-Remain $it) }
                $r.Bar.Visibility = 'Visible'
                $r.Bar.Maximum = [Math]::Max(1, $it.Total); $r.Bar.Value = $it.Done
            }
            'xong' {
                if ($it.Failed.Count -gt 0) {
                    $r.Status.Text = "Lỗi copy $($it.Failed.Count) file"; $r.Status.Foreground = Brush '#FF7B7E'
                    $r.Btn.Content = 'Thử lại'; $r.Btn.Visibility = 'Visible'
                } elseif ($it.Missing.Count -gt 0) {
                    $r.Status.Text = "Xong · thiếu $($it.Missing.Count) RAW"; $r.Status.Foreground = Brush '#FF7B7E'
                    $r.Btn.Content = 'Xem'; $r.Btn.Visibility = 'Visible'
                } else {
                    $r.Status.Text = ('✓ Xong · {0:N0} / {0:N0}' -f $it.Total); $r.Status.Foreground = Brush '#5FD08A'
                }
            }
            'loi' {
                $r.Status.Text = 'Lỗi: ' + $it.Error; $r.Status.Foreground = Brush '#FF7B7E'
                $r.Status.TextTrimming = 'CharacterEllipsis'; $r.Status.MaxWidth = 380; $r.Status.ToolTip = $it.Error
                $r.Btn.Content = 'Thử lại'; $r.Btn.Visibility = 'Visible'
            }
        }
    }
    if ($active -gt 0) { $TabQueue.Content = "Hàng đợi ($active)" } else { $TabQueue.Content = 'Hàng đợi' }
    if ($items.Count -gt 0) { $TxtQueueEmpty.Visibility = 'Collapsed' } else { $TxtQueueEmpty.Visibility = 'Visible' }

    # Tu chay luong copy khi co thu muc dang cho
    if (-not $Sync.WorkerRunning -and ($items | Where-Object { $_.Status -eq 'cho' })) { Start-Worker }
}

function Start-Worker {
    $Sync.Stop = $false
    $Sync.WorkerRunning = $true
    $rs = [runspacefactory]::CreateRunspace(); $rs.Open()
    $ps = [powershell]::Create(); $ps.Runspace = $rs
    [void]$ps.AddScript($WorkerScript).AddArgument($Sync)
    $script:WorkerPs = $ps
    $script:WorkerHandle = $ps.BeginInvoke()
}

# ------------------------------------------------------------------
# SU KIEN
# ------------------------------------------------------------------
$TabCopy.Add_Checked({ $PageCopy.Visibility = 'Visible'; $PageQueue.Visibility = 'Collapsed'; $PageKhach.Visibility = 'Collapsed' })
$TabQueue.Add_Checked({ $PageCopy.Visibility = 'Collapsed'; $PageQueue.Visibility = 'Visible'; $PageKhach.Visibility = 'Collapsed' })
$TabKhach.Add_Checked({ $PageCopy.Visibility = 'Collapsed'; $PageQueue.Visibility = 'Collapsed'; $PageKhach.Visibility = 'Visible' })

$BtnChon.Add_Click({
    $p = Pick-Folder 'Chọn Thư mục Ảnh chọn (chứa JPEG thợ đã gắn sao)' $TxtChon.Text.Trim()
    if ($p) { Set-ChonFolder $p }
})
$BtnGoc.Add_Click({
    $start = $TxtChon.Text.Trim()
    if ($script:GocDirs.Count -gt 0) { $start = $script:GocDirs[$script:GocDirs.Count - 1] }
    $p = Pick-Folder 'Thêm Thư mục ảnh gốc (thư mục chứa RAW của một thẻ)' $start
    if ($p) { Add-Goc @($p) }
})
$GocBox.Add_Drop({ param($s, $e)
    $paths = $e.Data.GetData([System.Windows.DataFormats]::FileDrop)
    if ($paths) {
        $dirs = foreach ($x in $paths) { if (Test-Path -LiteralPath $x -PathType Leaf) { Split-Path $x -Parent } else { [string]$x } }
        Add-Goc ([string[]]@($dirs))
    }
    $e.Handled = $true
})

$TxtChon.Add_KeyDown({ param($s, $e) if ($e.Key -eq 'Return') { $t = $TxtChon.Text.Trim(); if ($t) { Set-ChonFolder $t } else { Start-Scan } } })
$TxtChon.Add_LostFocus({ $t = $TxtChon.Text.Trim().TrimEnd('\'); if ($t -ne $script:LastChon) { if ($t) { Set-ChonFolder $t } else { Start-Scan } } })

foreach ($rb in @($R0, $R1, $R2, $R3)) { $rb.Add_Checked({ if ($TxtChon -and $TxtChon.Text.Trim()) { Start-Scan } }) }

$Win.Add_DragOver({ param($s, $e)
    if ($e.Data.GetDataPresent([System.Windows.DataFormats]::FileDrop)) { $e.Effects = 'Copy' } else { $e.Effects = 'None' }
    $e.Handled = $true
})
$Win.Add_Drop({ param($s, $e)
    $paths = $e.Data.GetData([System.Windows.DataFormats]::FileDrop)
    if ($paths -and $paths.Count -gt 0) {
        $p = [string]$paths[0]
        if (Test-Path -LiteralPath $p -PathType Leaf) { $p = Split-Path $p -Parent }
        $TabCopy.IsChecked = $true
        Set-ChonFolder $p
    }
})

$BtnQueue.Add_Click({ [void](Add-ToQueue) })
$BtnCopy.Add_Click({ if (Add-ToQueue) { $TabQueue.IsChecked = $true } })

$BtnPause.Add_Click({
    $Sync.Pause = -not $Sync.Pause
    if ($Sync.Pause) { $BtnPause.Content = 'Tiếp tục' } else { $BtnPause.Content = 'Tạm dừng' }
    Update-Queue
})
$BtnClear.Add_Click({
    foreach ($it in $Sync.Items.ToArray()) {
        if ($it.Status -eq 'xong' -and $it.Failed.Count -eq 0) {
            $Sync.Items.Remove($it)
            if ($script:Rows.ContainsKey($it.Id)) { $QueueList.Children.Remove($script:Rows[$it.Id].Border); $script:Rows.Remove($it.Id) }
        }
    }
    Update-Queue
})

$Win.Add_Closing({ param($s, $e)
    if ($script:KJob -and -not $Sync.WorkerRunning) {
        $a = [System.Windows.MessageBox]::Show("Đang chép RAW ảnh khách chọn. Thoát bây giờ sẽ dừng giữa chừng; lần mở sau app chép tiếp.`n`nVẫn thoát?", 'Copy RAW', 'YesNo', 'Warning')
        if ($a -ne 'Yes') { $e.Cancel = $true; return }
        $script:KState.Stop = $true
    }
    if ($Sync.WorkerRunning) {
        $a = [System.Windows.MessageBox]::Show("Đang copy. Thoát bây giờ sẽ dừng giữa chừng.`nLần sau chọn lại thư mục đó, app sẽ copy tiếp phần còn thiếu.`n`nVẫn thoát?", 'Copy RAW', 'YesNo', 'Warning')
        if ($a -ne 'Yes') { $e.Cancel = $true; return }
        $Sync.Stop = $true; $Sync.Pause = $false
    }
    $Settings.MinRating = (Get-MinRating); Save-Settings
})

# ------------------------------------------------------------------
# KHACH CHON: dang nhap web album, tu chep RAW anh khach chon
# ------------------------------------------------------------------
$WebUrl = 'https://zyttszqgiuighxhygcan.supabase.co'
$WebKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inp5dHRzenFnaXVpZ2h4aHlnY2FuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTcxODMwOTUsImV4cCI6MjExMjc1OTA5NX0.L5o3eqnhAnkn2JySiLoE6gpuFLrTPV7sJUIqCT1uFr8'
$script:KJob = $null
$script:KNext = Get-Date
$script:KState = [hashtable]::Synchronized(@{ Rows = [System.Collections.ArrayList]::Synchronized((New-Object System.Collections.ArrayList)); FailAt = [hashtable]::Synchronized(@{}) })
$script:KRowViews = @{}

# Ma dang nhap duoc ma hoa bang tai khoan Windows (DPAPI): chep sang may khac khong dung duoc
function Protect-Text([string]$t) { if (-not $t) { return '' }; return (ConvertTo-SecureString $t -AsPlainText -Force | ConvertFrom-SecureString) }
function Unprotect-Text([string]$t) {
    if (-not $t) { return '' }
    try {
        $s = ConvertTo-SecureString $t
        $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
        try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
    } catch { return '' }
}

function Render-KLogin {
    $in = [bool]$Settings.KToken
    if ($in) { $KLoginBox.Visibility = 'Collapsed'; $KUserBox.Visibility = 'Visible'; $KUser.Text = "Đã đăng nhập: $($Settings.KEmail)" }
    else { $KLoginBox.Visibility = 'Visible'; $KUserBox.Visibility = 'Collapsed'; $KEmail.Text = $Settings.KEmail }
}

function Set-KStatus([string]$Text, [string]$Hex) { $KStatus.Text = $Text; $KStatus.Foreground = Brush $Hex }

function Start-KCheck {
    if ($script:KJob) { return }
    if (-not $Settings.KToken) { Set-KStatus 'Đăng nhập để bắt đầu.' '#9EA2AB'; return }
    $hk = $TxtHauKy.Text.Trim().TrimEnd('\')
    if (-not $hk) { Set-KStatus 'Chọn Thư mục hậu kỳ để bắt đầu.' '#9EA2AB'; return }
    if (-not (Test-Path -LiteralPath $hk -PathType Container)) { Set-KStatus "Không mở được Thư mục hậu kỳ: $hk" '#FF7B7E'; return }
    $refresh = Unprotect-Text $Settings.KToken
    if (-not $refresh) { $Settings.KToken = ''; Save-Settings; Render-KLogin; Set-KStatus 'Cần đăng nhập lại.' '#FF7B7E'; return }
    $K = $script:KState
    $K.Url = $WebUrl; $K.Key = $WebKey; $K.Refresh = $refresh; $K.HauKy = $hk
    $K.NewRefresh = $null; $K.Error = $null; $K.Running = $true; $K.Stop = $false
    Set-KStatus 'Đang kiểm tra web album…' '#9EA2AB'
    $rs = [runspacefactory]::CreateRunspace(); $rs.Open()
    $ps = [powershell]::Create(); $ps.Runspace = $rs
    [void]$ps.AddScript($KhachScript).AddArgument($K)
    $script:KJob = @{ Ps = $ps; Handle = $ps.BeginInvoke() }
}

function Update-Khach {
    $K = $script:KState
    # Luu ngay ma dang nhap moi: ma cu khong dung lai duoc
    if ($K.NewRefresh) { $Settings.KToken = Protect-Text $K.NewRefresh; $K.NewRefresh = $null; Save-Settings }

    foreach ($r in $K.Rows.ToArray()) {
        if (-not $script:KRowViews.ContainsKey($r)) {
            $b = New-Object System.Windows.Controls.Border
            $b.BorderBrush = Brush '#2B2D33'; $b.BorderThickness = '0,1,0,0'; $b.Padding = '0,10'
            $sp = New-Object System.Windows.Controls.StackPanel
            $t1 = New-Object System.Windows.Controls.TextBlock; $t1.Text = $r.Title; $t1.FontWeight = [System.Windows.FontWeights]::SemiBold; $t1.TextWrapping = 'Wrap'
            $t2 = New-Object System.Windows.Controls.TextBlock; $t2.FontSize = 13; $t2.TextWrapping = 'Wrap'; $t2.Margin = '0,4,0,0'
            [void]$sp.Children.Add($t1); [void]$sp.Children.Add($t2); $b.Child = $sp
            $KList.Children.Insert(0, $b)
            $script:KRowViews[$r] = $t2
        }
        $v = $script:KRowViews[$r]
        $v.Text = $r.Text
        if ($r.Tone -eq 'ok') { $v.Foreground = Brush '#5FD08A' }
        elseif ($r.Tone -eq 'bad') { $v.Foreground = Brush '#FF7B7E' }
        else { $v.Foreground = Brush '#B4B7BF' }
    }

    if ($script:KJob -and $script:KJob.Handle.IsCompleted) {
        try { $script:KJob.Ps.EndInvoke($script:KJob.Handle) | Out-Null } catch { }
        $script:KJob.Ps.Runspace.Dispose(); $script:KJob.Ps.Dispose(); $script:KJob = $null
        $script:KNext = (Get-Date).AddSeconds(60)
        if ($K.Error) {
            $e = [string]$K.Error
            if ($e -match 'refresh_token|Invalid Refresh Token|invalid_grant|Refresh Token Not Found') {
                $Settings.KToken = ''; Save-Settings; Render-KLogin
                Set-KStatus 'Phiên đăng nhập đã hết. Đăng nhập lại.' '#FF7B7E'
            } else {
                Set-KStatus ('Chưa kết nối được web album (sẽ thử lại sau 1 phút): ' + $e) '#FF7B7E'
            }
        } else {
            $when = (Get-Date).ToString('HH:mm')
            if ($K.Found -gt 0) { Set-KStatus "Kiểm tra lúc $when · đã xử lý $($K.Found) album." '#9EA2AB' }
            else { Set-KStatus "Kiểm tra lúc $when · chưa có khách nào gửi lựa chọn mới." '#9EA2AB' }
        }
    } elseif ($script:KJob) {
        $busy = @($K.Rows.ToArray() | Where-Object { $_.Tone -eq 'run' })
        if ($busy.Count -gt 0) { $TabKhach.Content = 'Khách chọn (đang chép)' } else { $TabKhach.Content = 'Khách chọn' }
    } else {
        $TabKhach.Content = 'Khách chọn'
        if ($ChkAuto.IsChecked -and $Settings.KToken -and (Get-Date) -ge $script:KNext) { Start-KCheck; $script:KNext = (Get-Date).AddSeconds(60) }
    }
}

$BtnKLogin.Add_Click({
    $email = $KEmail.Text.Trim(); $pass = $KPass.Password
    if (-not $email -or -not $pass) { Set-KStatus 'Nhập email và mật khẩu.' '#FF7B7E'; return }
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        $ProgressPreference = 'SilentlyContinue'
        $body = [Text.Encoding]::UTF8.GetBytes((@{ email = $email; password = $pass } | ConvertTo-Json -Compress))
        $r = Invoke-WebRequest -Method POST -Uri ($WebUrl + '/auth/v1/token?grant_type=password') -UseBasicParsing -TimeoutSec 30 `
             -Headers @{ apikey = $WebKey } -ContentType 'application/json; charset=utf-8' -Body $body
        $tok = [Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray()) | ConvertFrom-Json
        $Settings.KEmail = $email; $Settings.KToken = Protect-Text $tok.refresh_token; Save-Settings
        $KPass.Password = ''
        Render-KLogin
        Set-KStatus 'Đã đăng nhập.' '#5FD08A'
        $script:KNext = Get-Date
    } catch {
        $msg = $_.Exception.Message
        if ($_.ErrorDetails -and $_.ErrorDetails.Message -match 'invalid_credentials|Invalid login') { $msg = 'Sai email hoặc mật khẩu.' }
        Set-KStatus ('Không đăng nhập được: ' + $msg) '#FF7B7E'
    }
})
$KPass.Add_KeyDown({ param($s, $e) if ($e.Key -eq 'Return') { $BtnKLogin.RaiseEvent((New-Object System.Windows.RoutedEventArgs([System.Windows.Controls.Primitives.ButtonBase]::ClickEvent))) } })
$BtnKLogout.Add_Click({ $Settings.KToken = ''; Save-Settings; Render-KLogin; Set-KStatus 'Đã đăng xuất.' '#9EA2AB' })
$BtnHauKy.Add_Click({
    $p = Pick-Folder 'Chọn Thư mục hậu kỳ (nơi nhận RAW ảnh khách chọn)' $TxtHauKy.Text.Trim()
    if ($p) { $TxtHauKy.Text = $p; $Settings.HauKy = $p; Save-Settings; $script:KNext = Get-Date }
})
$TxtHauKy.Add_LostFocus({ $t = $TxtHauKy.Text.Trim().TrimEnd('\'); if ($t -ne $Settings.HauKy) { $Settings.HauKy = $t; Save-Settings } })
$ChkAuto.Add_Click({ $Settings.KAuto = [bool]$ChkAuto.IsChecked; Save-Settings })
$BtnKNow.Add_Click({ Start-KCheck })

$TxtHauKy.Text = $Settings.HauKy
$ChkAuto.IsChecked = $Settings.KAuto
Render-KLogin
if ($Settings.KToken) { $TabKhach.IsChecked = $true }

# Dong ho cap nhat giao dien moi 0,4 giay
$Timer = New-Object System.Windows.Threading.DispatcherTimer
$Timer.Interval = [TimeSpan]::FromMilliseconds(400)
$Timer.Add_Tick({
  try {
    $key = "Scan$($script:ScanId)"
    foreach ($k in @($Sync.Keys | Where-Object { $_ -like 'Scan*' -and $_ -ne $key })) { $Sync.Remove($k) }
    if ($Sync.ContainsKey($key)) {
        $r = $Sync[$key]; $Sync.Remove($key)
        Apply-ScanResult $r
    } elseif ($script:ScanProg -and $script:ScanProg.Id -eq $script:ScanId -and $NumSel.Text -eq '…') {
        $TxtStatus.Text = $script:ScanProg.Text
    }
    foreach ($j in $script:ScanJobs.ToArray()) {
        if ($j.Handle.IsCompleted) {
            try { $j.Ps.EndInvoke($j.Handle) | Out-Null } catch { }
            $j.Ps.Runspace.Dispose(); $j.Ps.Dispose()
            $script:ScanJobs.Remove($j)
        }
    }
    Update-Queue
    Update-Khach
  } catch { }
})
$Timer.Start()

try {
    [void]$Win.ShowDialog()
} catch {
    [System.Windows.MessageBox]::Show("Có lỗi: $($_.Exception.Message)", 'Copy RAW') | Out-Null
}
