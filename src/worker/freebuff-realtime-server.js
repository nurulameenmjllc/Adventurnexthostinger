// Import only from server-side Worker code. Authentication and room membership
// must be checked before calling createRealtimeTicket or publishRealtime.
// Node hosts (Hostinger) have no Durable Object. publishRealtime falls back to
// the in-process hub (env.REALTIME_HUB) so carpool and RSVP notices still
// reach open pages there. Tickets stay Cloudflare-only; the polling routes in
// routes/realtime.ts serve Node hosts.
function hub(env) {
  if (!env.REALTIME) throw new Error('Enable realtime in the Sites deploy manifest and configure the local REALTIME binding.');
  return env.REALTIME.get(env.REALTIME.idFromName('hub'));
}
async function call(env, path, body) {
  const response = await hub(env).fetch(new Request('https://realtime' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }));
  if (!response.ok) throw new Error('Realtime request failed (' + response.status + ').');
  return response;
}
export async function createRealtimeTicket(env, { room, userId, origin, publish = false, presence = false }) {
  return (await call(env, '/ticket', { room, userId, origin, publish, presence })).json();
}
export async function publishRealtime(env, { room, event, data }) {
  if (!env.REALTIME) {
    env.REALTIME_HUB?.publish(room, event, data);
    return;
  }
  await call(env, '/publish', { room, event, data });
}
