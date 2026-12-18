const { Telegraf } = require('telegraf');
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const http = require('http');

const token = process.env.BOT_TOKEN;
if (!token) {
  console.error('BOT_TOKEN is missing in environment variables.');
  process.exit(1);
}

const bot = new Telegraf(token);
const tmpDir = path.join(__dirname, 'tmp');
if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });

const runYtdlp = (args) =>
  new Promise((resolve, reject) => {
    execFile('yt-dlp', args, { maxBuffer: 1024 * 1024 * 20 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr || err.message));
      resolve(stdout);
    });
  });

function isSupportedUrl(url) {
  return /(tiktok\.com|vm\.tiktok\.com|instagram\.com|facebook\.com|fb\.watch)/i.test(url);
}

function cleanupFiles(prefix) {
  try {
    const files = fs.readdirSync(tmpDir).filter((f) => f.startsWith(`${prefix}.`));
    for (const file of files) {
      fs.unlinkSync(path.join(tmpDir, file));
    }
  } catch (_) {}
}

bot.start((ctx) =>
  ctx.reply('أرسل رابط فيديو من TikTok أو Instagram أو Facebook وسأرسله لك مباشرة بجودته الأصلية.')
);

bot.on('text', async (ctx) => {
  const url = ctx.message.text.trim();
  if (!isSupportedUrl(url)) return;

  const id = `${ctx.from.id}_${Date.now()}`;
  const statusMsg = await ctx.reply('⏳ جاري التحميل وإرسال الفيديو...');
  const outTemplate = path.join(tmpDir, `${id}.%(ext)s`);

  try {
    const rawInfo = await runYtdlp(['--dump-single-json', '--no-warnings', '--no-playlist', url]);
    const info = JSON.parse(rawInfo);

    await runYtdlp([
      '-f', 'best[ext=mp4]/best',
      '--no-playlist',
      '-o', outTemplate,
      url,
    ]);

    const files = fs.readdirSync(tmpDir).filter((f) => f.startsWith(`${id}.`));
    if (!files.length) throw new Error('No file downloaded');

    const outFile = path.join(tmpDir, files[0]);
    await ctx.replyWithVideo({ source: outFile }, { caption: info.title || '🎬' });

    cleanupFiles(id);
    await ctx.telegram.deleteMessage(ctx.chat.id, statusMsg.message_id).catch(() => {});
  } catch (e) {
    cleanupFiles(id);
    await ctx.telegram.editMessageText(
      ctx.chat.id,
      statusMsg.message_id,
      null,
      '❌ تعذر تحميل الفيديو (قد يكون خاصاً أو حجمه أكبر من حد تيلجرام).'
    );
  }
});

const port = process.env.PORT || 10000;
http
  .createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('OK');
  })
  .listen(port, () => console.log(`Health server listening on ${port}`));

bot.launch();

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
