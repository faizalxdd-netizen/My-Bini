// ================================================
// Bot My Bini - TAHAP 1: tes suara
// Perintah:
//   !join  -> bot masuk ke voice channel kamu + bunyi "tiiit" 3 detik
//   !leave -> bot keluar dari voice channel
// ================================================

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { Client, GatewayIntentBits, Events } = require('discord.js');
const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  entersState,
  VoiceConnectionStatus,
  getVoiceConnection,
  generateDependencyReport,
} = require('@discordjs/voice');

const PREFIX = '!';
const TOKEN = process.env.DISCORD_TOKEN;

if (!TOKEN) {
  console.error('DISCORD_TOKEN belum diisi. Isi di Railway > Variables.');
  process.exit(1);
}

// Laporan library suara (muncul di log Railway, berguna untuk cek error)
console.log(generateDependencyReport());

// Bikin file nada tes 3 detik (tanpa perlu upload file audio)
function buatNadaTes() {
  const sampleRate = 48000;
  const detik = 3;
  const jumlah = sampleRate * detik;
  const data = Buffer.alloc(jumlah * 2);

  for (let i = 0; i < jumlah; i++) {
    const t = i / sampleRate;
    const fade = Math.min(1, t / 0.05, (detik - t) / 0.05);
    const nilai = Math.sin(2 * Math.PI * 440 * t) * 0.3 * fade;
    data.writeInt16LE(Math.round(nilai * 32767), i * 2);
  }

  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);

  const file = path.join(os.tmpdir(), 'nada-tes.wav');
  fs.writeFileSync(file, Buffer.concat([header, data]));
  return file;
}

const FILE_NADA_TES = buatNadaTes();

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

client.once(Events.ClientReady, (c) => {
  console.log(`Bot online sebagai ${c.user.tag}`);
});

client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot || !message.guild) return;
  if (!message.content.startsWith(PREFIX)) return;

  const perintah = message.content
    .slice(PREFIX.length)
    .trim()
    .split(/\s+/)[0]
    .toLowerCase();

  if (perintah === 'join') {
    const voiceChannel = message.member?.voice?.channel;
    if (!voiceChannel) {
      return message.reply('Masuk dulu ke voice channel, baru ketik !join ya.');
    }

    // Kalau bot sudah ada di voice, putuskan dulu supaya bersih
    getVoiceConnection(message.guild.id)?.destroy();

    const connection = joinVoiceChannel({
      channelId: voiceChannel.id,
      guildId: message.guild.id,
      adapterCreator: message.guild.voiceAdapterCreator,
      selfDeaf: false, // jangan di-deaf, nanti bot perlu mendengar suaramu
    });

    try {
      await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
    } catch (err) {
      console.error('Gagal tersambung ke voice:', err);
      connection.destroy();
      return message.reply('Gagal masuk voice channel. Cek log di Railway ya.');
    }

    const player = createAudioPlayer();
    player.on('error', (e) => console.error('Error player:', e));
    connection.subscribe(player);
    player.play(createAudioResource(FILE_NADA_TES));

    return message.reply(
      'Sudah masuk! Kalau kamu dengar bunyi "tiiit" 3 detik, berarti suara berhasil.'
    );
  }

  if (perintah === 'leave') {
    const connection = getVoiceConnection(message.guild.id);
    if (!connection) return message.reply('Aku lagi tidak ada di voice channel.');
    connection.destroy();
    return message.reply('Oke, aku keluar ya.');
  }
});

client.on(Events.Error, (e) => console.error('Error client:', e));
process.on('unhandledRejection', (e) => console.error('Unhandled rejection:', e));

client.login(TOKEN);
