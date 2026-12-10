<#
  format-docx.ps1
  ------------------------------------------------------------------
  Word 文档统一排版工具（PowerShell + Word COM 自动化）。

  用法：
      powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass `
                 -File format-docx.ps1 -Spec spec.json -Result result.json

  Spec 由 Yolk 前端「文档排版」生成，Result 是本脚本写回的结构化结果。
  脚本内部只使用 ASCII 字符，中文一律来自 Spec，避免 Windows PowerShell
  5.1 按 ANSI 读取脚本导致乱码。
#>
param(
    [Parameter(Mandatory = $true)][string]$Spec,
    [Parameter(Mandatory = $true)][string]$Result
)

$ErrorActionPreference = 'Stop'
$startedAt = Get-Date

# ---------------------------------------------------------------- 常量表
$script:WdAlign = @{
    left       = 0
    center     = 1
    right      = 2
    justify    = 3
    distribute = 4
}

$script:WdLineSpacingRule = @{
    single   = 0
    oneHalf  = 1
    double   = 2
    atLeast  = 3
    exact    = 4
    multiple = 5
}

$script:WdOutlineLevel = @{
    level1   = 1
    level2   = 2
    level3   = 3
    level4   = 4
    level5   = 5
    level6   = 6
    level7   = 7
    level8   = 8
    level9   = 9
    bodyText = 10
}

$script:WdUnderline = @{
    none      = 0
    single    = 1
    words     = 2
    double    = 3
    dotted    = 4
    thick     = 6
    dash      = 8
    dotDash   = 9
    dotDotDash = 10
    wave      = 11
}

$script:WdEmphasisMark = @{
    none     = 0
    dot      = 1
    comma    = 2
    circle   = 3
    underDot = 4
}

$script:WdBorderStyle = @{
    none    = 0
    single  = 1
    double  = 7
    dotted  = 3
    dashed  = 4
    thick   = 8
}

$script:WdPageOrientation = @{
    portrait  = 0
    landscape = 1
}

# A4 / A3 / A5 / B5 / Letter / Legal / Tabloid 的纸张尺寸（磅）
$script:PaperSizes = @{
    A3      = @(841.89, 1190.55)
    A4      = @(595.28, 841.89)
    A5      = @(419.53, 595.28)
    B5      = @(498.90, 708.66)
    Letter  = @(612.00, 792.00)
    Legal   = @(612.00, 1008.00)
    Tabloid = @(792.00, 1224.00)
    B4      = @(708.66, 1002.52)
}

$script:CmToPt = 28.3464567
$script:Warnings = New-Object System.Collections.ArrayList
$script:Applied = @{}

function Add-Warning([string]$text) {
    if ([string]::IsNullOrWhiteSpace($text)) { return }
    [void]$script:Warnings.Add($text)
}

# 安全读取 JSON 属性（缺字段时返回默认值，避免 StrictMode 之外的 null 报错）
function Get-Prop($obj, [string]$name, $default = $null) {
    if ($null -eq $obj) { return $default }
    $prop = $obj.PSObject.Properties[$name]
    if ($null -eq $prop) { return $default }
    if ($null -eq $prop.Value) { return $default }
    return $prop.Value
}

function Test-Blank([object]$value) {
    if ($null -eq $value) { return $true }
    if ($value -is [string]) { return [string]::IsNullOrWhiteSpace($value) }
    return $false
}

function To-BoolInt([object]$value, [bool]$default = $false) {
    if ($null -eq $value) { if ($default) { return -1 } else { return 0 } }
    if ($value -is [bool]) { if ($value) { return -1 } else { return 0 } }
    $text = [string]$value
    if ($text -eq 'true' -or $text -eq '1') { return -1 }
    return 0
}

function To-Double([object]$value, [double]$default = 0) {
    if ($null -eq $value) { return $default }
    try { return [double]$value } catch { return $default }
}

function HexTo-WdColor([object]$value) {
    if (Test-Blank $value) { return $null }
    $hex = ([string]$value).Trim().TrimStart('#')
    if ($hex -ieq 'auto' -or $hex -ieq 'none') { return $null }
    if ($hex.Length -eq 3) {
        $hex = '' + $hex[0] + $hex[0] + $hex[1] + $hex[1] + $hex[2] + $hex[2]
    }
    if ($hex.Length -ne 6) { return $null }
    try {
        $r = [Convert]::ToInt32($hex.Substring(0, 2), 16)
        $g = [Convert]::ToInt32($hex.Substring(2, 2), 16)
        $b = [Convert]::ToInt32($hex.Substring(4, 2), 16)
    } catch { return $null }
    # Word 的 Color 属性是 BGR 顺序
    return ($b -shl 16) -bor ($g -shl 8) -bor $r
}

function Write-Result($payload) {
    $json = $payload | ConvertTo-Json -Depth 6
    $dir = Split-Path -Parent $Result
    if ($dir -and -not (Test-Path -LiteralPath $dir)) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    [System.IO.File]::WriteAllText($Result, $json, (New-Object System.Text.UTF8Encoding($false)))
}

# 段落是否带项目符号/编号（w:numPr）：这类段落的缩进由列表定义控制，
# 排版时只改字体、字号、行距、对齐，不能再用模板的缩进覆盖它，
# 否则项目符号会被推到页边、和正文脱开，看起来像一行一个黑点。
function Test-ListRange($range) {
    if ($null -eq $range) { return $false }
    try {
        return ([int]$range.ListFormat.ListType -ne 0)
    } catch {
        return $false
    }
}

# ---------------------------------------------------------------- 应用字体
function Apply-Font($font, $spec, [double]$fallbackSize) {
    if ($null -eq $font -or $null -eq $spec) { return }

    $ascii = Get-Prop $spec 'asciiFont'
    $eastAsia = Get-Prop $spec 'eastAsiaFont'
    # NameAscii 控制西文（英文/数字），NameFarEast 控制中文。
    # 不再设置 $font.Name：Name 会同时覆盖中西文，导致英文字母也被强制成中文字体。
    if (-not (Test-Blank $ascii)) {
        $font.NameAscii = [string]$ascii
        $font.NameOther = [string]$ascii
    }
    if (-not (Test-Blank $eastAsia)) {
        try { $font.NameFarEast = [string]$eastAsia } catch { Add-Warning 'east-asian-font' }
    }

    $size = To-Double (Get-Prop $spec 'sizePt') 0
    if ($size -le 0) { $size = $fallbackSize }
    if ($size -gt 0) { $font.Size = $size }

    $color = HexTo-WdColor (Get-Prop $spec 'color')
    if ($null -ne $color) { $font.Color = $color }

    $font.Bold = To-BoolInt (Get-Prop $spec 'bold')
    $font.Italic = To-BoolInt (Get-Prop $spec 'italic')
    $font.StrikeThrough = To-BoolInt (Get-Prop $spec 'strikethrough')
    $font.DoubleStrikeThrough = To-BoolInt (Get-Prop $spec 'doubleStrikethrough')
    $font.AllCaps = To-BoolInt (Get-Prop $spec 'allCaps')
    $font.SmallCaps = To-BoolInt (Get-Prop $spec 'smallCaps')
    $font.Hidden = To-BoolInt (Get-Prop $spec 'hidden')

    $underline = Get-Prop $spec 'underline'
    if ($underline -is [bool]) {
        $font.Underline = if ($underline) { 1 } else { 0 }
    } else {
        $underlineKey = [string]$underline
        if (-not (Test-Blank $underlineKey) -and $script:WdUnderline.ContainsKey($underlineKey)) {
            $font.Underline = $script:WdUnderline[$underlineKey]
        }
    }

    $emphasis = [string](Get-Prop $spec 'emphasisMark' '')
    if (-not (Test-Blank $emphasis) -and $script:WdEmphasisMark.ContainsKey($emphasis)) {
        $font.EmphasisMark = $script:WdEmphasisMark[$emphasis]
    } else {
        try { $font.EmphasisMark = 0 } catch { }
    }

    $scaling = To-Double (Get-Prop $spec 'characterScale') 100
    if ($scaling -gt 0 -and [math]::Abs($scaling - 100) -le 200) { $font.Scaling = $scaling }

    $spacing = To-Double (Get-Prop $spec 'characterSpacingPt') 0
    $font.Spacing = $spacing

    $raise = To-Double (Get-Prop $spec 'positionPt') 0
    $font.Position = $raise

    $superscript = Get-Prop $spec 'superscript'
    $subscript = Get-Prop $spec 'subscript'
    if ($superscript -eq $true) { $font.Superscript = -1 }
    if ($subscript -eq $true) { $font.Subscript = -1 }

    $highlight = HexTo-WdColor (Get-Prop $spec 'highlightColor')
    if ($null -ne $highlight) {
        try { $font.Shading.BackgroundPatternColor = $highlight } catch { Add-Warning 'font-shading' }
    }
}

# ---------------------------------------------------------------- 应用段落
function Apply-Paragraph($format, $spec, [double]$fontSize, [bool]$keepListIndent = $false) {
    if ($null -eq $format -or $null -eq $spec) { return }

    $alignment = [string](Get-Prop $spec 'alignment' '')
    if (-not (Test-Blank $alignment) -and $script:WdAlign.ContainsKey($alignment)) {
        $format.Alignment = $script:WdAlign[$alignment]
    }

    $format.SpaceBefore = To-Double (Get-Prop $spec 'spaceBeforePt') 0
    $format.SpaceAfter = To-Double (Get-Prop $spec 'spaceAfterPt') 0

    $rule = [string](Get-Prop $spec 'lineSpacingRule' 'single')
    $value = To-Double (Get-Prop $spec 'lineSpacingPt') 0
    switch ($rule) {
        'single' { $format.LineSpacingRule = 0 }
        'oneHalf' { $format.LineSpacingRule = 1 }
        'double' { $format.LineSpacingRule = 2 }
        'atLeast' { if ($value -gt 0) { $format.LineSpacingRule = 3; $format.LineSpacing = $value } }
        'exact' { if ($value -gt 0) { $format.LineSpacingRule = 4; $format.LineSpacing = $value } }
        'multiple' {
            if ($value -gt 0) { $format.LineSpacingRule = 5; $format.LineSpacing = $value * 12 }
        }
        default { $format.LineSpacingRule = 0 }
    }

    # 缩进统一用磅值计算，字符数 * 字号即可得到与「首行缩进 2 字符」一致的效果
    # 列表段落（项目符号/编号）跳过整段缩进：它的悬挂缩进属于列表定义，
    # 强行清零会让项目符号掉到页边、正文跳到制表位，视觉上就是左侧一堆黑点。
    if (-not $keepListIndent) {
        $unit = if ($fontSize -gt 0) { $fontSize } else { 12 }
        $firstLineChars = To-Double (Get-Prop $spec 'firstLineIndentChars') 0
        $hangingChars = To-Double (Get-Prop $spec 'hangingIndentChars') 0
        $firstLinePt = Get-Prop $spec 'firstLineIndentPt'
        $leftChars = To-Double (Get-Prop $spec 'leftIndentChars') 0
        $rightChars = To-Double (Get-Prop $spec 'rightIndentChars') 0

        if ($null -ne $firstLinePt) {
            $format.CharacterUnitFirstLineIndent = 0
            $format.FirstLineIndent = To-Double $firstLinePt 0
        } elseif ($hangingChars -gt 0) {
            $format.CharacterUnitFirstLineIndent = 0
            $format.FirstLineIndent = -1 * $hangingChars * $unit
        } else {
            $format.CharacterUnitFirstLineIndent = 0
            $format.FirstLineIndent = $firstLineChars * $unit
        }

        $format.CharacterUnitLeftIndent = 0
        $format.LeftIndent = $leftChars * $unit
        $format.CharacterUnitRightIndent = 0
        $format.RightIndent = $rightChars * $unit
    }

    $format.KeepWithNext = To-BoolInt (Get-Prop $spec 'keepWithNext')
    $format.KeepTogether = To-BoolInt (Get-Prop $spec 'keepTogether')
    $format.PageBreakBefore = To-BoolInt (Get-Prop $spec 'pageBreakBefore')
    $format.WidowControl = To-BoolInt (Get-Prop $spec 'widowControl')

    $outline = [string](Get-Prop $spec 'outlineLevel' 'bodyText')
    if (-not (Test-Blank $outline) -and $script:WdOutlineLevel.ContainsKey($outline)) {
        try { $format.OutlineLevel = $script:WdOutlineLevel[$outline] } catch { }
    }
}

# ---------------------------------------------------------------- 样式名称表
function Get-StyleNameCandidates([string]$role) {
    switch ($role) {
        'title' { return @('Title', '标题') }
        'heading1' { return @('Heading 1', 'Heading1', '标题 1', '标题1') }
        'heading2' { return @('Heading 2', 'Heading2', '标题 2', '标题2') }
        'heading3' { return @('Heading 3', 'Heading3', '标题 3', '标题3') }
        'heading4' { return @('Heading 4', 'Heading4', '标题 4', '标题4') }
        'heading5' { return @('Heading 5', 'Heading5', '标题 5', '标题5') }
        'heading6' { return @('Heading 6', 'Heading6', '标题 6', '标题6') }
        'body' { return @('Normal', '正文', 'Body Text', '正文文本') }
        'quote' { return @('Quote', 'Intense Quote', '引用', '明显引用') }
        'listParagraph' { return @('List Paragraph', '列表段落') }
        'caption' { return @('Caption', '题注') }
        'tableText' { return @('Table Text', '表格文本') }
        'header' { return @('Header', '页眉') }
        'footer' { return @('Footer', '页脚') }
        default { return @() }
    }
}

function Find-Style($doc, [string]$role) {
    $candidates = Get-StyleNameCandidates $role
    if ($candidates.Count -eq 0) { return $null }
    foreach ($name in $candidates) {
        try {
            $style = $doc.Styles.Item($name)
            if ($null -ne $style) { return $style }
        } catch { }
    }
    return $null
}

# 段落 -> 角色
function Test-StructureParagraph([int]$paragraphIndex, $structures) {    if ($null -eq $structures) { return $false }
    $structures = @($structures)
    foreach ($structure in $structures) {
        $start = [int](To-Double (Get-Prop $structure 'startParaIndex') 0)
        $end = [int](To-Double (Get-Prop $structure 'endParaIndex') 0)
        if ($start -ge 1 -and $end -ge $start -and $paragraphIndex -ge $start -and $paragraphIndex -le $end) {
            return $true
        }
    }
    return $false
}

# Paper mode: when no structure scan result exists, use the TOC heading as the
# most reliable signal to protect the cover page and the table of contents.
# NOTE: regex literals stay ASCII (\uXXXX) because Windows PowerShell 5.1 may
# read this script as ANSI; Chinese literals in code would break matching.
function Find-AutoFrontMatter($doc) {
    $found = @()
    $index = 0
    $tocStart = 0
    $tocEnd = 0
    # 目录 / 目錄 / contents
    $tocHeadPattern = '^(\u76ee\s*\u5f55|\u76ee\s*\u9304|contents)$'
    # 目录样式的段落（TOC 1 / 目录 / 目錄 / Contents）
    $tocStylePattern = '^(TOC|\u76ee\u5f55|\u76ee\u9304|Contents)'
    # 点线引导符：... / … / ···
    $tocEntryPattern = '(\.{3,}|\u2026|\u00b7{3,})'

    foreach ($p in $doc.Paragraphs) {
        $index++
        if ($index -gt 80) { break }
        $text = ''
        try { $text = ([string]$p.Range.Text).Trim() } catch { $text = '' }
        $styleName = ''
        try { $styleName = [string]$p.Style.NameLocal } catch { $styleName = '' }
        $looksToc = ($styleName -match $tocStylePattern)

        if ($tocStart -eq 0) {
            if ($text.Length -le 16 -and ($text -match $tocHeadPattern -or ($looksToc -and $text.Length -gt 0))) {
                $tocStart = $index
                $tocEnd = $index
            }
            continue
        }

        # Inside the TOC: keep absorbing entries (TOC style, dot leaders, blank lines)
        if ($text.Length -eq 0 -or $looksToc -or $text -match $tocEntryPattern) {
            $tocEnd = $index
            continue
        }
        break
    }

    if ($tocStart -eq 0) { return $found }
    # Need at least two paragraphs before the TOC to call them a cover page;
    # otherwise it is probably just a heading inside the body text.
    if ($tocStart -ge 3) {
        $found += [pscustomobject]@{ role = 'cover'; startParaIndex = 1; endParaIndex = ($tocStart - 1) }
    }
    $found += [pscustomobject]@{ role = 'toc'; startParaIndex = $tocStart; endParaIndex = $tocEnd }
    return $found
}

function Get-ParagraphRole($paragraph, $styleRoleMap, [bool]$inferHeadings) {
    $name = ''
    try { $name = [string]$paragraph.Style.NameLocal } catch { }
    if (-not (Test-Blank $name) -and $styleRoleMap.ContainsKey($name)) {
        return $styleRoleMap[$name]
    }

    $level = 10
    try { $level = [int]$paragraph.Range.ParagraphFormat.OutlineLevel } catch { }
    if ($level -ge 1 -and $level -le 6) { return "heading$level" }

    if ($inferHeadings) {
        $text = ''
        try { $text = [string]$paragraph.Range.Text } catch { }
        $text = $text.Trim()
        if ($text.Length -gt 0 -and $text.Length -le 40 -and $text -notmatch '[\u3002\uff0c,.\uff1b;]$') {
            $isBold = $false
            try {
                $boldValue = $paragraph.Range.Font.Bold
                $isBold = ($boldValue -eq -1 -or $boldValue -eq $true -or $boldValue -eq 1)
            } catch { }
            $align = 0
            try { $align = [int]$paragraph.Format.Alignment } catch { }
            if ($isBold -and $align -eq 1) { return 'heading1' }
            if ($isBold -and $text.Length -le 24) { return 'heading2' }
        }
    }

    return 'body'
}

# ---------------------------------------------------------------- 页面设置
function Apply-PageSetup($doc, $page) {
    if ($null -eq $page) { return }
    foreach ($section in $doc.Sections) {
        $setup = $section.PageSetup

        $paper = [string](Get-Prop $page 'paperSize' '')
        if (-not (Test-Blank $paper) -and $script:PaperSizes.ContainsKey($paper)) {
            $dims = $script:PaperSizes[$paper]
            $setup.PageWidth = $dims[0]
            $setup.PageHeight = $dims[1]
        }

        $customW = Get-Prop $page 'pageWidthCm'
        $customH = Get-Prop $page 'pageHeightCm'
        if ($null -ne $customW -and (To-Double $customW 0) -gt 0) {
            $setup.PageWidth = (To-Double $customW 0) * $script:CmToPt
        }
        if ($null -ne $customH -and (To-Double $customH 0) -gt 0) {
            $setup.PageHeight = (To-Double $customH 0) * $script:CmToPt
        }

        $orientation = [string](Get-Prop $page 'orientation' 'portrait')
        if ($script:WdPageOrientation.ContainsKey($orientation)) {
            $setup.Orientation = $script:WdPageOrientation[$orientation]
        }

        $setup.TopMargin = (To-Double (Get-Prop $page 'marginTopCm') 2.54) * $script:CmToPt
        $setup.BottomMargin = (To-Double (Get-Prop $page 'marginBottomCm') 2.54) * $script:CmToPt
        $setup.LeftMargin = (To-Double (Get-Prop $page 'marginLeftCm') 3.17) * $script:CmToPt
        $setup.RightMargin = (To-Double (Get-Prop $page 'marginRightCm') 3.17) * $script:CmToPt
        $setup.Gutter = (To-Double (Get-Prop $page 'gutterCm') 0) * $script:CmToPt
        $setup.HeaderDistance = (To-Double (Get-Prop $page 'headerDistanceCm') 1.5) * $script:CmToPt
        $setup.FooterDistance = (To-Double (Get-Prop $page 'footerDistanceCm') 1.75) * $script:CmToPt

        $columns = Get-Prop $page 'columns'
        if ($null -ne $columns) {
            $count = [int](To-Double $columns 1)
            if ($count -ge 1 -and $count -le 4) {
                $setup.TextColumns.SetCount($count)
            }
        }

        $lineNumbers = Get-Prop $page 'lineNumbers'
        if ($lineNumbers -eq $true) {
            $setup.LineNumbering.Active = -1
        }
    }
    $script:Applied['page'] = $true
}

# ---------------------------------------------------------------- 表格
function Apply-Tables($doc, $table, $protectedRanges) {
    if ($null -eq $table) { return }
    $count = 0
    foreach ($tbl in $doc.Tables) {
        $overlapsStructure = $false
        if ($null -ne $protectedRanges) {
            foreach ($range in $protectedRanges) {
                # 表格整个落在结构章节里就跳过：封面、目录里的版式不动
                if ($range[0] -lt [int]$tbl.Range.End -and $range[1] -gt [int]$tbl.Range.Start) {
                    $overlapsStructure = $true
                    break
                }
            }
        }
        if ($overlapsStructure) { continue }
        $count++
        try {
            Apply-Font $tbl.Range.Font (Get-Prop $table 'font') 12
            Apply-Paragraph $tbl.Range.ParagraphFormat (Get-Prop $table 'paragraph') 12 $false
        } catch { Add-Warning 'table-text' }

        $borderStyleName = [string](Get-Prop $table 'borderStyle' 'single')
        if ($borderStyleName -eq 'none') {
            try { $tbl.Borders.Enable = 0 } catch { Add-Warning 'table-borders' }
        } elseif ($script:WdBorderStyle.ContainsKey($borderStyleName)) {
            $styleCode = $script:WdBorderStyle[$borderStyleName]
            $color = HexTo-WdColor (Get-Prop $table 'borderColor' '#000000')
            if ($null -eq $color) { $color = 0 }
            # Borders 集合的 InsideLineWidth 在多单元格表格里会抛「参数超出范围」，
            # 逐条设置边框对象最稳定。wdLineWidth: 2=.25pt 4=.5pt 6=.75pt 8=1pt 12=1.5pt 18=2.25pt 24=3pt
            $weight = To-Double (Get-Prop $table 'borderSizePt') 0.5
            $widthCode = 4
            if ($weight -ge 3) { $widthCode = 24 }
            elseif ($weight -ge 2.25) { $widthCode = 18 }
            elseif ($weight -ge 1.5) { $widthCode = 12 }
            elseif ($weight -ge 1) { $widthCode = 8 }
            elseif ($weight -ge 0.75) { $widthCode = 6 }
            elseif ($weight -le 0.25) { $widthCode = 2 }

            $borderTargets = @(-1, -2, -3, -4)
            $insideTargets = @()
            if ((Get-Prop $table 'insideBorders' $true) -ne $false) {
                # 1x1 表格没有内部框线，Word 会抛「参数超出范围」，按行列数判断后再设置。
                if (([int]$tbl.Rows.Count -gt 1) -or ([int]$tbl.Columns.Count -gt 1)) {
                    $insideTargets = @(-5, -6)
                }
            }
            foreach ($borderIndex in $borderTargets) {
                try {
                    $border = $tbl.Borders.Item($borderIndex)
                    $border.LineStyle = $styleCode
                    $border.LineWidth = $widthCode
                    $border.Color = $color
                } catch { Add-Warning ("table-borders: " + $_.Exception.Message) }
            }
            foreach ($borderIndex in $insideTargets) {
                try {
                    $border = $tbl.Borders.Item($borderIndex)
                    $border.LineStyle = $styleCode
                    $border.LineWidth = $widthCode
                    $border.Color = $color
                } catch { }
            }
        }

        $cellShading = HexTo-WdColor (Get-Prop $table 'cellShading')
        if ($null -ne $cellShading) {
            try { $tbl.Range.Shading.BackgroundPatternColor = $cellShading } catch { Add-Warning 'table-shading' }
        }

        $headerShading = HexTo-WdColor (Get-Prop $table 'headerRowShading')
        if ($null -ne $headerShading) {
            try {
                $tbl.Rows.Item(1).Range.Shading.BackgroundPatternColor = $headerShading
                $tbl.Rows.Item(1).HeadingFormat = -1
            } catch { Add-Warning 'table-header' }
        }

        if ((Get-Prop $table 'headerBold') -eq $true) {
            try { $tbl.Rows.Item(1).Range.Font.Bold = -1 } catch { Add-Warning 'table-header' }
        }

        if ((Get-Prop $table 'autofit') -eq $true) {
            try { $tbl.AutoFitBehavior(2) } catch { }
        }
    }
    $script:Applied['tables'] = $count
}

# ---------------------------------------------------------------- 页眉页脚
function Apply-HeadersFooters($doc, $sections) {
    $headerSpec = Get-Prop $sections 'header'
    $footerSpec = Get-Prop $sections 'footer'
    $pageNumberSpec = Get-Prop $sections 'pageNumber'
    if ($null -eq $headerSpec -and $null -eq $footerSpec -and $null -eq $pageNumberSpec) { return }

    $applied = 0
    foreach ($section in $doc.Sections) {
        for ($i = 1; $i -le 3; $i++) {
            try {
                $header = $section.Headers.Item($i)
                if ($header.Exists) {
                    if ($null -ne $headerSpec) {
                        Apply-Font $header.Range.Font (Get-Prop $headerSpec 'font') 9
                        Apply-Paragraph $header.Range.ParagraphFormat (Get-Prop $headerSpec 'paragraph') 9 $false
                        $applied++
                    }
                }
            } catch { }
            try {
                $footer = $section.Footers.Item($i)
                if ($footer.Exists) {
                    if ($null -ne $footerSpec) {
                        Apply-Font $footer.Range.Font (Get-Prop $footerSpec 'font') 9
                        Apply-Paragraph $footer.Range.ParagraphFormat (Get-Prop $footerSpec 'paragraph') 9 $false
                        $applied++
                    }
                    if ($null -ne $pageNumberSpec) {
                        foreach ($field in $footer.Range.Fields) {
                            if ([int]$field.Type -eq 33) {
                                Apply-Font $field.Result.Font (Get-Prop $pageNumberSpec 'font') 9
                            }
                        }
                    }
                }
            } catch { }
        }
    }
    $script:Applied['headerFooter'] = $applied
}

# ---------------------------------------------------------------- 主流程
$word = $null
$doc = $null
try {
    if (-not (Test-Path -LiteralPath $Spec)) {
        throw "SPEC_NOT_FOUND"
    }
    $raw = [System.IO.File]::ReadAllText($Spec, [System.Text.Encoding]::UTF8)
    $raw = $raw.TrimStart([char]0xFEFF)
    $config = $raw | ConvertFrom-Json

    $sourcePath = [string](Get-Prop $config 'sourcePath' '')
    $outputPath = [string](Get-Prop $config 'outputPath' '')
    if (Test-Blank $sourcePath) { throw "SOURCE_REQUIRED" }
    if (-not (Test-Path -LiteralPath $sourcePath)) { throw "SOURCE_NOT_FOUND" }
    if (Test-Blank $outputPath) { throw "OUTPUT_REQUIRED" }

    $options = Get-Prop $config 'options'
    $clearDirect = (Get-Prop $options 'clearDirectFormatting' $true) -ne $false
    $inferHeadings = (Get-Prop $options 'inferHeadings' $false) -eq $true
    $applyTables = (Get-Prop $options 'applyToTables' $true) -ne $false
    $applyHeaderFooter = (Get-Prop $options 'applyToHeaderFooter' $true) -ne $false
    $applyStyles = (Get-Prop $options 'applyToStyles' $true) -ne $false

    try {
        $word = New-Object -ComObject Word.Application
    } catch {
        throw "WORD_NOT_AVAILABLE"
    }
    $word.Visible = $false
    $word.DisplayAlerts = 0
    try { $word.ScreenUpdating = $false } catch { }
    try { $word.Options.CheckSpellingAsYouType = $false } catch { }
    try { $word.Options.CheckGrammarAsYouType = $false } catch { }

    $doc = $word.Documents.Open($sourcePath, $false, $false)

    $page = Get-Prop $config 'page'
    $sections = Get-Prop $config 'sections'
    $table = Get-Prop $config 'table'
    $rawStructures = Get-Prop $config 'structures'
    $structures = if ($null -eq $rawStructures) { @() } else { @($rawStructures) }
    $hasProtectedStructures = $structures.Count -gt 0
    $structureSpecs = Get-Prop $config 'structureSpecs'

    # 论文模式兜底：没有扫描结果时，靠「目录」标题识别封面与目录，避免正文格式覆盖它们
    if (-not $hasProtectedStructures -and ((Get-Prop $options 'autoDetectFrontMatter' $true) -ne $false)) {
        $auto = @(Find-AutoFrontMatter $doc)
        if ($auto.Count -gt 0) {
            $structures = $auto
            $hasProtectedStructures = $true
            $autoText = ($auto | ForEach-Object { "$($_.role):$($_.startParaIndex)-$($_.endParaIndex)" }) -join ','
            Add-Warning ("auto-structure: " + $autoText)
        }
    }

    # 1) 样式级格式：让新建段落默认就符合模板。
    # 识别到论文前置章节时不改全局 Word 样式：Normal/标题样式可能同时被封面、目录和正文使用，
    # 改样式会绕过段落级保护，把封面和目录一起改掉。正文仍会在下面按段落直接套用格式。
    if ($applyStyles -and $null -ne $sections -and -not $hasProtectedStructures) {
        foreach ($role in @('title', 'heading1', 'heading2', 'heading3', 'heading4', 'heading5', 'heading6', 'body', 'quote', 'listParagraph', 'caption')) {
            $roleSpec = Get-Prop $sections $role
            if ($null -eq $roleSpec) { continue }
            $style = Find-Style $doc $role
            if ($null -eq $style) { continue }
            try {
                $fontSize = To-Double (Get-Prop (Get-Prop $roleSpec 'font') 'sizePt') 12
                Apply-Font $style.Font (Get-Prop $roleSpec 'font') $fontSize
                # 列表段落的缩进属于项目符号/编号，样式层也不保留
                Apply-Paragraph $style.ParagraphFormat (Get-Prop $roleSpec 'paragraph') $fontSize $false
            } catch { Add-Warning "style-$role" }
        }
    }

    # 2) 逐段落分类，合并连续同角色段落以减少 COM 调用
    $styleRoleMap = @{}
    if ($null -ne $sections) {
        foreach ($role in @('title', 'heading1', 'heading2', 'heading3', 'heading4', 'heading5', 'heading6', 'body', 'quote', 'listParagraph', 'caption')) {
            $roleSpec = Get-Prop $sections $role
            if ($null -eq $roleSpec) { continue }
            $extraNames = Get-Prop $roleSpec 'styleNames'
            foreach ($name in (Get-StyleNameCandidates $role)) { $styleRoleMap[$name] = $role }
            if ($null -ne $extraNames) {
                foreach ($name in $extraNames) {
                    if (-not (Test-Blank $name)) { $styleRoleMap[[string]$name] = $role }
                }
            }
        }
    }

    $segments = New-Object System.Collections.ArrayList
    $currentRole = $null
    $currentStart = 0
    $currentEnd = 0
    $currentList = $false
    $paragraphCount = 0
    $listParagraphs = 0
    $protectedRanges = New-Object System.Collections.ArrayList
    foreach ($paragraph in $doc.Paragraphs) {
        $paragraphCount++
        $inTable = $false
        try { $inTable = ($paragraph.Range.Information(12) -eq $true) } catch { }
        if ($inTable) { continue }

        $start = 0; $end = 0
        try { $start = [int]$paragraph.Range.Start; $end = [int]$paragraph.Range.End } catch { continue }

        # 封面、目录等结构段落完全退出正文格式化分段，避免一个跨段 Range 把它们带进去。
        if (Test-StructureParagraph $paragraphCount $structures) {
            [void]$protectedRanges.Add(@($start, $end))
            if ($null -ne $currentRole) {
                [void]$segments.Add(@{ role = $currentRole; start = $currentStart; end = $currentEnd; list = $currentList })
                $currentRole = $null
                $currentStart = 0
                $currentEnd = 0
                $currentList = $false
            }
            continue
        }

        $role = Get-ParagraphRole $paragraph $styleRoleMap $inferHeadings
        $isList = Test-ListRange $paragraph.Range
        if ($isList) { $listParagraphs++ }

        if ($role -eq $currentRole -and $isList -eq $currentList) {
            $currentEnd = $end
        } else {
            if ($null -ne $currentRole) {
                [void]$segments.Add(@{ role = $currentRole; start = $currentStart; end = $currentEnd; list = $currentList })
            }
            $currentRole = $role
            $currentStart = $start
            $currentEnd = $end
            $currentList = $isList
        }
    }
    if ($null -ne $currentRole) {
        [void]$segments.Add(@{ role = $currentRole; start = $currentStart; end = $currentEnd; list = $currentList })
    }

    $roleCounts = @{}
    foreach ($segment in $segments) {
        $roleSpec = Get-Prop $sections $segment.role
        if ($null -eq $roleSpec) { $roleSpec = Get-Prop $sections 'body' }
        if ($null -eq $roleSpec) { continue }
        try {
            $range = $doc.Range($segment.start, $segment.end)
            if ($clearDirect) {
                try { $range.Font.Reset() } catch { }
            }
            $fontSize = To-Double (Get-Prop (Get-Prop $roleSpec 'font') 'sizePt') 12
            Apply-Font $range.Font (Get-Prop $roleSpec 'font') $fontSize
            # 先移除列表（项目符号/编号），再应用段落格式：
            # 否则列表定义里的悬挂缩进会覆盖后面设置的首行缩进，
            # 黑点去掉后段落会顶格或错位。
            if ([bool]$segment.list) {
                try {
                    $listFmt = $range.ListFormat
                    $listFmt.RemoveNumbers() | Out-Null
                } catch {
                    Add-Warning ("remove-numbers: " + $_.Exception.Message)
                }
            }
            # keepListIndent 传 $false：列表已移除，正文该用角色的首行缩进
            Apply-Paragraph $range.ParagraphFormat (Get-Prop $roleSpec 'paragraph') $fontSize $false
            if (-not $roleCounts.ContainsKey($segment.role)) { $roleCounts[$segment.role] = 0 }
            $roleCounts[$segment.role] = $roleCounts[$segment.role] + 1
        } catch {
            Add-Warning "paragraph-$($segment.role)"
        }
    }
    $script:Applied['paragraphs'] = $paragraphCount
    $script:Applied['roles'] = $roleCounts
    if ($listParagraphs -gt 0) { Add-Warning ("list-detected: " + $listParagraphs) }

    # 结构章节覆盖：封面、目录、摘要、声明、致谢等可单独套格式
    # 优先级高于全局 sections，仅对落在识别范围内的段落生效
    if ($hasProtectedStructures) {
        $structApplied = 0
        $structSkipped = 0
        $paraIndex = 0
        foreach ($p in $doc.Paragraphs) {
            $paraIndex++
            $matched = $null
            foreach ($s in $structures) {
                $sStart = To-Double (Get-Prop $s 'startParaIndex') 0
                $sEnd = To-Double (Get-Prop $s 'endParaIndex') 0
                if ($sStart -ge 1 -and $sEnd -ge $sStart -and $paraIndex -ge $sStart -and $paraIndex -le $sEnd) {
                    $matched = $s
                    break
                }
            }
            if ($null -ne $matched) {
                $spec = Get-Prop $matched 'spec'
                if ($null -eq $spec -and $null -ne $structureSpecs) {
                    $spec = Get-Prop $structureSpecs $matched.role
                }
                if ($null -ne $spec) {
                    try {
                        $fontSize = To-Double (Get-Prop (Get-Prop $spec 'font') 'sizePt') 12
                        Apply-Font $p.Range.Font (Get-Prop $spec 'font') $fontSize
                        Apply-Paragraph $p.Range.ParagraphFormat (Get-Prop $spec 'paragraph') $fontSize $false
                        $structApplied++
                    } catch { Add-Warning "struct-$($matched.role)" }
                } else {
                    # 没有独立格式的结构段落保持原样，不退回正文字体
                    $structSkipped++
                }
            }
        }
        $script:Applied['structures'] = $structApplied
        if ($structApplied -gt 0) { Add-Warning ("struct-applied: " + $structApplied) }
        if ($structSkipped -gt 0) { Add-Warning ("struct-skipped: " + $structSkipped) }
    }

    # 3) 表格、页眉页脚、页面
    if ($applyTables) { Apply-Tables $doc $table $protectedRanges }
    if ($applyHeaderFooter) { Apply-HeadersFooters $doc $sections }
    Apply-PageSetup $doc $page

    # 4) 清理「携带的其他东西」：正文里的项目符号与编号。
    # 结构章节内的列表和符号属于原始版式，必须保持不变。
    # Word COM 的 RemoveNumbers() 在跨段落 Range 上不可靠，改为逐段落扫描：
    # 对任何带列表格式的段落（项目符号/编号/混合列表，或样式名带 List/Bullet 的）
    # 都移除列表并重置缩进，只保留纯文本字体、行距、对齐。
    $listCleaned = 0
    $cleanupIndex = 0
    foreach ($p in $doc.Paragraphs) {
        $cleanupIndex++
        if (Test-StructureParagraph $cleanupIndex $structures) { continue }
        try {
            $isList = $false
            try {
                $isList = ([int]$p.Range.ListFormat.ListType -ne 0)
            } catch { }
            if (-not $isList) {
                # 有些列表段落的 ListFormat.ListType 为 0，但样式本身是列表样式
                try {
                    $styleName = [string]$p.Style.NameLocal
                    if ($styleName -match 'List|Bullet|项目符号|编号') { $isList = $true }
                } catch { }
            }
            if ($isList) {
                $p.Range.ListFormat.RemoveNumbers() | Out-Null
                # 二次确认：某些列表模板需显式应用“无列表”
                try {
                    if ([int]$p.Range.ListFormat.ListType -ne 0) {
                        $p.Range.ListFormat.ApplyListTemplate($doc.ListTemplates.Item(1)) | Out-Null
                    }
                } catch { }
                # 重置列表残留缩进，避免视觉上的悬挂/左缩进
                $p.Range.ParagraphFormat.LeftIndent = 0
                $p.Range.ParagraphFormat.FirstLineIndent = 0
                $p.Range.ParagraphFormat.CharacterUnitLeftIndent = 0
                $p.Range.ParagraphFormat.CharacterUnitFirstLineIndent = 0
                $listCleaned++
            }
        } catch { }
    }
    if ($listCleaned -gt 0) {
        Add-Warning ("list-cleaned: " + $listCleaned)
    }

    # 4.1) 清理正文里直接写死的项目符号字符
    #
    # 有些文档（Markdown 转换、AI 生成）不是用 Word 的列表功能，而是把
    # "■" "▪" "•" "◆" 这类符号当成普通文字写在段首，再跟制表符排版。
    # 这类段落 ListFormat.ListType 为 0，RemoveNumbers() 清不掉，只能按文本删。
    # 只清行首的符号 + 后续空白，不误伤正文里可能出现的相同字符。
    $bulletTextRemoved = 0
    $bulletIndex = 0
    $bulletPattern = '^[\u00B7\u2022\u2023\u2043\u204C\u204D\u2219\u25A0\u25A1\u25AA\u25AB\u25B6\u25B7\u25B8\u25BA\u25C6\u25C7\u25CB\u25CF\u25E6\u2605\u2606\u25FB\u25FC\u25FD\u25FE\u2765\u2766\u2794\u27A1][\s\u00A0]*'
    foreach ($p in $doc.Paragraphs) {
        $bulletIndex++
        if (Test-StructureParagraph $bulletIndex $structures) { continue }
        try {
            $text = [string]$p.Range.Text
            if ([int]$text.Length -eq 0) { continue }
            $m = [regex]::Match($text, $bulletPattern)
            if ($m.Success -and [int]$m.Length -gt 0) {
                $start = [int]$p.Range.Start
                $doc.Range($start, $start + [int]$m.Length).Delete() | Out-Null
                $bulletTextRemoved++
            }
        } catch { }
    }
    if ($bulletTextRemoved -gt 0) {
        Add-Warning ("bullet-text-removed: " + $bulletTextRemoved)
    }

    # 修订与批注在 Word 里会渲染成侧边标记/竖线，导出 PDF 也不干净
    try {
        if ($doc.Revisions.Count -gt 0) {
            $revisionCount = $doc.Revisions.Count
            $doc.Revisions.AcceptAll()
            Add-Warning ("revisions-accepted: " + $revisionCount)
        }
    } catch { Add-Warning 'accept-revisions' }
    try {
        if ($doc.Comments.Count -gt 0) {
            $commentCount = $doc.Comments.Count
            for ($i = $commentCount; $i -ge 1; $i--) {
                try { $doc.Comments.Item($i).Delete() } catch { }
            }
            Add-Warning ("comments-deleted: " + $commentCount)
        }
    } catch { Add-Warning 'delete-comments' }

    # 5) 更新目录域（若有）并保存
    try { $doc.Fields.Update() | Out-Null } catch { }

    $outputDir = Split-Path -Parent $outputPath
    if ($outputDir -and -not (Test-Path -LiteralPath $outputDir)) {
        New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
    }
    $extension = [System.IO.Path]::GetExtension($outputPath).ToLowerInvariant()
    $format = 16 # wdFormatDocumentDefault -> .docx
    if ($extension -eq '.pdf') { $format = 17 }
    if ($extension -eq '.doc') { $format = 0 }
    if (Test-Path -LiteralPath $outputPath) {
        try { Remove-Item -LiteralPath $outputPath -Force } catch { }
    }
    $doc.SaveAs2($outputPath, $format)
    $doc.Close(0)
    $doc = $null
    $word.Quit()
    $word = $null

    $elapsed = [int](((Get-Date) - $startedAt).TotalMilliseconds)
    Write-Result @{
        ok         = $true
        outputPath = $outputPath
        applied    = $script:Applied
        warnings   = @($script:Warnings)
        elapsedMs  = $elapsed
    }
    exit 0
} catch {
    $code = [string]$_.Exception.Message
    if (-not ($code -match '^[A-Z_]+$')) {
        $code = 'FORMAT_FAILED'
        Add-Warning ([string]$_.Exception.Message)
    }
    try { if ($null -ne $doc) { $doc.Close(0) } } catch { }
    try { if ($null -ne $word) { $word.Quit() } } catch { }
    Write-Result @{
        ok       = $false
        code     = $code
        message  = [string]$_.Exception.Message
        warnings = @($script:Warnings)
    }
    exit 1
}
