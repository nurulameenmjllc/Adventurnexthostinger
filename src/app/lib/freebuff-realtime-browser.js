// No tickets are persisted. Every reconnect reauthorizes through your app API.
//
// Two transports share this surface:
// - WebSocket (Cloudflare / Freebuff Sites): ticket carries websocketUrl.
// - Long poll (plain Node hosts such as Hostinger): ticket carries
//   transport:"poll". The helper then loops GET /api/realtime/poll and hands
//   each buffered message to onMessage as { type: event, data, ... }.
// Hostinger refuses inbound WebSockets, so the poll path is the live one there.
export function connectRealtime({ ticketUrl = '/api/realtime/ticket', room, onMessage = () => {}, onStatus = () => {}, websocketUrl = (url) => url }) {
  const endpoint = new URL(ticketUrl, window.location.href);
  if (endpoint.origin !== window.location.origin) throw new Error('The realtime ticket endpoint must be same-origin.');
  let socket, timer, renewal, pollController, stopped = false, retry = 0, pending;
  // Track active poll loops to prevent duplicates: room -> AbortController
  let activePolls = new Map();
  const members = new Map(), encoder = new TextEncoder();
  function send(message) {
    if (socket?.readyState !== WebSocket.OPEN || socket.bufferedAmount > 64 * 1024) return false;
    try {
      if (message.type === 'presence' && encoder.encode(JSON.stringify(message.data)).length > 1024) return false;
      const payload = JSON.stringify(message);
      if (encoder.encode(payload).length > 16 * 1024) return false;
      socket.send(payload); return true;
    } catch { return false; }
  }
  const retire = (connection) => {
    clearTimeout(renewal); renewal = undefined;
    if (!connection) return;
    connection.onmessage = connection.onclose = connection.onerror = null;
    if (socket === connection) socket = undefined;
    try { connection.close(1000, 'Authorization renewal'); } catch {}
  };
  const schedule = () => {
    clearTimeout(timer);
    if (stopped) return;
    const delay = Math.min(30_000, 500 * 2 ** Math.min(retry++, 6)) * (0.5 + Math.random());
    timer = setTimeout(() => { timer = undefined; open(); }, delay);
  };

  // Long-poll loop for Node hosts. seq tracks the room cursor; onMessage
  // receives the same { type, data } shape the WebSocket path delivers.
  async function pollLoop(pollUrl, seq, room) {
    const url = new URL(pollUrl, window.location.href);
    onStatus('connected');
    activePolls.set(room, new AbortController());
    while (!stopped) {
      const controller = new AbortController();
      pollController = controller;
      try {
        const query = new URLSearchParams({ room, since: String(seq), wait: '25000' });
        const response = await fetch(`${url.pathname}?${query}`, { credentials: 'same-origin', cache: 'no-store', signal: controller.signal });
        if (stopped) return;
        if (response.status === 401 || response.status === 403 || response.status === 503) {
          stopped = true; onStatus(response.status === 503 ? 'unavailable' : 'unauthorized'); return;
        }
        if (!response.ok) throw new Error('Poll request failed.');
        const body = await response.json();
        if (stopped) return;
        if (Number.isFinite(body.seq)) seq = body.seq;
        for (const message of body.messages ?? []) {
          if (stopped) return;
          onMessage({ type: message.type, room: message.room, event: message.event, data: message.data });
        }
        retry = 0;
      } catch {
        if (stopped) return;
        onStatus('disconnected');
        await new Promise((resolve) => setTimeout(resolve, Math.min(30_000, 500 * 2 ** Math.min(retry++, 6)) * (0.5 + Math.random())));
      } finally {
        if (pollController === controller) pollController = undefined;
        // Remove from active tracking when poll loop ends
        activePolls.delete(room);
      }
    }
  }

  async function open(roomArg) {
    const room = roomArg || (typeof room !== 'undefined' ? room : undefined);
    if (stopped || pending) return;
    // Prevent duplicate poll loops for the same room
    if (activePolls.has(room)) {
      const existing = activePolls.get(room);
      if (!existing.aborted) return;
      activePolls.delete(room);
    }
    onStatus('connecting');
    const controller = new AbortController(); pending = controller;
    const timeout = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await fetch(endpoint, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ room }), signal: controller.signal });
      if (stopped) return;
      if (response.status === 401 || response.status === 403 || response.status === 503) { stopped = true; onStatus(response.status === 503 ? 'unavailable' : 'unauthorized'); return; }
      if (!response.ok) throw new Error('Ticket request failed.');
      const ticket = await response.json();
      if (stopped) return;
      if (ticket.transport === 'poll') {
        pending = undefined;
        void pollLoop(ticket.pollUrl || '/api/realtime/poll', Number(ticket.seq ?? 0), room);
        return;
      }
      const connection = new WebSocket(websocketUrl(ticket.websocketUrl));
      socket = connection;
      connection.onmessage = ({ data }) => {
        if (stopped || socket !== connection) return;
        let message; try { message = JSON.parse(data); } catch { return; }
        if (message.type === 'ready') {
          retry = 0; members.clear(); clearTimeout(renewal);
          const expiresInMs = Number.isFinite(message.expiresInMs) ? Math.max(1_000, Math.min(300_000, message.expiresInMs)) : 300_000;
          // Renew shortly before expiry, even if the server's Close handshake
          // lingers. One browser timer replaces heartbeats and server timers.
          const delay = Math.max(250, expiresInMs - 500 - Math.random() * 500);
          renewal = setTimeout(() => {
            if (stopped || socket !== connection) return;
            retire(connection); open();
          }, delay);
          onStatus('connected');
        }
        if (message.type === 'presence') { members.clear(); for (const member of message.members) members.set(member.connectionId, member); }
        if (message.type === 'presence_update') {
          members.set(message.member.connectionId, message.member);
          onMessage({ type: 'presence', members: [...members.values()] }); return;
        }
        onMessage(message);
      };
      connection.onclose = () => {
        if (stopped || socket !== connection) return;
        retire(connection); onStatus('disconnected'); schedule();
      };
      connection.onerror = () => {
        if (stopped || socket !== connection) return;
        retire(connection); onStatus('disconnected'); schedule();
      };
    } catch { if (!stopped) { onStatus('disconnected'); schedule(); } }
    finally { clearTimeout(timeout); if (pending === controller) pending = undefined; }
  }
  open();
  return {
    broadcast(event, data) { return send({ type: 'broadcast', event, data }); },
    presence(data) { return send({ type: 'presence', data }); },
    close() { stopped = true; clearTimeout(timer); pending?.abort(); pollController?.abort(); activePolls.forEach((ctrl) => { if (!ctrl.aborted) ctrl.abort(); }); activePolls.clear(); retire(socket); onStatus('closed'); },
  };
}
