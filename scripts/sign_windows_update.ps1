#requires -Version 7.2
[CmdletBinding(DefaultParameterSetName='Sign')]
param(
    [Parameter(Mandatory, ParameterSetName='Init')][switch]$Initialize,
    [Parameter(Mandatory, ParameterSetName='Sign')][string]$InputFile,
    [string]$KeyFile = (Join-Path $env:LOCALAPPDATA 'Soda Prompt Hub Release Signing\windows-v1.dpapi')
)
$ErrorActionPreference = 'Stop'
$key = [System.Security.Cryptography.RSA]::Create(3072)
$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser
try {
    if ($Initialize) {
        $null = [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($KeyFile))
        $blob = [System.Security.Cryptography.ProtectedData]::Protect($key.ExportPkcs8PrivateKey(), $null, $scope)
        $stream = [IO.File]::Open($KeyFile, [IO.FileMode]::CreateNew)
        try { $stream.Write($blob) } finally { $stream.Dispose() }
        # Pin only this public value in UpdateCatalog.cs.
        [Convert]::ToBase64String($key.ExportSubjectPublicKeyInfo())
    } else {
        $blob = [System.Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($KeyFile), $null, $scope)
        $read = 0
        $key.ImportPkcs8PrivateKey($blob, [ref]$read)
        $signature = $key.SignData([IO.File]::ReadAllBytes($InputFile),
            [System.Security.Cryptography.HashAlgorithmName]::SHA256,
            [System.Security.Cryptography.RSASignaturePadding]::Pss)
        [Convert]::ToBase64String($signature)
    }
} finally {
    $key.Dispose()
}
