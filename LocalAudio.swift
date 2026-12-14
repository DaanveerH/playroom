import AVFoundation

// This Mac as the speaker when no Sonos is nearby: sound goes to whatever output macOS is
// using (AirPods, headphones, the built-in speakers). The controller decides what should
// play (local.py); this player does it and reports where it is. The video player stays silent.
final class LocalAudio {
    let player = AVPlayer()
    var load = 0, seek = 0, ended = false
    var finish: NSObjectProtocol?

    init() {
        finish = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: nil, queue: .main) { [weak self] note in
            guard let self = self, note.object as? AVPlayerItem === self.player.currentItem else { return }
            self.ended = true
        }
    }
    var status: [String:Any] {
        let position = player.currentTime().seconds, duration = player.currentItem?.duration.seconds ?? 0
        return ["action":"localAudio","load":load,"seek":seek,"ended":ended,"playing":player.timeControlStatus == .playing,
                "position":position.isFinite ? position : 0,"duration":duration.isFinite ? duration : 0]
    }
    func apply(_ want: [String:Any]) {
        guard want["active"] as? Bool == true, let path = want["path"] as? String, !path.isEmpty else { player.pause(); return }
        let wantLoad = want["load"] as? Int ?? 0, wantSeek = want["seek"] as? Int ?? 0
        let target = CMTime(seconds: want["target"] as? Double ?? 0, preferredTimescale: 600)
        if wantLoad != load {
            load = wantLoad; seek = wantSeek; ended = false
            player.replaceCurrentItem(with: AVPlayerItem(url: URL(fileURLWithPath: path)))
            if target.seconds > 0 { player.seek(to: target, toleranceBefore: .zero, toleranceAfter: .zero) }
        } else if wantSeek != seek {
            seek = wantSeek; ended = false
            player.seek(to: target, toleranceBefore: .zero, toleranceAfter: .zero)
        }
        player.volume = Float(want["volume"] as? Int ?? 100) / 100
        player.isMuted = want["muted"] as? Bool == true
        let playing = want["playing"] as? Bool == true && !ended
        if playing && player.rate == 0 { player.play() }
        else if !playing && player.rate != 0 { player.pause() }
    }
}
