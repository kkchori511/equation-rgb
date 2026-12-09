import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { WebSocketServer, WebSocket } from 'ws'

/**
 * Dev/LAN WebSocket relay plugin so multiple devices on the same school Wi-Fi
 * can play real-time multiplayer even before configuring Supabase cloud keys.
 */
function lanRelayPlugin(): Plugin {
  return {
    name: 'equation-rgb-lan-relay',
    configureServer(server) {
      if (!server.httpServer) return
      const wss = new WebSocketServer({ noServer: true })
      interface RelayPeer {
        ws: WebSocket
        role: 'host' | 'client'
        clientId: string
      }
      interface RelayRoom {
        host: WebSocket | null
        peers: Map<WebSocket, RelayPeer>
        presence: Record<string, { online: boolean; ts: number }>
      }
      const rooms = new Map<string, RelayRoom>()

      const sendPresenceToHost = (roomState: RelayRoom) => {
        if (!roomState.host || roomState.host.readyState !== WebSocket.OPEN) return
        roomState.host.send(
          JSON.stringify({
            type: 'presence_sync',
            senderId: '__relay__',
            payload: roomState.presence,
            ts: Date.now(),
          }),
        )
      }

      server.httpServer.on('upgrade', (req, socket, head) => {
        if (!req.url?.startsWith('/ws-relay')) return
        const url = new URL(req.url, 'http://localhost')
        const room = (url.searchParams.get('room') || 'LOBBY').toUpperCase()
        const role = url.searchParams.get('role') === 'host' ? 'host' : 'client'
        const clientId = url.searchParams.get('clientId') || ''

        wss.handleUpgrade(req, socket, head, (ws) => {
          let roomState = rooms.get(room)
          if (!roomState) {
            roomState = { host: null, peers: new Map(), presence: {} }
            rooms.set(room, roomState)
          }

          const peer: RelayPeer = { ws, role, clientId }
          roomState.peers.set(ws, peer)
          if (role === 'host') {
            roomState.host = ws
          }
          if (clientId) {
            roomState.presence[clientId] = { online: true, ts: Date.now() }
          }
          sendPresenceToHost(roomState)

          ws.on('message', (data) => {
            const text = data.toString()
            const currentRoom = rooms.get(room)
            if (!currentRoom) return

            let parsedType = ''
            let parsedTargetId = ''
            try {
              const parsed = JSON.parse(text) as { type?: string; targetId?: string }
              parsedType = typeof parsed?.type === 'string' ? parsed.type : ''
              parsedTargetId = typeof parsed?.targetId === 'string' ? parsed.targetId : ''
            } catch {
              return
            }

            if (parsedType === 'state_sync') {
              // Only host publishes authoritative room state to clients
              if (currentRoom.host !== ws) return
              for (const other of currentRoom.peers.keys()) {
                if (other !== ws && other.readyState === WebSocket.OPEN) {
                  other.send(text)
                }
              }
            } else if (
              parsedType === 'private_result' ||
              parsedType === 'private_opponent' ||
              parsedType === 'clock_pong'
            ) {
              // Host-to-single-client private delivery (never broadcast to other participants!)
              if (currentRoom.host !== ws || !parsedTargetId) return
              for (const [other, info] of currentRoom.peers.entries()) {
                if (
                  other !== ws &&
                  info.clientId === parsedTargetId &&
                  other.readyState === WebSocket.OPEN
                ) {
                  other.send(text)
                }
              }
            } else {
              // Route client actions (submit_guess, submit_craft, join_request, clock_ping, etc.) EXCLUSIVELY to host
              if (
                currentRoom.host &&
                currentRoom.host !== ws &&
                currentRoom.host.readyState === WebSocket.OPEN
              ) {
                currentRoom.host.send(text)
              }
            }
          })

          ws.on('close', () => {
            const currentRoom = rooms.get(room)
            if (!currentRoom) return
            const closedPeer = currentRoom.peers.get(ws)
            currentRoom.peers.delete(ws)
            if (currentRoom.host === ws) {
              currentRoom.host = null
            }
            if (closedPeer?.clientId) {
              const stillConnected = Array.from(currentRoom.peers.values()).some(
                (p) => p.clientId === closedPeer.clientId,
              )
              if (!stillConnected) {
                currentRoom.presence[closedPeer.clientId] = { online: false, ts: Date.now() }
                sendPresenceToHost(currentRoom)
              }
            }
            if (currentRoom.peers.size === 0) {
              rooms.delete(room)
            }
          })
        })
      })
    },
  }
}

export default defineConfig({
  base: process.env.GITHUB_ACTIONS ? '/equation-rgb/' : './',
  plugins: [react(), lanRelayPlugin()],
  server: {
    port: 5175,
  },
})
