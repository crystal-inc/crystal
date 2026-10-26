import Foundation
import CryptoKit

// Decode public signing metadata only. Do not print profile certificates or device lists.
func metadata(path: String) throws -> [String: Any] {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/security")
    process.arguments = ["cms", "-D", "-i", path]
    let output = Pipe()
    process.standardOutput = output
    process.standardError = FileHandle.nullDevice
    try process.run()
    let data = output.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    guard process.terminationStatus == 0,
          let profile = try PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any],
          let entitlements = profile["Entitlements"] as? [String: Any],
          let appID = entitlements["com.apple.application-identifier"] as? String,
          let team = entitlements["com.apple.developer.team-identifier"] as? String,
          let expiry = profile["ExpirationDate"] as? Date,
          let platforms = profile["Platform"] as? [String],
          let certificates = profile["DeveloperCertificates"] as? [Data]
    else { throw CocoaError(.fileReadCorruptFile) }
    return [
        "path": path,
        "applicationIdentifier": appID,
        "teamIdentifier": team,
        "expiresAt": ISO8601DateFormatter().string(from: expiry),
        "platforms": platforms,
        "certificateSha1": certificates.map { Insecure.SHA1.hash(data: $0).map { String(format: "%02X", $0) }.joined() },
        "provisionedDevices": profile["ProvisionedDevices"] as? [String] ?? [],
        "provisionsAllDevices": profile["ProvisionsAllDevices"] as? Bool ?? false,
    ]
}

do {
    guard CommandLine.arguments.count == 2 else { throw CocoaError(.fileReadInvalidFileName) }
    let data = try JSONSerialization.data(withJSONObject: metadata(path: CommandLine.arguments[1]))
    FileHandle.standardOutput.write(data)
} catch {
    FileHandle.standardError.write(Data("Cannot decode macOS provisioning profile\n".utf8))
    exit(1)
}
