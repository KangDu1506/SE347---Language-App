Set-Location d:\SE347---Language-App
$root = (Resolve-Path Pages).Path
$pages = Get-ChildItem Pages -Recurse -Filter *.cshtml | Where-Object { $_.Name -notmatch '^_' }
$src = Get-ChildItem -Recurse -File -Include *.cshtml,*.cs,*.js,*.html | Where-Object { $_.FullName -notmatch '\\(bin|obj|node_modules|\.git|tests)\\' }
$out = foreach ($p in $pages) {
  $rel = $p.FullName.Substring($root.Length).Replace('\','/').Replace('.cshtml','')
  $route = $rel -replace '/Index$',''
  $pg = (Get-Content $p.FullName -TotalCount 5 | Select-String '@page' | Select-Object -First 1)
  $name = $route.TrimStart('/')
  if ($name -eq '') { $hits = 99 } else {
    $pat = [regex]::Escape($name)
    $hits = @($src | Where-Object { $_.FullName -ne $p.FullName } | Select-String -Pattern "[`"'/]$pat([`"'?#/]|$)" -List).Count
  }
  "{0}`t{1}`t{2}" -f $hits, $route, $pg.Line.Trim()
}
$out | Sort-Object
