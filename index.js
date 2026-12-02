const express = require('express');
const app = express();
const PORT = process.env.PORT || 3000;
app.get('/', (req, res) => res.send('Pyrie AntiLink is running'));
app.listen(PORT, () => console.log('Web on ' + PORT));

const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');
const pino = require('pino');

const PHONE_NUMBER = '263775295231';
let warnings = {};
let pairingRequested = false;

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState('auth');
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    browser: ['Pyrie Bot', 'Chrome', '1.0.0'],
    syncFullHistory: false,
    markOnlineOnConnect: false,
    connectTimeoutMs: 60000,
    keepAliveIntervalMs: 10000,
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (u) => {
    const { connection, lastDisconnect } = u;

    if (connection === 'open') {
      console.log('Pyrie Connected!');
      pairingRequested = false;
    }

    if (connection === 'connecting' && !state.creds.registered && !pairingRequested) {
      pairingRequested = true;
      setTimeout(async () => {
        try {
          const code = await sock.requestPairingCode(PHONE_NUMBER);
          console.log('==========================');
          console.log('YOUR PAIRING CODE: ' + code);
          console.log('ENTER NOW - EXPIRES IN 20 SECONDS');
          console.log('==========================');
        } catch (e) {
          console.log('Pairing error:', e.message);
          pairingRequested = false;
        }
      }, 8000);
    }

    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      console.log('Connection closed, code:', code);
      if (code !== DisconnectReason.loggedOut) {
        console.log('Reconnecting in 5s...');
        setTimeout(() => start(), 5000);
      } else {
        console.log('Logged out - delete auth and redeploy');
      }
    }
  });

  sock.ev.on('messages.upsert', async ({ messages }) => {
    const msg = messages[0];
    if (!msg.message || msg.key.fromMe) return;
    const from = msg.key.remoteJid;
    const isGroup = from.endsWith('@g.us');
    if (!isGroup) return;

    const text = msg.message.conversation || msg.message.extendedTextMessage?.text || msg.message.imageMessage?.caption || '';
    if (!text) return;

    const hasLink = /https?:\/\/|www\.|t\.me\/|wa\.me\/|instagram\.com|youtube\.com|tiktok\.com|bit\.ly/i.test(text);
    if (!hasLink) return;

    try {
      const metadata = await sock.groupMetadata(from);
      const sender = msg.key.participant;
      const isSenderAdmin = metadata.participants.find(p => p.id === sender)?.admin;
      if (isSenderAdmin) return;

      const botId = sock.user.id.split(':')[0] + '@s.whatsapp.net';
      const isBotAdmin = metadata.participants.find(p => p.id === botId)?.admin;
      if (!isBotAdmin) return;

      await sock.sendMessage(from, { delete: msg.key });

      const key = from + '_' + sender;
      warnings[key] = (warnings[key] || 0) + 1;

      if (warnings[key] === 1) {
        await sock.sendMessage(from, { text: `⚠️ @${sender.split('@')[0]} Links are not allowed here! First warning. Next link = removal.`, mentions: [sender] });
      } else {
        await sock.sendMessage(from, { text: `🚫 @${sender.split('@')[0]} removed for sending links.`, mentions: [sender] });
        await sock.groupParticipantsUpdate(from, [sender], 'remove');
        delete warnings[key];
      }
    } catch (e) {
      console.log('AntiLink error:', e.message);
    }
  });
}
start();