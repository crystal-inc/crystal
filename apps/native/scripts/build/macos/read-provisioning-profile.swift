import Foundation
import CryptoKit
import Security

// Apple Development display names contain a member ID; the subject OU owns the team ID.
func certificateMetadata(_ data: Data) throws -> [String: String] {
    guard let certificate = SecCertificateCreateWithData(nil, data as CFData),
          let values = SecCertificateCopyValues(certificate, [kSecOIDX509V1SubjectName] as CFArray, nil) as? [String: Any],
          let subject = values[kSecOIDX509V1SubjectName as String] as? [String: Any],
          let fields = subject[kSecPropertyKeyValue as String] as? [[String: Any]],
          let unit = fields.first(where: { ($0[kSecPropertyKeyLabel as String] as? String) == kSecOIDOrganizationalUnitName as String }),
          let team = unit[kSecPropertyKeyValue as String] as? String,
          !team.isEmpty
    else { throw CocoaError(.fileReadCorruptFile) }
    return [
        "sha1": Insecure.SHA1.hash(data: data).map { String(format: "%02X", $0) }.joined(),
        "teamIdentifier": team,
    ]
}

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
        "certificates": try certificates.map(certificateMetadata),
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
