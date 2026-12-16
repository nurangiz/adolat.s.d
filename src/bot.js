const https = require('https');
const fs = require('fs');
const path = require('path');
const config = require('./config');
const {
  appealsStore,
  usersStore,
  questionsStore,
  notificationsStore,
  botSessionsStore
} = require('./db');

const BOT_TOKEN = config.TELEGRAM_BOT_TOKEN;
const IS_VERCEL = Boolean(process.env.VERCEL);
const ADMIN_CHATS_FILE = IS_VERCEL
  ? path.join('/tmp', 'adolat_data', 'admin_chats.json')
  : path.join(__dirname, '..', 'data', 'admin_chats.json');

function loadAdminChats() {
  try {
    if (fs.existsSync(ADMIN_CHATS_FILE)) {
      const content = fs.readFileSync(ADMIN_CHATS_FILE, 'utf8');
      const list = JSON.parse(content || '[]');
      return new Set(list.map(String));
    }
  } catch (e) {
    console.error('Error loading admin chats:', e.message);
  }
  return new Set();
}

function saveAdminChats(chatIdsSet) {
  try {
    const dir = path.dirname(ADMIN_CHATS_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(ADMIN_CHATS_FILE, JSON.stringify(Array.from(chatIdsSet), null, 2), 'utf8');
  } catch (e) {
    console.error('Error saving admin chats:', e.message);
  }
}

const adminChatIds = loadAdminChats();

function escapeHtml(text) {
  if (!text) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function callTelegram(method, body = {}) {
  return new Promise((resolve) => {
    const payload = JSON.stringify(body);
    const options = {
      hostname: 'api.telegram.org',
      port: 443,
      path: `/bot${BOT_TOKEN}/${method}`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      },
      timeout: 25000
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => data += chunk);
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch {
          resolve({ ok: false, error: 'JSON parse error' });
        }
      });
    });

    req.on('error', (err) => resolve({ ok: false, error: err.message }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, error: 'Request timeout' });
    });

    req.write(payload);
    req.end();
  });
}

async function sendMessage(chatId, text, extra = {}) {
  if (!chatId || String(chatId) === '9086471023') {
    return { ok: false, description: 'Cannot send to bot itself' };
  }
  return await callTelegram('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    ...extra
  });
}

function addAdminChatId(chatId, silent = false) {
  const cid = String(chatId).trim();
  if (!cid || cid === '9086471023') return false;
  adminChatIds.add(cid);
  saveAdminChats(adminChatIds);
  console.log(`[Telegram]: Tasdiqlangan admin ulandi (${cid})`);
  if (!silent) {
    sendMessage(
      cid,
      `🏛 <b>Siz Xovos tumani "Adolat" SDP admin rejimiga muvaffaqiyatli ulandingiz!</b>\n\n` +
      `Sizning Telegram ID: <code>${cid}</code>.\n` +
      `Endi fuqarolar yo‘llagan barcha murojaatlar, huquqiy savollar va bildirishnomalar sizga yuboriladi.`
    );
  }
  return true;
}

function removeAdminChatId(chatId) {
  const cid = String(chatId).trim();
  adminChatIds.delete(cid);
  saveAdminChats(adminChatIds);
}

function getCitizenKeyboard(isAdmin = false) {
  const rows = [
    [{ text: '✍️ Partiyaga murojaat yo‘llash' }, { text: '⚖️ Kodekslar bo‘yicha savol berish' }],
    [{ text: '📂 Mening murojaatlarim' }, { text: 'ℹ️ Partiya haqida va Aloqa' }],
    [{ text: isAdmin ? '👑 Admin boshqaruv menyusi' : '🔐 Admin rejimiga o‘tish' }]
  ];
  return { keyboard: rows, resize_keyboard: true };
}

function getAdminKeyboard() {
  return {
    keyboard: [
      [{ text: '📩 Kelib tushgan murojaatlar' }, { text: '❓ Huquqiy savollar (Q&A)' }],
      [{ text: '💬 Bot foydalanuvchilariga yozish' }, { text: '📊 Tizim statistikasi' }],
      [{ text: '⬅️ Fuqaro menyusiga qaytish' }]
    ],
    resize_keyboard: true
  };
}

function trackBotUser(msg) {
  if (!msg || !msg.chat || !msg.from) return;
  const chatId = String(msg.chat.id);
  const name = [msg.from.first_name, msg.from.last_name].filter(Boolean).join(' ') || msg.from.username || 'Fuqaro';
  const username = msg.from.username || '';
  const existing = botSessionsStore.findById(chatId);
  if (existing) {
    botSessionsStore.update(chatId, {
      name,
      username,
      lastMessage: msg.text ? msg.text.slice(0, 100) : '',
      lastActive: new Date().toISOString()
    });
  } else {
    botSessionsStore.insert({
      id: chatId,
      chatId,
      name,
      username,
      lastMessage: msg.text ? msg.text.slice(0, 100) : '',
      lastActive: new Date().toISOString()
    });
  }
}

async function notifyAdminsNewAppeal(appeal) {
  const message =
    `🚨 <b>YANGI FUQARO MUROJAATI KELIB TUSHDI!</b>\n\n` +
    `🆔 <b>Murojaat raqami:</b> #${escapeHtml(appeal.id)}\n` +
    `👤 <b>Fuqaro:</b> ${escapeHtml(appeal.fullName)}\n` +
    `📞 <b>Aloqa:</b> ${escapeHtml(appeal.phone)}\n` +
    `📌 <b>Mavzu:</b> ${escapeHtml(appeal.subject || 'Umumiy')}\n` +
    `💬 <b>Murojaat matni:</b>\n<i>${escapeHtml(appeal.message)}</i>\n\n` +
    `🌐 <b>Manba:</b> ${appeal.source === 'telegram' ? 'Telegram Bot' : 'Rasmiy Veb-Sayt'}\n` +
    `📅 <b>Vaqt:</b> ${new Date(appeal.createdAt).toLocaleString('uz-UZ')}`;

  const keyboard = {
    inline_keyboard: [
      [
        { text: '✍️ Javob qaytarish', callback_data: `reply_appeal_${appeal.id}` },
        { text: '✅ Qabul qilish', callback_data: `status_accepted_${appeal.id}` }
      ],
      [
        { text: '🔄 Qaytarish', callback_data: `status_returned_${appeal.id}` },
        { text: '🗑 O‘chirish', callback_data: `delete_appeal_${appeal.id}` }
      ]
    ]
  };

  for (const adminId of adminChatIds) {
    await sendMessage(adminId, message, { reply_markup: keyboard });
  }
}

async function notifyAdminsNewQuestion(question) {
  const message =
    `⚖️ <b>YANGI HUQUQIY SAVOL (KODEKSLAR)!</b>\n\n` +
    `🏷 <b>Soha / Kodeks:</b> ${escapeHtml(question.category)}\n` +
    `👤 <b>Kimdan:</b> ${escapeHtml(question.citizenLabel)} (Shaxs sir tutiladi)\n` +
    `❓ <b>Savol:</b> <i>${escapeHtml(question.questionText)}</i>\n\n` +
    `Ushbu savolga Admin paneldan yoki quyidagi tugma orqali rasmiy yashil javob berishingiz mumkin.`;

  const keyboard = {
    inline_keyboard: [
      [
        { text: '✍️ Savolga javob berish', callback_data: `answer_question_${question.id}` },
        { text: '🗑 O‘chirish', callback_data: `delete_question_${question.id}` }
      ]
    ]
  };

  for (const adminId of adminChatIds) {
    await sendMessage(adminId, message, { reply_markup: keyboard });
  }
}

async function notifyAdminsNewsLike(newsItem, user) {
  const userName = user ? (user.fullName || user.username) : 'Anonim fuqaro';
  const message =
    `❤️ <b>YANGILIKKA LIKE BOSILDI!</b>\n\n` +
    `👤 <b>Fuqaro:</b> ${escapeHtml(userName)}\n` +
    `📰 <b>Yangilik:</b> "${escapeHtml(newsItem.title)}"\n` +
    `👍 <b>Jami like'lar:</b> ${newsItem.likesCount} ta\n` +
    `📅 <b>Vaqt:</b> ${new Date().toLocaleTimeString('uz-UZ')}`;

  for (const adminId of adminChatIds) {
    await sendMessage(adminId, message);
  }
}

async function sendReplyToCitizenTelegram(chatId, appeal, replyText) {
  try {
    const header = appeal && appeal.id && appeal.id !== 'admin'
      ? `🏛 <b>Xovos tumani "Adolat" SDP - #${escapeHtml(appeal.id)} murojaatingizga rasmiy javob:</b>\n\n`
      : `🏛 <b>Xovos tumani "Adolat" SDP - Rasmiy xabar:</b>\n\n`;
    const msg =
      header +
      `Hurmatli ${escapeHtml((appeal && appeal.fullName) || 'Fuqaro')},\n` +
      (appeal && appeal.subject && appeal.id !== 'admin'
        ? `Sizning ("<i>${escapeHtml(appeal.subject)}</i>") murojaatingiz partiya mas’ul vakillari tomonidan ko‘rib chiqildi.\n\n`
        : '') +
      `🟢 <b>Rasmiy javob:</b>\n${escapeHtml(replyText)}\n\n` +
      `<i>Adolat va qonun ustuvorligi yo‘lida birgamiz!</i>`;
    return await sendMessage(chatId, msg);
  } catch (err) {
    console.error('Failed to notify citizen via Telegram:', err.message);
    return { ok: false, error: err.message };
  }
}

async function sendStatusNoticeToCitizenTelegram(chatId, appeal, statusLabel) {
  try {
    const msg =
      `🏛 <b>Xovos tumani "Adolat" SDP - Murojaat holati yangilandi</b>\n\n` +
      `🆔 <b>Murojaat:</b> #${escapeHtml(appeal.id)} (${escapeHtml(appeal.subject || 'Umumiy')})\n` +
      `📊 <b>Yangi holat:</b> ${escapeHtml(statusLabel)}`;
    return await sendMessage(chatId, msg);
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

const userStates = {};
let notifyWeb = null;

function statusBadge(status) {
  switch (status) {
    case 'answered': return '🟢 Javob berilgan';
    case 'accepted': return '🔵 Qabul qilindi';
    case 'in_progress': return '🟡 Ko‘rib chiqilmoqda';
    case 'returned': return '🟠 Qaytarib yuborilgan';
    case 'rejected': return '⛔ Rad etilgan';
    default: return '🔴 Yangi';
  }
}

async function handleCallbackQuery(query) {
  if (!query || !query.message) return;
  const chatId = String(query.message.chat.id);
  const data = query.data || '';

  await callTelegram('answerCallbackQuery', { callback_query_id: query.id });

  if (!adminChatIds.has(chatId)) {
    await sendMessage(chatId, '🔐 Ushbu amal faqat tasdiqlangan adminlar uchun! Admin rejimiga o‘tish tugmasini bosing.');
    return;
  }

  if (data.startsWith('reply_appeal_')) {
    const appealId = data.replace('reply_appeal_', '');
    const appeal = appealsStore.findById(appealId);
    if (!appeal) {
      await sendMessage(chatId, `❌ #${escapeHtml(appealId)} murojaat topilmadi.`);
      return;
    }
    userStates[chatId] = { step: 'ADMIN_REPLY_APPEAL', appealId };
    await sendMessage(
      chatId,
      `✍️ <b>#${escapeHtml(appealId)} raqamli murojaatga javob yozish</b>\n\n` +
      `👤 Fuqaro: <b>${escapeHtml(appeal.fullName)}</b>\n` +
      `📌 Mavzu: ${escapeHtml(appeal.subject || 'Umumiy')}\n\n` +
      `Javob matnini yozib yuboring (bekor qilish uchun /cancel):`
    );
    return;
  }

  if (data.startsWith('status_')) {
    const rest = data.replace('status_', '');
    const firstUnderscore = rest.indexOf('_');
    const newStatus = rest.slice(0, firstUnderscore);
    const appealId = rest.slice(firstUnderscore + 1);
    const appeal = appealsStore.findById(appealId);
    if (!appeal) {
      await sendMessage(chatId, `❌ #${escapeHtml(appealId)} murojaat topilmadi.`);
      return;
    }
    const updated = appealsStore.update(appealId, { status: newStatus });
    const label = statusBadge(newStatus);
    await sendMessage(chatId, `✅ #${escapeHtml(appealId)} murojaat holati o‘zgartirildi: <b>${label}</b>`);
    if (appeal.telegramChatId) {
      await sendStatusNoticeToCitizenTelegram(appeal.telegramChatId, appeal, label);
    }
    if (notifyWeb) notifyWeb({ type: 'APPEAL_STATUS_UPDATED', appeal: updated });
    return;
  }

  if (data.startsWith('delete_appeal_')) {
    const appealId = data.replace('delete_appeal_', '');
    const removed = appealsStore.delete(appealId);
    if (removed) {
      await sendMessage(chatId, `🗑 #${escapeHtml(appealId)} murojaat tizimdan o‘chirildi.`);
      if (notifyWeb) notifyWeb({ type: 'APPEAL_DELETED', id: appealId });
    } else {
      await sendMessage(chatId, `❌ Murojaat topilmadi.`);
    }
    return;
  }

  if (data.startsWith('answer_question_')) {
    const questionId = data.replace('answer_question_', '');
    const q = questionsStore.findById(questionId);
    if (!q) {
      await sendMessage(chatId, `❌ Savol topilmadi.`);
      return;
    }
    userStates[chatId] = { step: 'ADMIN_ANSWER_QUESTION', questionId };
    await sendMessage(
      chatId,
      `⚖️ <b>Huquqiy savolga javob berish</b>\n\n` +
      `🏷 ${escapeHtml(q.category)} (${escapeHtml(q.citizenLabel)})\n` +
      `❓ <i>${escapeHtml(q.questionText)}</i>\n\n` +
      `Rasmiy yashil javob matnini yozib yuboring (bekor qilish uchun /cancel):`
    );
    return;
  }

  if (data.startsWith('delete_question_')) {
    const questionId = data.replace('delete_question_', '');
    const removed = questionsStore.delete(questionId);
    if (removed) {
      await sendMessage(chatId, `🗑 Savol tizimdan o‘chirildi.`);
      if (notifyWeb) notifyWeb({ type: 'QUESTION_DELETED', id: questionId });
    } else {
      await sendMessage(chatId, `❌ Savol topilmadi.`);
    }
    return;
  }

  if (data.startsWith('msg_user_')) {
    const targetChatId = data.replace('msg_user_', '');
    const targetUser = botSessionsStore.findById(targetChatId);
    const targetName = targetUser ? targetUser.name : `Foydalanuvchi (${targetChatId})`;
    userStates[chatId] = { step: 'ADMIN_DM_USER', targetChatId, targetName };
    await sendMessage(
      chatId,
      `💬 <b>${escapeHtml(targetName)}</b> (ID: <code>${escapeHtml(targetChatId)}</code>) ga yuboriladigan xabar matnini yozing (bekor qilish uchun /cancel):`
    );
    return;
  }
}

async function handleTelegramMessage(msg) {
  if (!msg || !msg.chat) return;

  const chatId = String(msg.chat.id);
  const text = msg.text ? msg.text.trim() : '';
  const name = [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(' ') || msg.from?.username || 'Foydalanuvchi';

  trackBotUser(msg);

  // Cancel current step
  if (text === '/cancel' || text === '❌ Bekor qilish') {
    userStates[chatId] = { step: 'IDLE' };
    const isAdmin = adminChatIds.has(chatId);
    await sendMessage(chatId, 'Amal bekor qilindi. Asosiy menyu:', {
      reply_markup: getCitizenKeyboard(isAdmin)
    });
    return;
  }

  // Handle Admin Code verification step (code is NEVER revealed in any bot message)
  if (userStates[chatId]?.step === 'AWAITING_ADMIN_CODE') {
    if (text === config.ADMIN_SECRET_CODE) {
      userStates[chatId] = { step: 'ADMIN_MENU' };
      addAdminChatId(chatId, true);
      await sendMessage(
        chatId,
        `✅ <b>Admin rejimi muvaffaqiyatli faollashtirildi!</b>\n\n` +
        `Endi siz bot orqali murojaatlarni ko‘rishingiz, qabul qilishingiz, qaytarishingiz, o‘chirishingiz va bot foydalanuvchilariga bevosita javob yozishingiz mumkin.`,
        { reply_markup: getAdminKeyboard() }
      );
    } else {
      await sendMessage(
        chatId,
        `❌ <b>Maxfiy kod noto‘g‘ri!</b>\nAdmin rejimiga kirish rad etildi. Qaytadan kiriting yoki bekor qiling:`,
        {
          reply_markup: {
            keyboard: [[{ text: '❌ Bekor qilish' }]],
            resize_keyboard: true
          }
        }
      );
    }
    return;
  }

  // Handle Admin typing reply to an appeal
  if (userStates[chatId]?.step === 'ADMIN_REPLY_APPEAL' && adminChatIds.has(chatId)) {
    const { appealId } = userStates[chatId];
    const appeal = appealsStore.findById(appealId);
    userStates[chatId] = { step: 'ADMIN_MENU' };

    if (!appeal) {
      await sendMessage(chatId, '❌ Murojaat topilmadi.', { reply_markup: getAdminKeyboard() });
      return;
    }

    const updated = appealsStore.update(appealId, {
      status: 'answered',
      adminReply: text,
      repliedAt: new Date().toISOString(),
      repliedBy: `${name} (Telegram Admin)`
    });

    if (appeal.telegramChatId) {
      await sendReplyToCitizenTelegram(appeal.telegramChatId, appeal, text);
    }
    if (appeal.userId) {
      notificationsStore.insert({
        type: 'APPEAL_ANSWERED',
        title: 'Murojaatingizga rasmiy javob berildi',
        message: `"${appeal.subject}" mavzusidagi murojaatingizga partiya ma’muriyati javob berdi.`,
        appealId: appeal.id,
        userId: appeal.userId,
        createdAt: new Date().toISOString()
      });
    }
    if (notifyWeb) notifyWeb({ type: 'APPEAL_REPLIED', appeal: updated });

    await sendMessage(
      chatId,
      `✅ <b>#${escapeHtml(appealId)} murojaatga javob muvaffaqiyatli yuborildi!</b>`,
      { reply_markup: getAdminKeyboard() }
    );
    return;
  }

  // Handle Admin typing answer to a Q&A question
  if (userStates[chatId]?.step === 'ADMIN_ANSWER_QUESTION' && adminChatIds.has(chatId)) {
    const { questionId } = userStates[chatId];
    const q = questionsStore.findById(questionId);
    userStates[chatId] = { step: 'ADMIN_MENU' };

    if (!q) {
      await sendMessage(chatId, '❌ Savol topilmadi.', { reply_markup: getAdminKeyboard() });
      return;
    }

    const updated = questionsStore.update(questionId, {
      answerText: text,
      status: 'answered',
      answeredBy: `${name} (Admin)`,
      answeredAt: new Date().toISOString()
    });

    if (q.telegramChatId) {
      await sendMessage(
        q.telegramChatId,
        `🟢 <b>Sizning huquqiy savolingizga partiya yuristlari javob berdi!</b>\n\n` +
        `🏷 <b>Soha:</b> ${escapeHtml(q.category)}\n` +
        `❓ <b>Savolingiz:</b> <i>${escapeHtml(q.questionText)}</i>\n\n` +
        `✅ <b>Rasmiy javob:</b>\n${escapeHtml(text)}`
      );
    }
    if (notifyWeb) notifyWeb({ type: 'QUESTION_ANSWERED', question: updated });

    await sendMessage(
      chatId,
      `✅ <b>Savolga yashil javob saytda e’lon qilindi!</b>`,
      { reply_markup: getAdminKeyboard() }
    );
    return;
  }

  // Handle Admin sending DM to a bot user
  if (userStates[chatId]?.step === 'ADMIN_DM_USER' && adminChatIds.has(chatId)) {
    const { targetChatId, targetName } = userStates[chatId];
    userStates[chatId] = { step: 'ADMIN_MENU' };

    const res = await sendMessage(
      targetChatId,
      `🏛 <b>Xovos tumani "Adolat" SDP Ma’muriyatidan xabar:</b>\n\n${escapeHtml(text)}`
    );

    if (res && res.ok) {
      await sendMessage(chatId, `✅ Xabar <b>${escapeHtml(targetName)}</b> ga yetkazildi!`, {
        reply_markup: getAdminKeyboard()
      });
    } else {
      await sendMessage(chatId, `❌ Xabar yuborib bo‘lmadi (${escapeHtml(res?.description || res?.error || 'Xatolik')}).`, {
        reply_markup: getAdminKeyboard()
      });
    }
    return;
  }

  // Request Admin Mode (/admin or menu button) - NEVER auto-grant without code!
  if (text === '/admin' || text === '🔐 Admin rejimiga o‘tish' || text === '👑 Admin boshqaruv menyusi') {
    if (adminChatIds.has(chatId)) {
      userStates[chatId] = { step: 'ADMIN_MENU' };
      await sendMessage(chatId, `👑 <b>Admin Boshqaruv Menyusi</b>\nKerakli bo‘limni tanlang:`, {
        reply_markup: getAdminKeyboard()
      });
      return;
    }
    userStates[chatId] = { step: 'AWAITING_ADMIN_CODE' };
    await sendMessage(
      chatId,
      `🔐 <b>Admin rejimiga o‘tish</b>\n\nDavom etish uchun maxfiy adminlik kodini kiriting:`,
      {
        reply_markup: {
          keyboard: [[{ text: '❌ Bekor qilish' }]],
          resize_keyboard: true
        }
      }
    );
    return;
  }

  if (text.startsWith('/admin ')) {
    const codeAttempt = text.slice(7).trim();
    if (codeAttempt === config.ADMIN_SECRET_CODE) {
      userStates[chatId] = { step: 'ADMIN_MENU' };
      addAdminChatId(chatId, true);
      await sendMessage(chatId, `✅ <b>Admin rejimi faollashtirildi!</b>`, {
        reply_markup: getAdminKeyboard()
      });
    } else {
      await sendMessage(chatId, `❌ <b>Maxfiy kod noto‘g‘ri!</b>`);
    }
    return;
  }

  // Return to citizen menu
  if (text === '⬅️ Fuqaro menyusiga qaytish') {
    userStates[chatId] = { step: 'IDLE' };
    await sendMessage(chatId, 'Fuqaro menyusiga qaytdingiz:', {
      reply_markup: getCitizenKeyboard(adminChatIds.has(chatId))
    });
    return;
  }

  // Admin Menu Actions (only for verified admins)
  if (text === '📩 Kelib tushgan murojaatlar') {
    if (!adminChatIds.has(chatId)) {
      await sendMessage(chatId, '🔐 Bu bo‘lim faqat adminlar uchun. Avval admin rejimiga kiring.');
      return;
    }
    const recent = appealsStore.getAll().slice(0, 6);
    if (!recent.length) {
      await sendMessage(chatId, '📭 Hozircha murojaatlar mavjud emas.');
      return;
    }
    for (const a of recent) {
      const cardText =
        `🆔 <b>#${escapeHtml(a.id)}</b> — ${statusBadge(a.status)}\n` +
        `👤 <b>${escapeHtml(a.fullName)}</b> | 📞 ${escapeHtml(a.phone)}\n` +
        `📌 <b>Mavzu:</b> ${escapeHtml(a.subject || 'Umumiy')}\n` +
        `💬 <i>${escapeHtml(a.message)}</i>` +
        (a.adminReply ? `\n\n🟢 <b>Javob:</b> ${escapeHtml(a.adminReply)}` : '');

      const kb = {
        inline_keyboard: [
          [
            { text: '✍️ Javob yozish', callback_data: `reply_appeal_${a.id}` },
            { text: '✅ Qabul qilish', callback_data: `status_accepted_${a.id}` }
          ],
          [
            { text: '🔄 Qaytarish', callback_data: `status_returned_${a.id}` },
            { text: '🗑 O‘chirish', callback_data: `delete_appeal_${a.id}` }
          ]
        ]
      };
      await sendMessage(chatId, cardText, { reply_markup: kb });
    }
    return;
  }

  if (text === '❓ Huquqiy savollar (Q&A)') {
    if (!adminChatIds.has(chatId)) {
      await sendMessage(chatId, '🔐 Bu bo‘lim faqat adminlar uchun.');
      return;
    }
    const questions = questionsStore.getAll().slice(0, 6);
    if (!questions.length) {
      await sendMessage(chatId, '📭 Hozircha savollar mavjud emas.');
      return;
    }
    for (const q of questions) {
      const qText =
        `🏷 <b>${escapeHtml(q.category)}</b> — ${escapeHtml(q.citizenLabel)}\n` +
        `❓ <i>${escapeHtml(q.questionText)}</i>\n` +
        (q.answerText ? `\n🟢 <b>Javob:</b> ${escapeHtml(q.answerText)}` : '\n⏳ <i>Javob berilmagan</i>');
      const kb = {
        inline_keyboard: [
          [
            { text: '✍️ Javob yozish', callback_data: `answer_question_${q.id}` },
            { text: '🗑 O‘chirish', callback_data: `delete_question_${q.id}` }
          ]
        ]
      };
      await sendMessage(chatId, qText, { reply_markup: kb });
    }
    return;
  }

  if (text === '💬 Bot foydalanuvchilariga yozish') {
    if (!adminChatIds.has(chatId)) {
      await sendMessage(chatId, '🔐 Bu bo‘lim faqat adminlar uchun.');
      return;
    }
    const botUsers = botSessionsStore.getAll().filter(u => String(u.chatId) !== chatId).slice(0, 10);
    if (!botUsers.length) {
      await sendMessage(chatId, '👥 Hozircha botga yozgan boshqa foydalanuvchilar yo‘q.');
      return;
    }
    const inline_keyboard = botUsers.map(u => ([{
      text: `💬 ${u.name}${u.username ? ' (@' + u.username + ')' : ''}`,
      callback_data: `msg_user_${u.chatId}`
    }]));
    await sendMessage(
      chatId,
      `👥 <b>Bot foydalanuvchilari ro‘yxati:</b>\nXabar yuborish uchun foydalanuvchini tanlang (yoki <code>/yozish ID matn</code> buyrug‘idan foydalaning):`,
      { reply_markup: { inline_keyboard } }
    );
    return;
  }

  if (text === '📊 Tizim statistikasi' || text === '👑 Admin boshqaruv holati') {
    if (!adminChatIds.has(chatId)) {
      await sendMessage(chatId, '🔐 Statistika faqat adminlar uchun. Admin rejimiga o‘ting.');
      return;
    }
    const totalAppeals = appealsStore.getAll().length;
    const pendingAppeals = appealsStore.filter(a => a.status === 'new').length;
    const totalUsers = usersStore.getAll().length;
    const totalQuestions = questionsStore.getAll().length;
    const botUsers = botSessionsStore.getAll().length;
    await sendMessage(
      chatId,
      `📊 <b>Adolat SDP - Tizim statistikasi:</b>\n\n` +
      `👥 Ro‘yxatdan o‘tgan foydalanuvchilar (sayt): ${totalUsers} nafar\n` +
      `🤖 Bot foydalanuvchilari: ${botUsers} nafar\n` +
      `📩 Jami murojaatlar: ${totalAppeals} ta\n` +
      `⏳ Yangi kutilayotgan murojaatlar: ${pendingAppeals} ta\n` +
      `⚖️ Huquqiy Q&A savollari: ${totalQuestions} ta`
    );
    return;
  }

  // /start
  if (text === '/start') {
    userStates[chatId] = { step: 'IDLE' };
    const isAdmin = adminChatIds.has(chatId);
    const welcomeMsg =
      `Assalomu alaykum, muhtaram <b>${escapeHtml(name)}</b>!\n\n` +
      `🏛 <b>Xovos tumani "Adolat" sotsial-demokratik partiyasining rasmiy raqamli muloqot botiga xush kelibsiz!</b>\n\n` +
      `🎯 <b>Maqsadimiz:</b> Jamiyatda ijtimoiy adolat va qonun ustuvorligini ta’minlash, fuqarolarimizning har bir murojaati va huquqiy savoliga shaffof hamda tezkor yechim topish.\n\n` +
      `<i>Quyidagi menyu orqali kerakli xizmatni tanlang:</i>`;

    await sendMessage(chatId, welcomeMsg, { reply_markup: getCitizenKeyboard(isAdmin) });
    return;
  }

  // Partiya haqida
  if (text === 'ℹ️ Partiya haqida va Aloqa') {
    const info =
      `🏛 <b>Xovos tumani "Adolat" sotsial-demokratik partiyasi</b>\n\n` +
      `🔹 <b>Shior:</b> "Kuch — adolatda!"\n` +
      `🔹 <b>Asosiy maqsad:</b> Huquqiy demokratik davlat, kuchli fuqarolik jamiyati va ijtimoiy adolatni qaror toptirish.\n\n` +
      `📞 <b>Ishonch telefoni:</b> +998 (71) 233-12-88\n` +
      `📧 <b>Elektron pochta:</b> info@adolat.uz\n` +
      `📍 <b>Manzil:</b> Toshkent sh., Chilonzor tumani, Bunyodkor ko‘chasi 42-uy`;
    await sendMessage(chatId, info);
    return;
  }

  // Mening murojaatlarim
  if (text === '📂 Mening murojaatlarim') {
    const userAppeals = appealsStore.filter(a => String(a.telegramChatId) === chatId);
    if (userAppeals.length === 0) {
      await sendMessage(chatId, 'Sizda hozircha bot orqali yuborilgan murojaatlar mavjud emas.');
      return;
    }

    let responseText = `📑 <b>Sizning murojaatlaringiz ro‘yxati (${userAppeals.length} ta):</b>\n\n`;
    userAppeals.forEach((a, i) => {
      responseText +=
        `<b>${i + 1}. Murojaat ID: #${escapeHtml(a.id)}</b>\n` +
        `📌 Mavzu: ${escapeHtml(a.subject || 'Belgilanmagan')}\n` +
        `📊 Holat: ${statusBadge(a.status)}\n` +
        `📅 Sana: ${new Date(a.createdAt).toLocaleString('uz-UZ')}\n`;
      if (a.adminReply) {
        responseText += `\n💬 <b>Partiya rasmiy javobi:</b>\n<i>${escapeHtml(a.adminReply)}</i>\n`;
      }
      responseText += `───────────────────\n`;
    });

    await sendMessage(chatId, responseText);
    return;
  }

  // Murojaat yo'llash bosqichlari
  if (text === '✍️ Partiyaga murojaat yo‘llash') {
    userStates[chatId] = { step: 'APPEAL_NAME', data: {} };
    await sendMessage(chatId, 'Iltimos, to‘liq <b>Ism, Familiya va Sharifingizni</b> kiriting:', {
      reply_markup: { keyboard: [[{ text: '❌ Bekor qilish' }]], resize_keyboard: true }
    });
    return;
  }

  if (userStates[chatId]?.step === 'APPEAL_NAME') {
    userStates[chatId].data.fullName = text;
    userStates[chatId].step = 'APPEAL_PHONE';
    await sendMessage(chatId, 'Bog‘lanish uchun <b>telefon raqamingizni</b> kiriting:');
    return;
  }

  if (userStates[chatId]?.step === 'APPEAL_PHONE') {
    userStates[chatId].data.phone = text;
    userStates[chatId].step = 'APPEAL_SUBJECT';
    await sendMessage(chatId, 'Murojaatingizning <b>qisqacha mavzusini</b> yozing (masalan: Mehnat nizosi, Uy-joy masalasi):');
    return;
  }

  if (userStates[chatId]?.step === 'APPEAL_SUBJECT') {
    userStates[chatId].data.subject = text;
    userStates[chatId].step = 'APPEAL_MESSAGE';
    await sendMessage(chatId, 'Batafsil <b>murojaat matnini</b> yozib qoldiring:');
    return;
  }

  if (userStates[chatId]?.step === 'APPEAL_MESSAGE') {
    const appealData = userStates[chatId].data;
    appealData.message = text;
    appealData.telegramChatId = chatId;
    appealData.telegramUsername = msg.from?.username || '';
    appealData.status = 'new';
    appealData.source = 'telegram';

    const createdAppeal = appealsStore.insert(appealData);
    userStates[chatId] = { step: 'IDLE' };

    await sendMessage(
      chatId,
      `✅ <b>Murojaatingiz muvaffaqiyatli qabul qilindi!</b>\n\n` +
      `🆔 <b>Murojaat raqami:</b> #${escapeHtml(createdAppeal.id)}\n` +
      `Murojaatingiz partiya mas’ul xodimlariga yetkazildi. Javob tayyor bo‘lganda shu bot orqali olasiz.`,
      { reply_markup: getCitizenKeyboard(adminChatIds.has(chatId)) }
    );

    notifyAdminsNewAppeal(createdAppeal);
    if (notifyWeb) notifyWeb({ type: 'NEW_APPEAL', appeal: createdAppeal });
    return;
  }

  // Savol-javob
  if (text === '⚖️ Kodekslar bo‘yicha savol berish') {
    userStates[chatId] = { step: 'Q_CATEGORY' };
    const categories = {
      keyboard: [
        [{ text: 'Mehnat kodeksi' }, { text: 'Fuqarolik kodeksi' }],
        [{ text: 'Oila kodeksi' }, { text: 'Jinoyat kodeksi' }],
        [{ text: 'Ma’muriy javobgarlik' }, { text: 'Uy-joy qonunchiligi' }],
        [{ text: '❌ Bekor qilish' }]
      ],
      resize_keyboard: true
    };
    await sendMessage(chatId, 'Savolingiz qaysi kodeksga tegishli?', { reply_markup: categories });
    return;
  }

  if (userStates[chatId]?.step === 'Q_CATEGORY') {
    userStates[chatId] = { step: 'Q_TEXT', category: text };
    await sendMessage(chatId, `Tanlangan soha: <b>${escapeHtml(text)}</b>\n\nSavolingizni to‘liq yozing:`);
    return;
  }

  if (userStates[chatId]?.step === 'Q_TEXT') {
    const category = userStates[chatId].category;
    const citizenLabel = `Fuqaro #${Math.floor(1000 + Math.random() * 9000)}`;

    const newQ = questionsStore.insert({
      category,
      citizenLabel,
      questionText: text,
      status: 'pending',
      answerText: '',
      answeredBy: '',
      telegramChatId: chatId
    });

    userStates[chatId] = { step: 'IDLE' };
    await sendMessage(
      chatId,
      `✅ <b>Savolingiz qabul qilindi!</b>\nSizga biriktirilgan maxfiy belgi: <b>${citizenLabel}</b>.`,
      { reply_markup: getCitizenKeyboard(adminChatIds.has(chatId)) }
    );

    notifyAdminsNewQuestion(newQ);
    if (notifyWeb) notifyWeb({ type: 'NEW_QUESTION', question: newQ });
    return;
  }

  // Admin slash commands: /javob <id> <text>
  if (text.startsWith('/javob ') || text.startsWith('/reply ')) {
    if (!adminChatIds.has(chatId)) {
      await sendMessage(chatId, '🔐 Ushbu buyruq faqat tasdiqlangan adminlar uchun.');
      return;
    }
    const parts = text.split(' ');
    const appealId = parts[1];
    const replyText = parts.slice(2).join(' ').trim();

    if (!appealId || !replyText) {
      await sendMessage(chatId, 'Foydalanish: <code>/javob MurojaatID Javob matni</code>');
      return;
    }

    const appeal = appealsStore.findById(appealId);
    if (!appeal) {
      await sendMessage(chatId, `❌ #${escapeHtml(appealId)} raqamli murojaat topilmadi.`);
      return;
    }

    const updated = appealsStore.update(appealId, {
      status: 'answered',
      adminReply: replyText,
      repliedAt: new Date().toISOString(),
      repliedBy: `${name} (Telegram Admin)`
    });
    await sendMessage(chatId, `✅ #${escapeHtml(appealId)} raqamli murojaatga javob yuborildi!`);
    if (appeal.telegramChatId) {
      await sendReplyToCitizenTelegram(appeal.telegramChatId, appeal, replyText);
    }
    if (notifyWeb) notifyWeb({ type: 'APPEAL_REPLIED', appeal: updated });
    return;
  }

  // Admin slash command: /yozish <chatId> <text>
  if (text.startsWith('/yozish ')) {
    if (!adminChatIds.has(chatId)) {
      await sendMessage(chatId, '🔐 Ushbu buyruq faqat tasdiqlangan adminlar uchun.');
      return;
    }
    const parts = text.split(' ');
    const targetId = parts[1];
    const msgText = parts.slice(2).join(' ').trim();
    if (!targetId || !msgText) {
      await sendMessage(chatId, 'Foydalanish: <code>/yozish ChatID Xabar matni</code>');
      return;
    }
    const res = await sendMessage(targetId, `🏛 <b>Xovos tumani "Adolat" SDP Ma’muriyatidan xabar:</b>\n\n${escapeHtml(msgText)}`);
    if (res && res.ok) {
      await sendMessage(chatId, `✅ Xabar <code>${escapeHtml(targetId)}</code> ga yuborildi.`);
    } else {
      await sendMessage(chatId, `❌ Yuborib bo‘lmadi: ${escapeHtml(res?.description || res?.error || 'Xatolik')}`);
    }
    return;
  }

  // Default fallback for unrecognized text
  if (text) {
    await sendMessage(
      chatId,
      `Iltimos, quyidagi menyu tugmalaridan birini tanlang:`,
      { reply_markup: getCitizenKeyboard(adminChatIds.has(chatId)) }
    );
  }
}

async function handleTelegramUpdate(update) {
  if (!update) return;
  if (update.callback_query) {
    await handleCallbackQuery(update.callback_query);
  } else if (update.message) {
    await handleTelegramMessage(update.message);
  }
}

let lastUpdateId = 0;
let isPolling = false;

async function pollUpdates() {
  if (isPolling) return;
  isPolling = true;
  console.log('✅ Telegram Bot Polling ishga tushdi (@AdolatSD_bot). Ulanishlar tekshirilmoqda...');

  // Clear webhook if previously set so getUpdates works cleanly
  await callTelegram('deleteWebhook', { drop_pending_updates: false });

  while (isPolling) {
    try {
      const res = await callTelegram('getUpdates', {
        offset: lastUpdateId + 1,
        timeout: 10
      });

      if (res && res.ok && Array.isArray(res.result)) {
        for (const update of res.result) {
          lastUpdateId = update.update_id;
          await handleTelegramUpdate(update);
        }
      }
    } catch (e) {
      console.warn('[Telegram Polling]: Qayta ulanmoqda...');
    }
    await new Promise(r => setTimeout(r, 1000));
  }
}

function initBot(onWebBroadcast) {
  notifyWeb = onWebBroadcast;
  pollUpdates();
}

module.exports = {
  initBot,
  handleTelegramUpdate,
  addAdminChatId,
  removeAdminChatId,
  notifyAdminsNewAppeal,
  notifyAdminsNewQuestion,
  notifyAdminsNewsLike,
  sendReplyToCitizenTelegram,
  sendStatusNoticeToCitizenTelegram,
  getAdminChatIds: () => Array.from(adminChatIds)
};
