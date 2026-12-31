import CoreAudio
import Darwin

// Whether another app is sending sound to this Mac's output. Needs macOS 14.4; nil before that.
enum OtherSound {
    static var playing: Bool? {
        guard #available(macOS 14.4, *) else { return nil }
        var address = at(kAudioHardwarePropertyProcessObjectList), size: UInt32 = 0
        let system = AudioObjectID(kAudioObjectSystemObject)
        guard AudioObjectGetPropertyDataSize(system, &address, 0, nil, &size) == noErr else { return nil }
        var processes = [AudioObjectID](repeating: 0, count: Int(size)/MemoryLayout<AudioObjectID>.size)
        guard AudioObjectGetPropertyData(system, &address, 0, nil, &size, &processes) == noErr else { return nil }
        return processes.contains { number($0, kAudioProcessPropertyIsRunningOutput) == 1 && !ours(pid_t(bitPattern: number($0, kAudioProcessPropertyPID) ?? 0)) }
    }
    private static func at(_ property: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress(mSelector: property, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    }
    private static func number(_ object: AudioObjectID, _ property: AudioObjectPropertySelector) -> UInt32? {
        var address = at(property), value: UInt32 = 0, size = UInt32(MemoryLayout<UInt32>.size)
        return AudioObjectGetPropertyData(object, &address, 0, nil, &size, &value) == noErr ? value : nil
    }
    private static func ours(_ pid: pid_t) -> Bool {
        if pid == getpid() { return true }
        var name = [CChar](repeating: 0, count: 256)
        return proc_name(pid, &name, UInt32(name.count)) > 0 && String(cString: name) == "go-librespot"   // plays our Spotify
    }
}
