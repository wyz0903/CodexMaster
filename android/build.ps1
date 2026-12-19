$ErrorActionPreference='Stop'
Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1"
Set-Location -LiteralPath (Split-Path $PSScriptRoot -Parent)
$Sdk=if ($env:ANDROID_HOME){$env:ANDROID_HOME}else{"$env:LOCALAPPDATA\Android\Sdk"}
$Tools=Join-Path $Sdk 'build-tools\36.0.0'
$Platform=Join-Path $Sdk 'platforms\android-36\android.jar'
$Tmp=Join-Path $PWD '.work\android'
$Classes=Join-Path $Tmp 'classes-r8'
$Dex=Join-Path $Tmp 'dex'
$Jar=Join-Path $PWD '.work\zxing.jar'
$Keys=Join-Path $env:LOCALAPPDATA 'CodexMaster\signing'
$Key=Join-Path $Keys 'android.p12'
$BuildDir=if ($env:CM_OUT){ Join-Path $PWD $env:CM_OUT }else{ Join-Path $PWD 'dist' }
$Output=Join-Path $BuildDir 'CodexMaster.apk'
$assets=Join-Path $BuildDir 'web'
if(!(Test-Path $Platform)){throw 'Missing Android SDK 36'}
if(!(Test-Path "$assets\main.js")){throw 'Run npm run build first'}
function Test-BuildResult { if($LASTEXITCODE -ne 0) {throw "Android build failed ($LASTEXITCODE)"} }
foreach($dir in @($Tmp,$Classes,$Dex,$Keys,"$Tmp\res\drawable","$Tmp\notices")){
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
}
if(!(Test-Path $Jar)){
    Invoke-WebRequest -UseBasicParsing 'https://repo.maven.apache.org/maven2/com/google/zxing/core/3.5.3/core-3.5.3.jar' -OutFile $Jar
}
function Get-CMChecksum($File){
    return [BitConverter]::ToString([System.Security.Cryptography.SHA256]::Create().ComputeHash([IO.File]::ReadAllBytes($File))).Replace('-','')
}
if((Get-CMChecksum $Jar) -ne '8D8064C1636FDAEF7189DD9055C7D59950A8940A12F2293956446EC3C109FD82'){throw 'Unexpected ZXing JAR hash'}
Copy-Item -LiteralPath "$assets\icon.png" -Destination "$Tmp\res\drawable\icon.png"
Copy-Item -LiteralPath 'android\res\drawable\notice.xml' -Destination "$Tmp\res\drawable\notice.xml"
Copy-Item -LiteralPath "$BuildDir\LICENSE","$BuildDir\THIRD-PARTY.txt" -Destination "$Tmp\notices"
& "$Tools\aapt2.exe" compile --dir "$Tmp\res" -o "$Tmp\res.zip"
Test-BuildResult
& "$Tools\aapt2.exe" link -I $Platform -o "$Tmp\base.apk" --manifest android\AndroidManifest.xml -A $assets -A "$Tmp\notices" --java "$Tmp\gen" "$Tmp\res.zip"
Test-BuildResult
$Sources=(Get-ChildItem .\android\src\*.java -File).FullName
& javac.exe -encoding UTF-8 -source 8 -target 8 -Xlint:-options -classpath "$Platform;$Jar" -d $Classes "$Tmp\gen\local\codexmaster\mobile\R.java" $Sources
Test-BuildResult
& jar.exe cf "$Tmp\app.jar" -C $Classes .
Test-BuildResult
# Only the QR decoder and the app's reachable code go into the phone package.
@'
-keepattributes RuntimeVisibleAnnotations,AnnotationDefault,InnerClasses,EnclosingMethod
-keep public class local.codexmaster.mobile.Main { public <init>(); }
-keep public class local.codexmaster.mobile.Scan { public <init>(); }
-keep public class local.codexmaster.mobile.Watch { public <init>(); }
-keepclassmembers class * { @android.webkit.JavascriptInterface <methods>; }
'@ | Set-Content -Encoding ascii "$Tmp\rules.pro"
& java.exe -Xmx512m -cp "$Tools\lib\d8.jar" com.android.tools.r8.R8 --release --min-api 28 --lib $Platform --pg-conf "$Tmp\rules.pro" --pg-map-output "$Tmp\mapping.txt" --output $Dex "$Tmp\app.jar" $Jar
Test-BuildResult
Copy-Item -LiteralPath "$Tmp\base.apk" -Destination "$Tmp\app.apk" -Force
Push-Location $Dex
try { & "$Tools\aapt.exe" add "$Tmp\app.apk" classes.dex; Test-BuildResult } finally { Pop-Location }
& "$Tools\zipalign.exe" -p -f 4 "$Tmp\app.apk" "$Tmp\aligned.apk"
Test-BuildResult
if(!(Test-Path $Key)){
    $data=New-Object byte[] 32
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($data)
    $env:CM_SIGN_PASS=[Convert]::ToBase64String($data)
    ConvertTo-SecureString -AsPlainText $env:CM_SIGN_PASS -Force | ConvertFrom-SecureString | Set-Content -Encoding ascii "$Key.secret"
    & keytool.exe -genkeypair -alias codexmaster -keyalg RSA -keysize 3072 -validity 9000 -keystore $Key -storepass:env CM_SIGN_PASS -dname 'CN=CodexMaster Local'
    Test-BuildResult
}
$Secure=Get-Content "$Key.secret" | ConvertTo-SecureString
$env:CM_SIGN_PASS=[System.Net.NetworkCredential]::new('',$Secure).Password
try{
    & "$Tools\apksigner.bat" sign --v4-signing-enabled false --ks $Key --ks-pass env:CM_SIGN_PASS --out $Output "$Tmp\aligned.apk"
    Test-BuildResult
}finally{Remove-Item Env:CM_SIGN_PASS}
& "$Tools\apksigner.bat" verify --verbose $Output
Test-BuildResult
Get-CMChecksum $Output
