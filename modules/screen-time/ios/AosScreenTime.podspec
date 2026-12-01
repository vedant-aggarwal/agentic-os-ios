Pod::Spec.new do |s|
  s.name           = 'AosScreenTime'
  s.version        = '1.0.0'
  s.summary        = 'Screen Time for Agentic OS: feed minutes and the lock Nora sets'
  s.description    = 'FamilyControls authorization and picker, DeviceActivity tracking and work-block schedules, the ManagedSettings shield, and the sync with the Agentic OS server (foreground, background refresh, silent push).'
  s.license        = 'UNLICENSED'
  s.author         = 'Norrita'
  s.homepage       = 'https://github.com/vedant-aggarwal/agentic-os-ios'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/vedant-aggarwal/agentic-os-ios.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = "**/*.{h,m,swift}"
  s.frameworks = 'FamilyControls', 'DeviceActivity', 'ManagedSettings', 'SwiftUI', 'BackgroundTasks', 'Security'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES'
  }
end