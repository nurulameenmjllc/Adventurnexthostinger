// No tickets are persisted. Every reconnect reauthorizes through your app API.
//
// Two transports share this surface:
// - WebSocket (Cloudflare / Freebuff Sites): ticket carries websocketUrl.
// - Long poll (plain Node hosts such as Hostinger): ticket carries
//   transport:"poll". The helper then loops GET /api/realtime/poll and hands
//   each buffered message to onMessage as { type: event, data, ... }.
// Hostinger refuses inbound WebSockets, so the poll path is the live one there.
//
// Polling rules (one long request at a time, never overlapping):
// - One active poll per room in this tab: a new connection for a room closes
//   the previous one for that room first.
// - The request is cancelled when the tab is hidden, the page is left, or the
//   caller calls close(). It resumes when the tab is visible again.
// - A failed poll backs off exponentially with jitter, and the status moves
//   back to "connected" on recovery so the page can say so.
// - The wait is 25 seconds or less, matching the server's own cap.

// One connection per room per tab. Keyed by room, holds the latest instance.
const activeByRoom = new Map();

export function connectRealtime({ ticketUrl = '/api/realtime/ticket', room, onMessage = () => {}, onStatus = () => {}, websocketUrl = (url) => url }) {
  const endpoint = new URL(ticketUrl, window.location.href);
  if (endpoint.origin !== window.location.origin) throw new Error('The realtime ticket endpoint must be same-origin.');
  let socket, timer, renewal, pollController, pending, stopped = false, retry = 0;
  let wakeWait = null;
  const activePolls = new Map();
  const listeners = [];
  const members = new Map(), encoder = new TextEncoder();
  const roomName = typeof room !== 'undefined' ? room : undefined;

  const instance = { close };

  function on(target, event, fn, options) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(event, fn, options);
    listeners.push(() => {
      try { target.removeEventListener(event, fn, options); } catch { /* ignore */ }
    });
  }

  function backoffDelay(attempt) {
    return Math.min(30_000, 500 * 2 ** Math.min(attempt, 6)) * (0.5 + Math.random());
  }

  // A sleep that close() can end at once, so a closed component never waits
  // out a backoff timer.
  function wait(ms) {
    return new Promise((resolve) => {
      const done = () => {
        if (timer === id) timer = undefined;
        if (wakeWait === done) wakeWait = null;
        resolve();
      };
      const id = setTimeout(done, ms);
      wakeWait = done;
      timer = id;
    });
  }

  // Claim the room for this tab: any older connection on the same room closes
  // first, so two polls never run for one room.
  function claimRoom() {
    const previous = activeByRoom.get(roomName);
    if (previous && previous !== instance) {
      try { previous.close(); } catch { /* ignore */ }
    }
    activeByRoom.set(roomName, instance);
  }
  function releaseRoom() {
    if (activeByRoom.get(roomName) === instance) activeByRoom.delete(roomName);
  }

  const send = (message) => {
    if (socket?.readyState !== WebSocket.OPEN || socket.bufferedAmount > 64 * 1024) return false;
    try {
      if (message.type === 'presence' && encoder.encode(JSON.stringify(message.data)).length > 1024) return false;
      const payload = JSON.stringify(message);
      if (encoder.encode(payload).length > 16 * 1024) return false;
      socket.send(payload); return true;
    } catch { return false; }
  };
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
    const delay = backoffDelay(retry++);
    timer = setTimeout(() => { timer = undefined; open(); }, delay);
  };

  // Long-poll loop for Node hosts. seq tracks the room cursor; onMessage
  // receives the same { type, data } shape the WebSocket path delivers.
  async function pollLoop(pollUrl, initialSeq, pollRoom) {
    const url = new URL(pollUrl, window.location.href);
    let seq = initialSeq;
    let visible = typeof document === 'undefined' || document.visibilityState !== 'hidden';
    let left = false;
    let wakeLifecycle = null;
    const resumeWait = () => new Promise((resolve) => { wakeLifecycle = resolve; });
    const wake = () => {
      const run = wakeLifecycle;
      wakeLifecycle = null;
      if (run) run();
    };
    const onVisibility = () => {
      const next = document.visibilityState !== 'hidden';
      if (next === visible) return;
      visible = next;
      if (!visible) {
        // Cancel the in-flight request while the tab is hidden.
        try { pollController?.abort(); } catch { /* ignore */ }
      } else {
        wake();
      }
    };
    on(document, 'visibilitychange', onVisibility);
    on(document, 'pagehide', () => {
      left = true;
      try { pollController?.abort(); } catch { /* ignore */ }
    });
    on(document, 'pageshow', () => {
      if (!left) return;
      left = false;
      wake();
    });
    on(window, 'online', () => { wake(); });

    onStatus('connected');
    while (!stopped) {
      if (!visible || left) {
        await resumeWait();
        if (stopped) break;
      }
      const controller = new AbortController();
      pollController = controller;
      activePolls.set(pollRoom, controller);
      let keepLoop = true;
      // After a failure, the long poll can stay open for up to 25s once the
      // server accepts it, so its 200 is not a timely recovery signal (a proxy
      // may hold the headers until the body). A quick check of the health
      // endpoint answers at once when the app is reachable again.
      if (retry > 0) {
        try {
          const probe = await fetch(new URL('/api/health', endpoint), { cache: 'no-store', signal: controller.signal });
          if (probe.ok && !stopped) {
            onStatus('connected');
            retry = 0;
          }
        } catch { /* stay in the reconnecting state; the poll below decides */ }
      }
      if (stopped) return;
      try {
        const query = new URLSearchParams({ room: pollRoom, since: String(seq), wait: '25000' });
        const response = await fetch(`${url.pathname}?${query}`, { credentials: 'same-origin', cache: 'no-store', signal: controller.signal });
        if (stopped) return;
        if (response.status === 401 || response.status === 403 || response.status === 503) {
          stopped = true; releaseRoom(); onStatus(response.status === 503 ? 'unavailable' : 'unauthorized'); return;
        }
        if (!response.ok) throw new Error('Poll request failed.');
        // A 200 means the server accepted the long poll, so the link is back.
        // Report it now instead of after the poll returns (up to 25s later).
        if (retry > 0) onStatus('connected');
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
        if (!visible || left || controller.signal.aborted) {
          // Paused by the tab or the page leaving: resume without backoff.
          keepLoop = false;
        } else {
          onStatus('disconnected');
          await wait(backoffDelay(retry++));
        }
      } finally {
        if (pollController === controller) pollController = undefined;
        if (activePolls.get(pollRoom) === controller) activePolls.delete(pollRoom);
      }
      if (!keepLoop) continue;
    }
    activePolls.delete(pollRoom);
    releaseRoom();
  }

  async function open(roomArg) {
    const targetRoom = roomArg || roomName;
    if (stopped || pending) return;
    claimRoom();
    onStatus('connecting');
    const controller = new AbortController(); pending = controller;
    const timeout = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await fetch(endpoint, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ room: targetRoom }), signal: controller.signal });
      if (stopped) return;
      if (response.status === 401 || response.status === 403 || response.status === 503) { stopped = true; releaseRoom(); onStatus(response.status === 503 ? 'unavailable' : 'unauthorized'); return; }
      if (!response.ok) throw new Error('Ticket request failed.');
      const ticket = await response.json();
      if (stopped) return;
      if (ticket.transport === 'poll') {
        pending = undefined;
        void pollLoop(ticket.pollUrl || '/api/realtime/poll', Number(ticket.seq ?? 0), targetRoom);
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

  function close() {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer); timer = undefined;
    if (wakeWait) { const run = wakeWait; wakeWait = null; run(); }
    try { pending?.abort(); } catch { /* ignore */ }
    try { pollController?.abort(); } catch { /* ignore */ }
    activePolls.forEach((ctrl) => { try { if (!ctrl.aborted) ctrl.abort(); } catch { /* ignore */ } });
    activePolls.clear();
    for (const remove of listeners.splice(0)) remove();
    retire(socket);
    releaseRoom();
    onStatus('closed');
  }

  open();
  return {
    broadcast(event, data) { return send({ type: 'broadcast', event, data }); },
    presence(data) { return send({ type: 'presence', data }); },
    close,
  };
}
