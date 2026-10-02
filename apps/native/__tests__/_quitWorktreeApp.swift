import AppKit
import Foundation

final class QuitProbeDelegate: NSObject, NSApplicationDelegate {
  func applicationDidFinishLaunching(_ notification: Notification) {
    do {
      try Data("ready".utf8).write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
    } catch {
      fputs("Could not signal that the quit probe is ready: \(error)\n", stderr)
      exit(2)
    }
  }

  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    CommandLine.arguments[2] == "refuse" ? .terminateCancel : .terminateNow
  }
}

let application = NSApplication.shared
let delegate = QuitProbeDelegate()
application.delegate = delegate
application.setActivationPolicy(.accessory)
application.run()
