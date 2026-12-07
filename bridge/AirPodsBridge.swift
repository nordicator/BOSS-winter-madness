// AirPodsBridge — reads AirPods head motion (CMHeadphoneMotionManager)
// and broadcasts it to the browser over a WebSocket on ws://localhost:8787.
//
// Messages (JSON text frames):
//   {"type":"status","status":"waiting|connected|disconnected|denied|unavailable|error: ..."}
//   {"type":"motion","pitch":r,"roll":r,"yaw":r,"qx":..,"qy":..,"qz":..,"qw":..,"up":g}
//   angles in radians; "up" = your head's linear acceleration straight up (in g,
//   gravity removed). A jump shows as a sharp positive spike, then ~-1 in the air.

import CoreMotion
import Foundation
import Network

let PORT: NWEndpoint.Port = 8787

final class Bridge: NSObject, CMHeadphoneMotionManagerDelegate {
    private let motion = CMHeadphoneMotionManager()
    private var listener: NWListener?
    private var clients: [ObjectIdentifier: NWConnection] = [:]
    private var status = "waiting"

    func start() {
        motion.delegate = self
        startServer()
        startMotion()
    }

    // MARK: - WebSocket server

    private func startServer() {
        let params = NWParameters.tcp
        params.allowLocalEndpointReuse = true
        let ws = NWProtocolWebSocket.Options()
        ws.autoReplyPing = true
        params.defaultProtocolStack.applicationProtocols.insert(ws, at: 0)

        do {
            let l = try NWListener(using: params, on: PORT)
            l.newConnectionHandler = { [weak self] conn in self?.accept(conn) }
            l.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    NSLog("AirPodsBridge listening on ws://localhost:\(PORT)")
                case .failed(let err):
                    NSLog("AirPodsBridge listener failed: \(err)")
                    exit(1)
                default:
                    break
                }
            }
            l.start(queue: .main)
            listener = l
        } catch {
            NSLog("AirPodsBridge could not start listener: \(error)")
            exit(1)
        }
    }

    private func accept(_ conn: NWConnection) {
        let id = ObjectIdentifier(conn)
        conn.stateUpdateHandler = { [weak self] state in
            guard let self else { return }
            switch state {
            case .ready:
                self.clients[id] = conn
                self.send(self.statusJSON(), to: conn)
            case .failed, .cancelled:
                self.clients[id] = nil
            default:
                break
            }
        }
        receive(on: conn)
        conn.start(queue: .main)
    }

    // We don't need anything from the browser; just drain messages to notice closes.
    private func receive(on conn: NWConnection) {
        conn.receiveMessage { [weak self] _, context, _, error in
            if error != nil {
                conn.cancel()
                return
            }
            if let meta = context?.protocolMetadata(definition: NWProtocolWebSocket.definition)
                as? NWProtocolWebSocket.Metadata, meta.opcode == .close
            {
                conn.cancel()
                return
            }
            self?.receive(on: conn)
        }
    }

    private func send(_ text: String, to conn: NWConnection) {
        let meta = NWProtocolWebSocket.Metadata(opcode: .text)
        let ctx = NWConnection.ContentContext(identifier: "msg", metadata: [meta])
        conn.send(
            content: text.data(using: .utf8),
            contentContext: ctx,
            isComplete: true,
            completion: .contentProcessed { _ in }
        )
    }

    private func broadcast(_ text: String) {
        for conn in clients.values { send(text, to: conn) }
    }

    // MARK: - Motion

    private func statusJSON() -> String {
        let escaped = status.replacingOccurrences(of: "\"", with: "'")
        return "{\"type\":\"status\",\"status\":\"\(escaped)\"}"
    }

    private func setStatus(_ s: String) {
        guard s != status else { return }
        status = s
        NSLog("AirPodsBridge status: \(s)")
        broadcast(statusJSON())
    }

    private func startMotion() {
        if CMHeadphoneMotionManager.authorizationStatus() == .denied {
            setStatus("denied")
            return
        }
        guard motion.isDeviceMotionAvailable else {
            setStatus("unavailable")
            return
        }
        motion.startDeviceMotionUpdates(to: .main) { [weak self] data, error in
            guard let self else { return }
            if let error {
                if CMHeadphoneMotionManager.authorizationStatus() == .denied {
                    self.setStatus("denied")
                } else {
                    self.setStatus("error: \(error.localizedDescription)")
                }
                return
            }
            guard let data else { return }
            if self.status != "connected" { self.setStatus("connected") }
            let a = data.attitude
            let q = a.quaternion
            // Project the user acceleration onto "up" (gravity points down).
            let g = data.gravity
            let ua = data.userAcceleration
            let gLen = max(1e-6, sqrt(g.x * g.x + g.y * g.y + g.z * g.z))
            let up = -(ua.x * g.x + ua.y * g.y + ua.z * g.z) / gLen
            let json = String(
                format:
                    "{\"type\":\"motion\",\"pitch\":%.5f,\"roll\":%.5f,\"yaw\":%.5f,\"qx\":%.5f,\"qy\":%.5f,\"qz\":%.5f,\"qw\":%.5f,\"up\":%.4f}",
                a.pitch, a.roll, a.yaw, q.x, q.y, q.z, q.w, up
            )
            self.broadcast(json)
        }
    }

    func headphoneMotionManagerDidConnect(_ manager: CMHeadphoneMotionManager) {
        setStatus("connected")
    }

    func headphoneMotionManagerDidDisconnect(_ manager: CMHeadphoneMotionManager) {
        setStatus("disconnected")
    }
}

let bridge = Bridge()
bridge.start()
RunLoop.main.run()
