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
      const rooms = new Map<string, Set<WebSocket>>()

      server.httpServer.on('upgrade', (req, socket, head) => {
        if (!req.url?.startsWith('/ws-relay')) return
        const url = new URL(req.url, 'http://localhost')
        const room = (url.searchParams.get('room') || 'LOBBY').toUpperCase()
        wss.handleUpgrade(req, socket, head, (ws) => {
          let set = rooms.get(room)
          if (!set) {
            set = new Set()
            rooms.set(room, set)
          }
          set.add(ws)

          ws.on('message', (data) => {
            const text = data.toString()
            const peers = rooms.get(room)
            if (!peers) return
            for (const client of peers) {
              if (client !== ws && client.readyState === WebSocket.OPEN) {
                client.send(text)
              }
            }
          })

          ws.on('close', () => {
            const peers = rooms.get(room)
            if (!peers) return
            peers.delete(ws)
            if (peers.size === 0) rooms.delete(room)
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
