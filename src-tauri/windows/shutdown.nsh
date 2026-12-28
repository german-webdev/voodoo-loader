; Shared by setup and uninstall. See src/setup.rs for the other end.
${StrRep}
!ifndef VL_PROBE
  ${UnStrRep}
!endif
Var SetupGuard
!define /ifndef VL_SAVE_MS 30000
!define /ifndef VL_LOCK_TRIES 100

; GENERIC_WRITE, exclusive, OPEN_EXISTING. Never create or truncate a file
; during preflight. Only ERROR_FILE_NOT_FOUND is safe to ignore.
!macro CheckWritable filename
  StrCpy $3 "$INSTDIR\${filename}"
  System::Call 'kernel32::CreateFileW(w r3, i 0x40000000, i 0, p 0, i 3, i 0, p 0) p.r4 ?e'
  Pop $5
  ${If} $4 = -1
    ${If} $5 != 2
      Goto locked
    ${EndIf}
  ${Else}
    System::Call 'kernel32::CloseHandle(p r4)'
  ${EndIf}
!macroend

!macro PrepareShutdown prefix
  ; Use the target path, never an image name or a PID from another install.
  ; NSIS returns an empty path for missing files on first installation.
  GetFullPathName $0 "$INSTDIR"
  ${If} $0 == ""
    Goto unsafe_setup
  ${EndIf}
  StrCpy $0 "$0\${MAINBINARYNAME}.exe"
  !if "${prefix}" == "un"
    ${UnStrRep} $0 "$0" "\" "|"
  !else
    ${StrRep} $0 "$0" "\" "|"
  !endif
  StrCpy $1 "Local\VL-Setup-$0"
  System::Call 'kernel32::CreateEventW(p 0, i 1, i 1, w r1) p.r2 ?e'
  Pop $3
  ${If} $2 = 0
  ${OrIf} $3 = 183
    Goto unsafe_setup
  ${EndIf}
  StrCpy $SetupGuard $2

  ; A running, cooperating client must confirm its final checkpoint AND
  ; engine exit. With older clients or /UPDATE the event may be absent.
  StrCpy $1 "Local\VL-Saved-$0"
  System::Call 'kernel32::OpenEventW(i 0x100000, i 0, w r1) p.r2 ?e'
  Pop $3
  ${If} $2 != 0
    DetailPrint "Waiting for ${PRODUCTNAME} to save the queue and stop aria2c..."
    System::Call 'kernel32::WaitForSingleObject(p r2, i ${VL_SAVE_MS}) i.r3'
    System::Call 'kernel32::CloseHandle(p r2)'
    ${If} $3 != 0
      ; Withdraw the request immediately, even if the user leaves the dialog open.
      System::Call 'kernel32::CloseHandle(p $SetupGuard)'
      MessageBox MB_ICONSTOP|MB_OK "Could not confirm queue save and aria2c shutdown. Check ${PRODUCTNAME} and run setup again." /SD IDOK
      Goto cancel_setup
    ${EndIf}
  ${ElseIf} $3 != 2
    Goto unsafe_setup
  ${EndIf}

  retry_locks:
  StrCpy $2 ${VL_LOCK_TRIES}
  probe:
    !insertmacro CheckWritable "${MAINBINARYNAME}.exe"
    !insertmacro CheckWritable "voodoo-aria2c.exe"
    !if "${prefix}" != "un"
      !insertmacro CheckWritable "uninstall.exe"
    !endif
    ClearErrors
    Goto ready
  locked:
    Sleep 100
    IntOp $2 $2 - 1
    IntCmp $2 0 prompt probe probe
  prompt:
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "File still in use or not writable:$\r$\n$3$\r$\n$\r$\nFor older versions, exit ${PRODUCTNAME} from the system tray. Then retry. No files have been replaced." /SD IDCANCEL IDRETRY retry_locks
    Goto cancel_setup
  unsafe_setup:
    MessageBox MB_ICONSTOP|MB_OK "Cannot start a safe update. Check that no other setup is running and try again." /SD IDOK
  cancel_setup:
    SetErrorLevel 1
    Quit
  ready:
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro PrepareShutdown ""
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Release before the finish page or /R starts the updated executable.
  System::Call 'kernel32::CloseHandle(p $SetupGuard)'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro PrepareShutdown "un"
!macroend
