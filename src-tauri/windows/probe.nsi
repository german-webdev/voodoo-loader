; Silent test harness. No registry, app launch, shortcuts or installed paths.
Unicode true
RequestExecutionLevel user
SilentInstall silent
Name "Voodoo shutdown test"
OutFile "probe.exe"
!include LogicLib.nsh
!include StrFunc.nsh
!define PRODUCTNAME "Shutdown test"
!define MAINBINARYNAME "fixture"
!define VL_SAVE_MS 16000
!define VL_LOCK_TRIES 12
!define VL_PROBE
!include "shutdown.nsh"

Section
  StrCpy $INSTDIR "$EXEDIR"
  !insertmacro NSIS_HOOK_PREINSTALL
  FileOpen $0 "$EXEDIR\passed" w
  FileClose $0
  !insertmacro NSIS_HOOK_POSTINSTALL
SectionEnd
