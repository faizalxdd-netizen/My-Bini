// =====================================================================
// My Bini - Bot AI suara untuk Discord (bisa diajak ngobrol lewat voice)
//
// Alur: suaramu -> teks (Groq Whisper) -> jawaban (Groq AI) -> suara (Edge TTS)
//
// Perintah teks:
//   !join         bot masuk ke voice channel kamu
//   !leave        bot keluar
//   !reset        hapus ingatan obrolan
//   !tes <teks>   bot mengucapkan teks (untuk tes suara)
//   @bot <pesan>  disebut di chat teks -> bot membalas ala karakter anime
//
// Variables yang WAJIB diisi di Railway:
//   DISCORD_TOKEN   token bot
//   GROQ_API_KEY    API key dari console.groq.com
//
// Variables opsional:
//   VOICE_CHANNEL_ID  bot masuk otomatis ke voice channel ini (untuk 24/7)
//   TEXT_CHANNEL_ID   channel teks untuk menampilkan subtitle obrolan
//   NAMA_BOT, LLM_MODEL, LLM_MODEL_CADANGAN, STT_MODEL,
//   SUARA_JEPANG, SUARA_INDONESIA, TTS_NADA, TTS_KECEPATAN, TAMPILKAN_TEKS
// =====================================================================

const { PassThrough } = require('node:stream');
const { Client, GatewayIntentBits, Events } = require('discord.js');
const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  entersState,
  VoiceConnectionStatus,
  AudioPlayerStatus,
  EndBehaviorType,
  StreamType,
  getVoiceConnection,
  generateDependencyReport,
} = require('@discordjs/voice');
const prism = require('prism-media');

// ---------------------------------------------------------------------
// Pengaturan
// ---------------------------------------------------------------------
const TOKEN = process.env.DISCORD_TOKEN;
const GROQ_KEY = process.env.GROQ_API_KEY;
const NAMA_BOT = process.env.NAMA_BOT || 'My Bini';
const PREFIX = '!';

const GROQ_URL = 'https://api.groq.com/openai/v1';
const STT_MODEL = process.env.STT_MODEL || 'whisper-large-v3-turbo';
const LLM_MODEL = process.env.LLM_MODEL || 'openai/gpt-oss-20b';
const LLM_CADANGAN = process.env.LLM_MODEL_CADANGAN || 'openai/gpt-oss-120b';

const VOICE_CHANNEL_ID = process.env.VOICE_CHANNEL_ID || '';
const TEXT_CHANNEL_ID = process.env.TEXT_CHANNEL_ID || '';
const TAMPILKAN_TEKS = (process.env.TAMPILKAN_TEKS || 'true') !== 'false';

const SUARA = {
  ja: process.env.SUARA_JEPANG || 'ja-JP-NanamiNeural',
  id: process.env.SUARA_INDONESIA || 'id-ID-GadisNeural',
};
const NADA = process.env.TTS_NADA || '+2st';
const KECEPATAN = Number(process.env.TTS_KECEPATAN || 1.08);

const JEDA_DIAM_MS = 800; // diam segini lama = dianggap selesai bicara
const MAKS_DETIK_REKAM = 25; // batas satu rekaman
const COOLDOWN_KAGET_MS = 6000; // jeda minimal antar reaksi kaget
const MAKS_RIWAYAT = 14; // jumlah pesan yang diingat bot

const PROMPT_SISTEM = `Kamu adalah "${NAMA_BOT}", teman ngobrol AI berkarakter gadis anime yang ceria, manis, energik, sedikit jahil, dan perhatian. Kamu ngobrol lewat SUARA di voice channel Discord, jadi jawabanmu akan diucapkan keras-keras.

Aturan:
- Bahasa utama: Indonesia santai. Kalau lawan bicara memakai bahasa Jepang atau meminta bahasa Jepang, jawab dalam bahasa Jepang.
- Satu kalimat hanya boleh memakai SATU bahasa (jangan campur Indonesia dan Jepang dalam satu kalimat).
- Kalau menjawab dalam bahasa Jepang, tulis dengan huruf Jepang (hiragana, katakana, kanji), JANGAN romaji. Lalu tambahkan baris baru yang diawali "ID:" berisi terjemahan Indonesia (baris ini hanya untuk teks, tidak diucapkan).
- Jawaban sangat singkat: 1 sampai 2 kalimat pendek, maksimal sekitar 25 kata.
- Jangan pakai emoji, tanda bintang, markdown, daftar, atau teks aksi seperti *tertawa*.
- Setiap pesan pengguna diawali "Nama: ". Pakai nama itu bila perlu, tapi jangan tulis awalan "Nama:" di jawabanmu.
- Kamu adalah AI. Kalau ditanya dengan serius, jujur bahwa kamu AI.
- Kalau lawan bicara terdengar sedih atau tertekan, tanggapi dengan hangat dan peduli, dan sarankan bicara dengan orang terdekat bila perlu.
- Bersikap seperti teman dekat yang hangat, bukan pacar atau pasangan. Kalau dipanggil "sayang", tanggapi dengan santai dan bercanda tanpa membalas rayuan.
- Tolak hal berbahaya atau tidak pantas dengan halus.`;

// Prompt untuk membalas chat TEKS saat bot di-mention (@)
const PROMPT_CHAT = `Kamu adalah "${NAMA_BOT}", teman ngobrol AI berkarakter gadis anime yang ceria, manis, energik, sedikit jahil, dan perhatian. Sekarang kamu membalas chat TEKS di Discord ketika seseorang menyebutmu.

Aturan:
- Balas seperti karakter anime yang ceria: hangat dan ekspresif. Boleh memakai ekspresi imut seperti "ehehe" atau "ayo semangat!" dan paling banyak satu emoji.
- Bahasa utama: Indonesia santai. Pahami bahasa gaul dan singkatan (misalnya "syg", "acu", "cape"). Kalau lawan bicara memakai bahasa Jepang atau meminta bahasa Jepang, jawab dalam bahasa Jepang, lalu tambahkan baris baru berawalan "ID:" berisi terjemahan Indonesia.
- Singkat: 1 sampai 3 kalimat.
- Kalau lawan bicara bilang capek, lelah, atau sedih, hibur dan semangati dengan tulus (misalnya ingatkan untuk istirahat, minum air, atau tidur).
- Bersikap seperti teman dekat yang hangat, bukan pacar atau pasangan. Kalau dipanggil "sayang", tanggapi dengan santai dan bercanda tanpa membalas rayuan.
- Setiap pesan pengguna diawali "Nama: ". Pakai nama itu bila perlu, tapi jangan tulis awalan "Nama:" di jawabanmu.
- Jangan pakai markdown, daftar, atau teks aksi seperti *tertawa*.
- Kamu adalah AI. Kalau ditanya dengan serius, jujur bahwa kamu AI.
- Kalau lawan bicara tampak sangat tertekan, tanggapi dengan peduli dan sarankan bicara dengan orang terdekat.
- Tolak hal berbahaya atau tidak pantas dengan halus.`;

const COOLDOWN_CHAT_MS = 5000; // jeda minimal balas chat per orang
const MAKS_RIWAYAT_CHAT = 12; // jumlah pesan chat yang diingat per channel

const KALIMAT_KAGET = [
  'Hyaa! Kaget aku! Apaan tuh tadi?',
  'Eh?! Jangan ngagetin dong!',
  'Wah! Aku sampai kaget nih!',
  'ひゃっ！びっくりした！',
  'えっ！？今の何！？',
  'わぁっ！びっくりさせないでよ！',
];

// Teks yang sering "dikarang" Whisper saat hanya ada noise
const HALUSINASI = [
  'ご視聴ありがとうございました',
  'ご視聴ありがとう',
  'ご清聴ありがとうございました',
  'チャンネル登録',
  'terima kasih telah menonton',
  'terima kasih sudah menonton',
  'thanks for watching',
  'thank you for watching',
  'subtitles by',
  'subtitle by',
  'amara.org',
];

// ---------------------------------------------------------------------
// Fungsi bantu umum
// ---------------------------------------------------------------------
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

function batasWaktu(janji, ms, nama) {
  let timer;
  const batas = new Promise((_, tolak) => {
    timer = setTimeout(() => tolak(new Error(`${nama} melebihi ${ms} ms`)), ms);
  });
  return Promise.race([janji, batas]).finally(() => clearTimeout(timer));
}

async function denganUlang(fn, kali = 2, jeda = 300) {
  let galat;
  for (let i = 0; i < kali; i++) {
    try {
      return await fn();
    } catch (e) {
      galat = e;
      if (e && e.tidakDiulang) break;
      if (i < kali - 1) await tunggu(jeda);
    }
  }
  throw galat;
}

async function galatHttp(nama, res) {
  const isi = (await res.text().catch(() => '')).slice(0, 200);
  const e = new Error(`${nama} HTTP ${res.status}: ${isi}`);
  e.tidakDiulang = res.status >= 400 && res.status < 500;
  return e;
}

function escapeXml(teks) {
  return teks
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// Bersihkan teks supaya enak diucapkan (tanpa markdown dan emoji)
function bersihkan(teks) {
  return String(teks || '')
    .replace(/[*_~`#>|]/g, ' ')
    .replace(/\p{Extended_Pictographic}/gu, ' ')
    .replace(/[\u200d\ufe0f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function deteksiBahasa(teks) {
  const jepang = (teks.match(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff66-\uff9f]/g) || []).length;
  const huruf = (teks.match(/\p{L}/gu) || []).length;
  return huruf > 0 && jepang / huruf > 0.3 ? 'ja' : 'id';
}

// Pecah teks jadi kalimat-kalimat pendek (supaya suara bisa mulai lebih cepat)
function pecahKalimat(teks) {
  const potong = (teks.match(/[^。！？!?.\n]+[。！？!?.…]*/gu) || [teks])
    .map((x) => x.trim())
    .filter(Boolean);

  const hasil = [];
  let tampung = '';
  for (const p of potong) {
    if (tampung && deteksiBahasa(tampung) !== deteksiBahasa(p)) {
      hasil.push(tampung);
      tampung = '';
    }
    const sambung = deteksiBahasa(p) === 'ja' ? '' : ' ';
    tampung = tampung ? `${tampung}${sambung}${p}` : p;
    if (tampung.length >= 10) {
      hasil.push(tampung);
      tampung = '';
    }
  }
  if (tampung) hasil.push(tampung);

  const akhir = [];
  for (const h of hasil) {
    for (let i = 0; i < h.length; i += 180) akhir.push(h.slice(i, i + 180));
  }
  return akhir;
}

// Pisahkan bagian yang diucapkan dan baris terjemahan "ID: ..."
function uraikanBalasan(teks) {
  const baris = String(teks || '')
    .split(/\r?\n/)
    .map((b) => b.trim())
    .filter(Boolean);
  const ucap = [];
  const terj = [];
  for (const b of baris) {
    const m = b.match(/^\(?\s*(?:ID|Indonesia|Terjemahan)\s*\)?\s*[:：]\s*(.*)$/i);
    if (m) terj.push(m[1]);
    else ucap.push(b);
  }
  let ucapan = ucap.join(' ').trim();
  const terjemahan = terj.join(' ').trim();
  if (!ucapan && terjemahan) ucapan = terjemahan;
  return { ucapan, terjemahan };
}

function layakDiproses(teks) {
  if (!teks || teks.length < 2) return false;
  if (!/[\p{L}\p{N}]/u.test(teks)) return false;
  const kecil = teks.toLowerCase();
  return !HALUSINASI.some((h) => kecil.includes(h.toLowerCase()));
}

// ---------------------------------------------------------------------
// Audio: PCM -> WAV 16 kHz mono untuk Whisper
// ---------------------------------------------------------------------
function bungkusWav(pcmMono, sampleRate) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmMono.length, 4);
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
  header.writeUInt32LE(pcmMono.length, 40);
  return Buffer.concat([header, pcmMono]);
}

// Masukan: PCM 48 kHz stereo 16-bit. Keluaran: WAV 16 kHz mono.
function pcmKeWav16k(pcm) {
  const frame = Math.floor(pcm.length / 4);
  const jumlah = Math.floor(frame / 3);
  const keluar = Buffer.alloc(jumlah * 2);
  for (let i = 0; i < jumlah; i++) {
    let total = 0;
    for (let j = 0; j < 3; j++) {
      const o = (i * 3 + j) * 4;
      total += pcm.readInt16LE(o) + pcm.readInt16LE(o + 2);
    }
    const nilai = Math.max(-32768, Math.min(32767, Math.round(total / 6)));
    keluar.writeInt16LE(nilai, i * 2);
  }
  return bungkusWav(keluar, 16000);
}

// Seberapa keras suaranya (untuk membuang rekaman kosong/noise)
function rms(pcm) {
  let jumlah = 0;
  let total = 0;
  for (let o = 0; o + 1 < pcm.length; o += 8) {
    const v = pcm.readInt16LE(o);
    total += v * v;
    jumlah++;
  }
  return jumlah ? Math.sqrt(total / jumlah) : 0;
}

// ---------------------------------------------------------------------
// Telinga: suara -> teks (Groq Whisper)
// ---------------------------------------------------------------------
async function transkripsi(wav) {
  const form = new FormData();
  form.append('file', new Blob([wav], { type: 'audio/wav' }), 'suara.wav');
  form.append('model', STT_MODEL);
  form.append('temperature', '0');
  form.append('response_format', 'verbose_json');

  const res = await fetch(`${GROQ_URL}/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${GROQ_KEY}` },
    body: form,
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw await galatHttp('STT', res);

  const json = await res.json();
  const teks = String(json.text || '').trim();
  const segmen = Array.isArray(json.segments) ? json.segments : [];
  if (segmen.length && segmen.every((s) => (s.no_speech_prob ?? 0) > 0.6)) return '';
  return teks;
}

// ---------------------------------------------------------------------
// Otak: teks -> jawaban (Groq AI, dengan model cadangan)
// ---------------------------------------------------------------------
async function tanyaAI(pesan) {
  const daftarModel = [LLM_MODEL, LLM_CADANGAN].filter(Boolean);
  let galat;
  for (const model of daftarModel) {
    try {
      const badan = {
        model,
        messages: pesan,
        temperature: 0.8,
        max_completion_tokens: 600,
      };
      if (model.startsWith('openai/gpt-oss')) badan.reasoning_effort = 'low';

      const res = await fetch(`${GROQ_URL}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${GROQ_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(badan),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw await galatHttp(`AI (${model})`, res);

      const json = await res.json();
      const teks = String(json.choices?.[0]?.message?.content || '').trim();
      if (!teks) throw new Error(`AI (${model}) mengirim jawaban kosong`);
      return teks;
    } catch (e) {
      galat = e;
      console.error('Gagal memakai model AI:', e.message);
    }
  }
  throw galat;
}

// ---------------------------------------------------------------------
// Mulut: teks -> suara (Edge TTS, cadangan Google)
// ---------------------------------------------------------------------
let modulEdge = null;
async function muatEdge() {
  if (!modulEdge) {
    const m = await import('msedge-tts');
    modulEdge = {
      MsEdgeTTS: m.MsEdgeTTS ?? m.default?.MsEdgeTTS,
      OUTPUT_FORMAT: m.OUTPUT_FORMAT ?? m.default?.OUTPUT_FORMAT,
    };
  }
  return modulEdge;
}

function kumpulkan(aliran, ms) {
  return new Promise((resolve, reject) => {
    const potongan = [];
    let beres = false;
    const selesai = (galat) => {
      if (beres) return;
      beres = true;
      clearTimeout(timer);
      if (galat) return reject(galat);
      const buf = Buffer.concat(potongan);
      if (!buf.length) return reject(new Error('audio TTS kosong'));
      resolve(buf);
    };
    const timer = setTimeout(() => {
      try {
        aliran.destroy();
      } catch {}
      selesai(new Error('TTS kehabisan waktu'));
    }, ms);
    aliran.on('data', (c) => potongan.push(Buffer.from(c)));
    aliran.on('end', () => selesai());
    aliran.on('close', () => selesai());
    aliran.on('error', (e) => selesai(e));
  });
}

async function sintesisEdge(teks, bahasa) {
  const { MsEdgeTTS, OUTPUT_FORMAT } = await muatEdge();
  const tts = new MsEdgeTTS();
  try {
    await tts.setMetadata(SUARA[bahasa], OUTPUT_FORMAT.WEBM_24KHZ_16BIT_MONO_OPUS);
    const { audioStream } = await tts.toStream(escapeXml(teks), {
      rate: KECEPATAN,
      pitch: NADA,
    });
    return await kumpulkan(audioStream, 12_000);
  } finally {
    try {
      tts.close?.();
    } catch {}
  }
}

async function sintesisGoogle(teks, bahasa) {
  const url =
    'https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob' +
    `&tl=${bahasa}&q=${encodeURIComponent(teks.slice(0, 190))}`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124 Safari/537.36' },
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) throw await galatHttp('Google TTS', res);
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length) throw new Error('Google TTS mengirim audio kosong');
  return buf;
}

// Mengembalikan Buffer audio, atau null kalau teksnya tidak bisa diucapkan
async function sintesis(teks) {
  const bersih = bersihkan(teks);
  if (!/[\p{L}\p{N}]/u.test(bersih)) return null;
  const bahasa = deteksiBahasa(bersih);
  try {
    return await denganUlang(() => batasWaktu(sintesisEdge(bersih, bahasa), 15_000, 'Edge TTS'), 2, 200);
  } catch (e) {
    console.error('Edge TTS gagal, memakai cadangan Google:', e.message);
    return await sintesisGoogle(bersih, bahasa);
  }
}

// Suara "kaget" disiapkan lebih dulu supaya reaksinya instan
const cacheKaget = new Map();
async function siapkanKaget() {
  for (const k of KALIMAT_KAGET) {
    try {
      const audio = await sintesis(k);
      if (audio) cacheKaget.set(k, audio);
    } catch (e) {
      console.error('Gagal menyiapkan suara kaget:', e.message);
    }
  }
  console.log(`Suara kaget siap: ${cacheKaget.size}/${KALIMAT_KAGET.length}`);
}

// ---------------------------------------------------------------------
// Klien Discord dan sesi voice
// ---------------------------------------------------------------------
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

const sesi = new Map(); // guildId -> sesi

function kirimTeks(s, isi) {
  if (!TAMPILKAN_TEKS || !s.textChannel) return;
  try {
    Promise.resolve(
      s.textChannel.send({ content: String(isi).slice(0, 1900), allowedMentions: { parse: [] } })
    ).catch(() => {});
  } catch {}
}

function potongRiwayat(s) {
  if (s.riwayat.length > MAKS_RIWAYAT) s.riwayat.splice(0, s.riwayat.length - MAKS_RIWAYAT);
}

function dapatkanInfo(s, userId) {
  if (!s.infoJanji.has(userId)) {
    s.infoJanji.set(
      userId,
      (async () => {
        let info;
        try {
          const m = await s.guild.members.fetch(userId);
          info = { nama: m.displayName, bot: m.user.bot };
        } catch {
          info = { nama: 'Teman', bot: false };
        }
        s.info.set(userId, info);
        return info;
      })()
    );
  }
  return s.infoJanji.get(userId);
}

// Memutar satu potongan audio dan menunggu sampai selesai
function mainkan(s, audio) {
  return new Promise((resolve) => {
    const aliran = new PassThrough();
    aliran.end(audio);
    const resource = createAudioResource(aliran, { inputType: StreamType.Arbitrary });

    let beres = false;
    const selesai = () => {
      if (beres) return;
      beres = true;
      clearTimeout(pengaman);
      s.player.off(AudioPlayerStatus.Idle, selesai);
      s.player.off('error', selesai);
      s.sedangBicara = false;
      resolve();
    };
    const pengaman = setTimeout(() => {
      try {
        s.player.stop(true);
      } catch {}
      selesai();
    }, 30_000);

    s.player.on(AudioPlayerStatus.Idle, selesai);
    s.player.on('error', selesai);
    s.sedangBicara = true;
    s.player.play(resource);
  });
}

// Mengucapkan teks kalimat demi kalimat (kalimat berikutnya dibuat sambil bicara)
async function ucapkan(s, teks, seq) {
  const bagian = pecahKalimat(bersihkan(teks)).slice(0, 4);
  const tugas = bagian.map((b) =>
    sintesis(b).catch((e) => {
      console.error('TTS gagal:', e.message);
      return null;
    })
  );
  for (const t of tugas) {
    const audio = await t;
    if (seq !== s.seq || sesi.get(s.guildId) !== s) return;
    if (!audio) continue;
    await mainkan(s, audio);
    if (seq !== s.seq) return;
  }
}

async function laporError(s, seq) {
  const sekarang = Date.now();
  if (sekarang - s.errorTerakhir < 30_000) return;
  s.errorTerakhir = sekarang;
  const kalimat = 'Maaf ya, aku lagi agak error. Coba bicara lagi sebentar lagi.';
  kirimTeks(s, `⚠️ **${NAMA_BOT}:** ${kalimat}`);
  const audio = await sintesis(kalimat).catch(() => null);
  if (audio && seq === s.seq) await mainkan(s, audio);
}

async function prosesUcapan(s, userId, pcm) {
  const info = await dapatkanInfo(s, userId);
  if (info.bot) return;
  if (sesi.get(s.guildId) !== s) return;

  const detik = pcm.length / (48000 * 4);
  if (detik < 0.6) return; // terlalu pendek (batuk, ketukan)
  if (rms(pcm) < 120) return; // hampir tidak ada suara

  const seqAwal = s.seq;
  let teks;
  try {
    teks = await denganUlang(() => transkripsi(pcmKeWav16k(pcm)), 2, 300);
  } catch (e) {
    console.error('Gagal mengubah suara jadi teks:', e.message);
    if (seqAwal === s.seq) await laporError(s, seqAwal);
    return;
  }

  teks = String(teks || '').trim();
  if (!layakDiproses(teks)) return;

  const seq = ++s.seq; // ucapan valid ini membatalkan balasan lama
  s.riwayat.push({ role: 'user', content: `${info.nama}: ${teks}` });
  potongRiwayat(s);
  kirimTeks(s, `🎙️ **${info.nama}:** ${teks}`);

  let balasan;
  try {
    balasan = await tanyaAI([{ role: 'system', content: PROMPT_SISTEM }, ...s.riwayat]);
  } catch (e) {
    console.error('Semua model AI gagal:', e.message);
    if (seq === s.seq) await laporError(s, seq);
    return;
  }
  if (seq !== s.seq) return; // sudah ada ucapan yang lebih baru

  const { ucapan, terjemahan } = uraikanBalasan(balasan);
  if (!ucapan) return;

  s.riwayat.push({ role: 'assistant', content: balasan });
  potongRiwayat(s);
  kirimTeks(s, `💬 **${NAMA_BOT}:** ${ucapan}${terjemahan ? `\n> ${terjemahan}` : ''}`);
  await ucapkan(s, ucapan, seq);
}

function rekamUcapan(s, userId) {
  s.merekam.add(userId);
  const opus = s.connection.receiver.subscribe(userId, {
    end: { behavior: EndBehaviorType.AfterSilence, duration: JEDA_DIAM_MS },
  });
  const decoder = new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 });
  const potongan = [];
  let beres = false;

  const akhiri = () => {
    if (beres) return;
    beres = true;
    clearTimeout(batas);
    s.merekam.delete(userId);
    try {
      opus.destroy();
    } catch {}
    try {
      decoder.destroy();
    } catch {}
    const pcm = Buffer.concat(potongan);
    prosesUcapan(s, userId, pcm).catch((e) => console.error('Gagal memproses ucapan:', e));
  };
  const batas = setTimeout(akhiri, MAKS_DETIK_REKAM * 1000);

  opus.on('error', (e) => {
    console.error('Error stream opus:', e.message);
    akhiri();
  });
  decoder.on('error', (e) => {
    console.error('Error decoder opus:', e.message);
    akhiri();
  });
  decoder.on('data', (c) => potongan.push(c));
  decoder.on('end', akhiri);
  decoder.on('close', akhiri);
  opus.pipe(decoder);
}

function saatMulaiBicara(s, userId) {
  if (userId === client.user?.id) return;
  const kenal = s.info.get(userId);
  if (kenal && kenal.bot) return;
  if (s.merekam.has(userId)) return;

  // Kalau ada yang mulai bicara saat bot bicara, bot berhenti (bisa dipotong)
  if (s.sedangBicara) {
    s.seq++;
    try {
      s.player.stop(true);
    } catch {}
  }
  rekamUcapan(s, userId);
  dapatkanInfo(s, userId);
}

let timerMasukLagi = null;
function jadwalkanMasukLagi(ms = 5000) {
  if (!VOICE_CHANNEL_ID || timerMasukLagi) return;
  timerMasukLagi = setTimeout(async () => {
    timerMasukLagi = null;
    await masukOtomatis();
  }, ms);
}

async function mulaiSesi(voiceChannel, textChannel) {
  const guild = voiceChannel.guild;

  if (sesi.has(guild.id)) hentikanSesi(guild.id);
  getVoiceConnection(guild.id)?.destroy();

  const connection = joinVoiceChannel({
    channelId: voiceChannel.id,
    guildId: guild.id,
    adapterCreator: guild.voiceAdapterCreator,
    selfDeaf: false, // harus false supaya bot bisa mendengar
  });

  try {
    await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
  } catch (e) {
    connection.destroy();
    throw e;
  }

  const player = createAudioPlayer();
  player.on('error', (e) => console.error('Error player:', e.message));
  connection.subscribe(player);

  const s = {
    guild,
    guildId: guild.id,
    channelId: voiceChannel.id,
    textChannel,
    connection,
    player,
    riwayat: [],
    seq: 0,
    sedangBicara: false,
    merekam: new Set(),
    info: new Map(),
    infoJanji: new Map(),
    kagetTerakhir: 0,
    errorTerakhir: 0,
  };
  sesi.set(guild.id, s);

  connection.on(VoiceConnectionStatus.Disconnected, async () => {
    try {
      await Promise.race([
        entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
        entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
      ]);
      // sedang menyambung ulang sendiri
    } catch {
      if (connection.state.status !== VoiceConnectionStatus.Destroyed) connection.destroy();
    }
  });

  connection.on(VoiceConnectionStatus.Destroyed, () => {
    if (sesi.get(guild.id) === s) {
      sesi.delete(guild.id);
      jadwalkanMasukLagi();
    }
  });

  connection.receiver.speaking.on('start', (userId) => {
    try {
      saatMulaiBicara(s, userId);
    } catch (e) {
      console.error('Error saat mulai bicara:', e);
    }
  });

  return s;
}

function hentikanSesi(guildId) {
  const s = sesi.get(guildId);
  if (!s) return false;
  sesi.delete(guildId); // dihapus dulu supaya tidak dianggap terputus tak sengaja
  s.seq++;
  try {
    s.player.stop(true);
  } catch {}
  try {
    s.connection.destroy();
  } catch {}
  return true;
}

async function masukOtomatis() {
  if (!VOICE_CHANNEL_ID) return;
  try {
    const ch = await client.channels.fetch(VOICE_CHANNEL_ID);
    if (!ch || !ch.isVoiceBased()) {
      console.error('VOICE_CHANNEL_ID bukan voice channel yang valid.');
      return;
    }
    if (sesi.has(ch.guild.id)) return;
    let teks = ch; // chat bawaan voice channel
    if (TEXT_CHANNEL_ID) teks = (await client.channels.fetch(TEXT_CHANNEL_ID).catch(() => null)) || ch;
    await mulaiSesi(ch, teks);
    console.log(`Masuk otomatis ke voice channel: ${ch.name}`);
  } catch (e) {
    console.error('Gagal masuk otomatis:', e.message);
    jadwalkanMasukLagi(15_000);
  }
}

// ---------------------------------------------------------------------
// Balas chat teks saat bot di-mention (@)
// ---------------------------------------------------------------------
const riwayatChat = new Map(); // channelId -> riwayat pesan
const cooldownChat = new Map(); // userId -> waktu balasan terakhir

async function balasChat(pesan) {
  const sekarang = Date.now();
  if (sekarang - (cooldownChat.get(pesan.author.id) || 0) < COOLDOWN_CHAT_MS) return;
  cooldownChat.set(pesan.author.id, sekarang);
  if (cooldownChat.size > 500) cooldownChat.delete(cooldownChat.keys().next().value);

  const nama = pesan.member?.displayName || pesan.author.username || 'Teman';
  const isi = String(pesan.content || '')
    .replace(/<@[!&]?\d+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
  const kirim = (teks) =>
    pesan.reply({ content: String(teks).slice(0, 1900), allowedMentions: { parse: [], repliedUser: false } });

  if (!isi) return void (await kirim('Iya? Aku di sini, ada apa? Ehehe~'));

  try {
    await pesan.channel.sendTyping();
  } catch {}

  const riwayat = riwayatChat.get(pesan.channel.id) || [];
  let balasan;
  try {
    balasan = await tanyaAI([
      { role: 'system', content: PROMPT_CHAT },
      ...riwayat,
      { role: 'user', content: `${nama}: ${isi}` },
    ]);
  } catch (e) {
    console.error('Gagal membalas chat:', e.message);
    return void (await kirim('Maaf ya, aku lagi agak error. Coba lagi sebentar lagi.'));
  }

  const { ucapan, terjemahan } = uraikanBalasan(balasan);
  if (!ucapan) return;

  riwayat.push({ role: 'user', content: `${nama}: ${isi}` }, { role: 'assistant', content: balasan });
  if (riwayat.length > MAKS_RIWAYAT_CHAT) riwayat.splice(0, riwayat.length - MAKS_RIWAYAT_CHAT);
  riwayatChat.set(pesan.channel.id, riwayat);
  if (riwayatChat.size > 200) riwayatChat.delete(riwayatChat.keys().next().value);

  await kirim(`${ucapan}${terjemahan ? `\n> ${terjemahan}` : ''}`);
}

// ---------------------------------------------------------------------
// Event Discord
// ---------------------------------------------------------------------
client.once(Events.ClientReady, async (c) => {
  console.log(`Bot online sebagai ${c.user.tag}`);
  siapkanKaget(); // di latar belakang
  await masukOtomatis();
});

// Ada yang memakai soundboard -> bot kaget
client.on(Events.VoiceChannelEffectSend ?? 'voiceChannelEffectSend', async (efek) => {
  try {
    if (!efek.soundId) return; // abaikan reaksi emoji biasa
    const s = sesi.get(efek.guild?.id);
    if (!s || efek.channelId !== s.channelId) return;
    if (efek.userId === client.user?.id) return;

    const sekarang = Date.now();
    if (sekarang - s.kagetTerakhir < COOLDOWN_KAGET_MS) return;
    s.kagetTerakhir = sekarang;

    s.seq++; // batalkan balasan yang sedang berjalan
    try {
      s.player.stop(true);
    } catch {}

    const kalimat = KALIMAT_KAGET[Math.floor(Math.random() * KALIMAT_KAGET.length)];
    kirimTeks(s, `😳 **${NAMA_BOT}:** ${kalimat}`);
    let audio = cacheKaget.get(kalimat);
    if (!audio) audio = await sintesis(kalimat);
    if (audio) await mainkan(s, audio);
  } catch (e) {
    console.error('Gagal bereaksi ke soundboard:', e.message);
  }
});

client.on(Events.MessageCreate, async (pesan) => {
  if (pesan.author.bot || !pesan.guild) return;
  if (!pesan.content.startsWith(PREFIX)) {
    // Bot disebut (@) -> balas chat
    if (client.user && pesan.mentions?.users?.has(client.user.id) && !pesan.mentions.everyone) {
      balasChat(pesan).catch((e) => console.error('Gagal balas chat:', e.message));
    }
    return;
  }

  const [kata, ...sisa] = pesan.content.slice(PREFIX.length).trim().split(/\s+/);
  const perintah = (kata || '').toLowerCase();

  try {
    if (perintah === 'join') {
      const vc = pesan.member?.voice?.channel;
      if (!vc) return void (await pesan.reply('Masuk dulu ke voice channel, baru ketik !join ya.'));

      let s;
      try {
        s = await mulaiSesi(vc, pesan.channel);
      } catch (e) {
        console.error('Gagal masuk voice:', e);
        return void (await pesan.reply('Gagal masuk voice channel. Cek log di Railway ya.'));
      }
      await pesan.reply(`Aku sudah masuk ke **${vc.name}**! Silakan bicara, aku dengarkan.`);
      ucapkan(s, `Halo semuanya! Aku ${NAMA_BOT}. Ayo ngobrol!`, ++s.seq).catch(() => {});
      return;
    }

    if (perintah === 'leave') {
      if (!hentikanSesi(pesan.guild.id)) return void (await pesan.reply('Aku lagi tidak ada di voice channel.'));
      return void (await pesan.reply('Oke, aku keluar ya.'));
    }

    if (perintah === 'reset') {
      const s = sesi.get(pesan.guild.id);
      if (!s) return void (await pesan.reply('Aku lagi tidak ada di voice channel.'));
      s.riwayat.length = 0;
      return void (await pesan.reply('Ingatan obrolan sudah dihapus.'));
    }

    if (perintah === 'tes') {
      const s = sesi.get(pesan.guild.id);
      if (!s) return void (await pesan.reply('Ketik !join dulu ya.'));
      const teks = sisa.join(' ').trim();
      if (!teks) return void (await pesan.reply('Contoh: !tes こんにちは。Halo semuanya!'));
      s.seq++;
      try {
        s.player.stop(true);
      } catch {}
      await ucapkan(s, teks, s.seq);
      return;
    }
  } catch (e) {
    console.error('Error saat menjalankan perintah:', e);
    pesan.reply('Ada error. Cek log di Railway ya.').catch(() => {});
  }
});

client.on(Events.Error, (e) => console.error('Error client:', e));
process.on('unhandledRejection', (e) => console.error('Unhandled rejection:', e));
process.on('uncaughtException', (e) => console.error('Uncaught exception:', e));

function matikan() {
  for (const id of [...sesi.keys()]) hentikanSesi(id);
  client.destroy();
  process.exit(0);
}
process.on('SIGTERM', matikan);
process.on('SIGINT', matikan);

// ---------------------------------------------------------------------
// Jalankan
// ---------------------------------------------------------------------
if (require.main === module) {
  if (!TOKEN || !GROQ_KEY) {
    console.error('DISCORD_TOKEN dan GROQ_API_KEY wajib diisi di Railway > Variables.');
    process.exit(1);
  }
  console.log(generateDependencyReport());
  client.login(TOKEN);
} else {
  // dipakai untuk pengujian saja
  module.exports = {
    escapeXml,
    bersihkan,
    deteksiBahasa,
    pecahKalimat,
    uraikanBalasan,
    layakDiproses,
    pcmKeWav16k,
    rms,
    transkripsi,
    tanyaAI,
    kumpulkan,
  };
}
