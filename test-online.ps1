# Asks for your approvals-page login, then tests the live automation. The login is not saved.
param([Parameter(Mandatory)][string]$Url)
$c = Get-Credential -Message 'Login for the approvals page (the Basic Auth user name and password you made in n8n)'
if (-not $c) { Write-Host 'Cancelled.'; exit 1 }
$env:INVOICE_URL = $Url
$env:INVOICE_USER = $c.UserName
$env:INVOICE_PASS = $c.GetNetworkCredential().Password
try { node "$PSScriptRoot\test\online.js" } finally { Remove-Item Env:INVOICE_USER, Env:INVOICE_PASS, Env:INVOICE_URL }
