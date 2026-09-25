import AppKit
import Foundation

guard CommandLine.arguments.count == 2 else {
  fputs("Expected the exact development bundle identifier.\n", stderr)
  exit(2)
}

let identifier = CommandLine.arguments[1]
let applications = NSRunningApplication.runningApplications(withBundleIdentifier: identifier)
for application in applications {
  if !application.terminate() {
    fputs("Could not ask Crystal to quit. Close the app and try again.\n", stderr)
    exit(1)
  }
}

let deadline = Date().addingTimeInterval(10)
while applications.contains(where: { !$0.isTerminated }) && Date() < deadline {
  Thread.sleep(forTimeInterval: 0.1)
}

if applications.contains(where: { !$0.isTerminated }) {
  fputs("Crystal is still running. Close it and try again; the installed app was not replaced.\n", stderr)
  exit(1)
}
