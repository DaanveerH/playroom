import MediaPlayer

// The keyboard's media keys, headphone buttons and Control Center. macOS sends them to whichever app
// last started playing, so this says so for Play Room, also when the sound comes from Sonos. Like any
// player it gives way to the next app that starts, and has them back once that one is quiet.
final class MediaKeys {
    var send: (([String:Any]) -> Void)?
    private let center = MPNowPlayingInfoCenter.default(), remote = MPRemoteCommandCenter.shared()
    private var playing = false, shown = "", startedAt = 0.0
    private var waiting = 0, resting = false, othersPlayed = false
    private(set) var press = 0   // changes with every press and every answer: a state asked for before is old news

    init() {
        on(remote.togglePlayPauseCommand) { $0.play(!$0.playing) }
        on(remote.playCommand) { $0.play(true) }
        on(remote.pauseCommand) { $0.play(false) }
        on(remote.nextTrackCommand) { $0.send?(["action":"next"]) }
        on(remote.previousTrackCommand) { $0.send?(["action":"previous"]) }
        remote.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let event = event as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
            DispatchQueue.main.async { self?.send?(["action":"seek","seconds":Int(event.positionTime)]) }
            return .success
        }
    }
    private func on(_ command: MPRemoteCommand, _ work: @escaping (MediaKeys) -> Void) {
        command.addTarget { [weak self] _ in DispatchQueue.main.async { if let self = self { work(self) } }; return .success }
    }
    func asked() { press += 1; waiting += 1 }
    func answered() { press += 1; waiting -= 1 }
    private func play(_ value: Bool) {
        // Shown at once: a second press must not wait for the speakers to report back.
        playing = value; shown = "key"; center.playbackState = value ? .playing : .paused
        send?(["action":value ? "play" : "pause"])
    }
    private func returnKeys() {
        // An app that played since keeps the keys, even paused. Once nothing else makes a sound, take them back;
        // only starting again does that.
        let others = OtherSound.playing ?? false
        if othersPlayed && !others { center.playbackState = .paused; center.playbackState = .playing }
        othersPlayed = others
    }
    func update(_ state: [String:Any]?) {
        // One missed read is no reason to hand the keys to another app.
        guard waiting == 0, let state = state, state["connected"] as? Bool == true else { return }
        guard let source = state["source"] as? String, !source.isEmpty else {
            if !shown.isEmpty { shown = ""; playing = false; center.nowPlayingInfo = nil; center.playbackState = .stopped }
            return
        }
        let now = state["playing"] as? Bool == true
        if !now && playing && !resting { resting = true; return }   // the gap between two tracks is not a pause
        resting = false
        let title = state["title"] as? String ?? "", artist = state["artist"] as? String ?? "", album = state["album"] as? String ?? ""
        let duration = state["duration"] as? Double ?? 0, sampled = state["updated"] as? Double ?? Date().timeIntervalSince1970
        let position = (state["position"] as? Double ?? 0) + (now ? max(0, Date().timeIntervalSince1970-sampled) : 0)
        defer { if now { returnKeys() } }
        // macOS counts on from the last position itself, so speak up only when something changed or jumped.
        let start = now ? Date().timeIntervalSince1970-position : position, key = "\(now)|\(title)|\(artist)|\(album)|\(duration)"
        guard key != shown || abs(start-startedAt) > 3 else { return }
        let changed = now != playing || shown.isEmpty || shown == "key"
        shown = key; startedAt = start; playing = now
        center.nowPlayingInfo = [MPMediaItemPropertyTitle:title,MPMediaItemPropertyArtist:artist,MPMediaItemPropertyAlbumTitle:album,
            MPMediaItemPropertyPlaybackDuration:duration,MPNowPlayingInfoPropertyElapsedPlaybackTime:position,MPNowPlayingInfoPropertyPlaybackRate:now ? 1.0 : 0.0]
        if changed { center.playbackState = now ? .playing : .paused }   // saying "playing" anew would take the keys
    }
}
