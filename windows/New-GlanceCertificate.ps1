#requires -Version 7.2
# Build a private, single-host TLS identity. No Windows trust store is changed.
param(
    [Parameter(Mandatory)][ipaddress]$Address,
    [Parameter(Mandatory)][string]$Directory
)
$ErrorActionPreference = 'Stop'
if ($Address.IPAddressToString -notmatch '^(127\.0\.0\.1|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)') {
    throw 'Use the private IPv4 address of the Glance PC.'
}
if (Test-Path -LiteralPath $Directory) { throw 'Choose a new directory outside the checkout.' }
$root = New-Item -ItemType Directory -Path $Directory
$issuerKey = [Security.Cryptography.RSA]::Create(3072)
$serverKey = [Security.Cryptography.RSA]::Create(2048)
try {
    $start = [DateTimeOffset]::UtcNow.AddMinutes(-5)
    $issuer = [Security.Cryptography.X509Certificates.CertificateRequest]::new(
        'CN=Glance Local Pairing ' + [guid]::NewGuid().ToString('N').Substring(0,8), $issuerKey, 'SHA256', [Security.Cryptography.RSASignaturePadding]::Pkcs1)
    $issuer.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($true,$true,0,$true))
    $issuer.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new('KeyCertSign',$true))
    $ca = $issuer.CreateSelfSigned($start,$start.AddDays(181))
    $leaf = [Security.Cryptography.X509Certificates.CertificateRequest]::new(
        'CN=Glance', $serverKey, 'SHA256', [Security.Cryptography.RSASignaturePadding]::Pkcs1)
    $san = [Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
    $san.AddIpAddress($Address)
    $leaf.CertificateExtensions.Add($san.Build())
    $leaf.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($false,$false,0,$true))
    $eku = [Security.Cryptography.OidCollection]::new()
    $null = $eku.Add([Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.1'))
    $leaf.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($eku,$false))
    $server = $leaf.Create($ca,$start,$start.AddDays(180),[Security.Cryptography.RandomNumberGenerator]::GetBytes(16))
    [IO.File]::WriteAllText((Join-Path $root 'server.pem'),$server.ExportCertificatePem())
    [IO.File]::WriteAllText((Join-Path $root 'server.key'),$serverKey.ExportPkcs8PrivateKeyPem())
    $public = Join-Path $root 'Glance-Pairing.cer'
    [IO.File]::WriteAllBytes($public,$ca.RawData)
    Get-FileHash -LiteralPath $public -Algorithm SHA256
} finally {
    if ($server) { $server.Dispose() }
    if ($ca) { $ca.Dispose() }
    $issuerKey.Dispose()
    $serverKey.Dispose()
}
