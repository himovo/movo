import Cocoa
let app = NSApplication.shared
app.setActivationPolicy(.regular)
let window = NSWindow(contentRect: NSMakeRect(0,0,540,220), styleMask:[.titled,.closable], backing:.buffered,defer:false)
window.title = CommandLine.arguments[2]
let input = NSTextField(frame:NSMakeRect(40,85,460,52))
input.placeholderString = "Click here to test native typing"
input.font = .systemFont(ofSize:21)
window.contentView!.addSubview(input)
class Observer: NSObject, NSTextFieldDelegate {
 func controlTextDidChange(_ obj:Notification) {
    try! input.stringValue.write(toFile:CommandLine.arguments[1],atomically:true,encoding:.utf8)
 }
}
let observer=Observer()
input.delegate=observer
window.center()
window.makeKeyAndOrderFront(nil)
window.makeFirstResponder(nil)
app.activate(ignoringOtherApps:true)
app.run()
