# After `expo prebuild`: manual App Store signing on the app target and the share extension target,
# every build configuration. Pods are not touched, so they never get a provisioning profile.
# Env: TEAM, BUNDLE_ID, EXT_BUNDLE_ID, PROFILE_APP, PROFILE_EXT (the last two from scripts/ios_signing.py setup).
require 'xcodeproj'

path = Dir['ios/*.xcodeproj'].reject { |p| p.include?('Pods') }.first or abort('No Xcode project under ios/')
project = Xcodeproj::Project.open(path)
by_type = ->(type) { project.targets.select { |t| t.respond_to?(:product_type) && t.product_type == type } }
app = by_type.call('com.apple.product-type.application').first or abort('No app target in the Xcode project')
exts = by_type.call('com.apple.product-type.app-extension')
abort("Expected one share extension target, found #{exts.size}") unless exts.size == 1
ext = exts.first

team = ENV.fetch('TEAM')
attrs = (project.root_object.attributes['TargetAttributes'] ||= {})
[[app, ENV.fetch('BUNDLE_ID'), ENV.fetch('PROFILE_APP')], [ext, ENV.fetch('EXT_BUNDLE_ID'), ENV.fetch('PROFILE_EXT')]].each do |target, bundle, profile|
  target.build_configurations.each do |config|
    s = config.build_settings
    s['CODE_SIGN_STYLE'] = 'Manual'
    s['DEVELOPMENT_TEAM'] = team
    s['CODE_SIGN_IDENTITY'] = 'Apple Distribution'
    s['CODE_SIGN_IDENTITY[sdk=iphoneos*]'] = 'Apple Distribution'
    s['PROVISIONING_PROFILE_SPECIFIER'] = profile
    s['PRODUCT_BUNDLE_IDENTIFIER'] = bundle
    # An App Store profile doesn't grant get-task-allow.
    s['CODE_SIGN_INJECT_BASE_ENTITLEMENTS'] = 'NO'
  end
  (attrs[target.uuid] ||= {}).merge!('DevelopmentTeam' => team, 'ProvisioningStyle' => 'Manual')
  puts "Manual signing set on target #{target.name} (#{target.build_configurations.map(&:name).join(', ')})"
end
# The extension is iPhone-only like the app (the plugin sets 1,2). Its build number comes from the archive's
# CURRENT_PROJECT_VERSION override, so it matches the app's.
ext.build_configurations.each { |c| c.build_settings['TARGETED_DEVICE_FAMILY'] = '1' }
project.save
