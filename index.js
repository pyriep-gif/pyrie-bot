const express = require('express');
const app = express();
const PORT = process.env.PORT || 3000;
app.get('/', (req, res) => res.send('Pyrie AntiLink is running'));
app.listen(PORT, () => console.log('Web on ' + PORT));

const { default: makeWASocket, useMultiFileAuthState, DisconnectReason } = require('@whiskeysockets/baileys');
const pino = require('pino');

const PHONE_NUMBER = '263775295231';
let warnings = {};

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState('auth');
  const sock = makeWASocket({
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false
  });

  sock.ev.on('creds.update', saveCreds);

  if (!state.creds.registered) {
    setTimeout(async () => {
      try {
        const code = await sock.requestPairingCode(PHONE_NUMBER);
        console.log('YOUR PAIRING CODE: ' + code);
      } catch (e) { console.log('Pairing error', e); }
    }, 3000);
  }

  sock.ev.on('connection.update', (u) => {
    const { connection, lastDisconnect } = u;
    if (connection === 'open') console.log('Pyrie Connected!');
    if (connection === 'close') {
      const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
      if (shouldReconnect) start();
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
  });
}
start();