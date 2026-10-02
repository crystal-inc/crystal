import AppKit
import Foundation

guard CommandLine.arguments.count == 2 ||
  (CommandLine.arguments.count == 3 && CommandLine.arguments[2] == "--force") else {
  fputs("Expected the exact development bundle identifier.\n", stderr)
  exit(2)
}

let identifier = CommandLine.arguments[1]
let force = CommandLine.arguments.count == 3
let applications = NSRunningApplication.runningApplications(withBundleIdentifier: identifier)
for application in applications {
  if !application.terminate() && !force {
    fputs("Could not ask Crystal to quit. Close the app and try again.\n", stderr)
    exit(1)
  }
}

let deadline = Date().addingTimeInterval(force ? 1 : 10)
while applications.contains(where: { !$0.isTerminated }) && Date() < deadline {
  // AppKit refreshes isTerminated only when the main run loop gets a turn.
  RunLoop.current.run(until: Date().addingTimeInterval(0.1))
}

if applications.contains(where: { !$0.isTerminated }) {
  if force {
    for application in applications where !application.isTerminated {
      application.forceTerminate()
    }
    let forceDeadline = Date().addingTimeInterval(2)
    while applications.contains(where: { !$0.isTerminated }) && Date() < forceDeadline {
      RunLoop.current.run(until: Date().addingTimeInterval(0.1))
    }
    if applications.allSatisfy({ $0.isTerminated }) { exit(0) }
    fputs("Could not stop the Crystal development app.\n", stderr)
    exit(1)
  }
  fputs("Crystal is still running. Close it and try again; the installed app was not replaced.\n", stderr)
  exit(1)
}
