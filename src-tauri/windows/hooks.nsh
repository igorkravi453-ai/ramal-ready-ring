; Libera a telemetria entre softphones (UDP 50610) no Firewall do Windows. Não toca no SIP 5060.
!macro NSIS_HOOK_POSTINSTALL
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Softphone Telemetria"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Softphone Telemetria" dir=in action=allow protocol=UDP localport=50610 profile=any'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Softphone Telemetria" dir=out action=allow protocol=UDP localport=50610 profile=any'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Softphone Telemetria"'
!macroend
