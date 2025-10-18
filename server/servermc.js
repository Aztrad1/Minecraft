const mc = require('minecraft-protocol');
require('dotenv').config();
const { Rcon } = require('rcon-client');

const LISTEN_HOST = process.env.HOST || '0.0.0.0';
const LISTEN_PORT = parseInt(process.env.PORT, 10) || 25565;
const BACKEND_HOST = process.env.BACKEND_HOST || '127.0.0.1';
const BACKEND_PORT = parseInt(process.env.BACKEND_PORT, 10) || 25566;
const VERSION = process.env.VERSION || '1.20.2';
const ONLINE_MODE = (process.env.ONLINE_MODE === 'true') || false;

const RCON_PORT = parseInt(process.env.RCON_PORT, 10) || 25575;
const RCON_PASS = process.env.RCON_PASS || '';

const server = mc.createServer({
  host: LISTEN_HOST,
  port: LISTEN_PORT,
  version: VERSION,
  'online-mode': ONLINE_MODE
});

console.log(`Proxy escuchando ${LISTEN_HOST}:${LISTEN_PORT} -> backend ${BACKEND_HOST}:${BACKEND_PORT} (versión ${VERSION})`);

// conectar RCON (reintenta si falla)
let rconClient = null;
async function ensureRcon() {
  if (rconClient && rconClient.socket && rconClient.socket.writable) return rconClient;
  try {
    rconClient = await Rcon.connect({
      host: BACKEND_HOST,
      port: RCON_PORT,
      password: RCON_PASS
    });
    console.log('✅ RCON conectado');
    rconClient.on('end', () => { console.log('RCON desconectado'); rconClient = null; });
    return rconClient;
  } catch (e) {
    console.error('No se pudo conectar a RCON:', e && (e.stack || e.message || e));
    rconClient = null;
    return null;
  }
}

// --- funciones utilitarias para administrar jugador ---
async function safeOpAndGrant(username) {
  const r = await ensureRcon();
  if (!r) return;
  try {
    // dar OP
    await r.send(`op ${username}`);
    console.log(`✅ OP otorgado a ${username}`);
  } catch (e) {
    console.error('Error op:', e && (e.stack || e.message || e));
  }
  try {
    // otorgar todos los advancements
    await r.send(`advancement grant ${username} everything`);
    console.log(`✅ Advancements otorgados a ${username}`);
  } catch (e) {
    console.error('Error granting advancements:', e && (e.stack || e.message || e));
  }
  try {
    // opcional: desactivar notificaciones de avances
    await r.send(`gamerule announceAdvancements false`);
  } catch (e) { /* ignore */ }
}

// --------------------------------------------------
function safeComponent() { return { text: '' }; }
function deepSanitize(val) {
  if (val === null || val === undefined) return safeComponent();
  if (typeof val === 'string') {
    if (val === '()' || val === '[]') return safeComponent();
    try { const parsed = JSON.parse(val); const s = deepSanitize(parsed); return typeof s === 'object' ? s : { text: String(s) }; }
    catch (e) { return val; }
  }
  if (Array.isArray(val)) { if (val.length === 0) return [ safeComponent() ]; return val.map(item => deepSanitize(item)); }
  if (typeof val === 'object') { const out = Array.isArray(val) ? [] : {}; for (const k of Object.keys(val)) { try { out[k] = deepSanitize(val[k]); } catch (e) { out[k] = safeComponent(); } } return out; }
  return val;
}

server.on('login', (client) => {
  console.log(`✅ Cliente conectado: ${client.username} (${client.socket.remoteAddress})`);

  // intentar op + grant en segundo plano (no bloqueante)
  safeOpAndGrant(client.username).catch(err => console.error('safeOpAndGrant err', err));

  const backend = mc.createClient({
    host: BACKEND_HOST,
    port: BACKEND_PORT,
    username: client.username,
    version: VERSION,
    auth: ONLINE_MODE ? 'mojang' : 'offline'
  });

  client.on('packet', (data, meta) => {
    try { backend.write(meta.name, data); }
    catch (e) { console.error('Forward C->B error', meta && meta.name, e && (e.stack || e.message || e)); }
  });

  backend.on('packet', (data, meta) => {
    try {
      if (meta && (meta.name === 'system_chat' || meta.name === 'chat' || meta.name === 'player_chat' || meta.name === 'game_message' || meta.name === 'disconnect')) {
        console.log(`B->C ${meta.name} RAW:`, JSON.stringify(data));
        const sanitized = deepSanitize(data);
        console.log(`B->C ${meta.name} SANITIZED:`, JSON.stringify(sanitized));
        client.write(meta.name, sanitized);
        return;
      }
      const safeData = deepSanitize(data);
      client.write(meta.name, safeData);
    } catch (e) {
      console.error('Forward B->C error', meta && meta.name, e && (e.stack || e.message || e));
    }
  });

  client.on('end', () => { console.log(`❌ Cliente desconectado: ${client.username}`); try { backend.end(); } catch (e) {} });
  backend.on('end', () => { try { client.end(); } catch (e) {} });

  client.on('error', (err) => { console.error('Client error:', err && (err.stack || err.message || err)); try { backend.end(); } catch (e) {} });
  backend.on('error', (err) => { console.error('Backend error:', err && (err.stack || err.message || err)); try { client.end(); } catch (e) {} });
});

server.on('error', (err) => console.error('Server error:', err && (err.stack || err.message || err)));