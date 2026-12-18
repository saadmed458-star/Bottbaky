const { Telegraf, Markup } = require('telegraf');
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

const sessions = new Map();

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

function cleanupSessionFiles(id) {
  try {
    const files = fs.readdirSync(tmpDir).filter((f) => f.startsWith(`${id}.`));
    for (const file of files) {
      fs.unlinkSync(path.join(tmpDir, file));
    }
  } catch (_) {}
}

bot.start((ctx) =>
  ctx.reply('أرسل رابط فيديو من TikTok أو Instagram أو Facebook لتحميله بجودته الأصلية.')
);

bot.on('text', async (ctx) => {
  const url = ctx.message.text.trim();
  if (!isSupportedUrl(url)) return;

  const waitMsg = await ctx.reply('⏰ يرجى الانتظار، يتم فحص الرابط...');

  try {
    const rawInfo = await runYtdlp(['--dump-single-json', '--no-warnings', url]);
    const info = JSON.parse(rawInfo);
    const id = `${ctx.from.id}_${Date.now()}`;

    sessions.set(id, { url, title: info.title || 'video' });

    await ctx.telegram.editMessageText(
      ctx.chat.id,
      waitMsg.message_id,
      null,
      `🎬 ${info.title || 'فيديو جاهز'}`,
      Markup.inlineKeyboard([
        [Markup.button.callback('تحميل بالجودة الأصلية 📹', `dl:${id}`)],
      ])
    );
  } catch (e) {
    await ctx.telegram.editMessageText(
      ctx.chat.id,
      waitMsg.message_id,
      null,
      '❌ تعذر قراءة الرابط (قد يكون خاصاً أو يتطلب صلاحيات).'
    );
  }
});

bot.action(/^dl:(.+)$/, async (ctx) => {
  const id = ctx.match[1];
  const session = sessions.get(id);
  if (!session) return ctx.answerCbQuery('انتهت الجلسة، أرسل الرابط مجدداً.');

  await ctx.answerCbQuery('جاري التحميل...');
  const statusMsg = await ctx.reply('⏳ جاري سحب الفيديو بالجودة الأصلية...');
  const outTemplate = path.join(tmpDir, `${id}.%(ext)s`);

  try {
    await runYtdlp([
      '-f', 'best[ext=mp4]/best',
      '--no-playlist',
      '-o', outTemplate,
      session.url,
    ]);

    const files = fs.readdirSync(tmpDir).filter((f) => f.startsWith(`${id}.`));
    if (!files.length) throw new Error('No file downloaded');

    const outFile = path.join(tmpDir, files[0]);
    await ctx.replyWithVideo({ source: outFile }, { caption: session.title });

    cleanupSessionFiles(id);
    sessions.delete(id);

    await ctx.telegram.deleteMessage(ctx.chat.id, statusMsg.message_id).catch(() => {});
  } catch (e) {
    cleanupSessionFiles(id);
    await ctx.telegram.editMessageText(
      ctx.chat.id,
      statusMsg.message_id,
      null,
      '❌ فشل التحميل أو حجم الملف أكبر من حد البوت.'
    );
  }
});

// خادم HTTP صغير لإبقاء Render Web Service حياً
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
