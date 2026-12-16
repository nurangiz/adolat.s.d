const express = require('express');
const http = require('http');
const path = require('path');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const config = require('./config');
const {
  usersStore,
  appealsStore,
  questionsStore,
  newsStore,
  notificationsStore,
  botSessionsStore
} = require('./db');
const {
  initBot,
  handleTelegramUpdate,
  addAdminChatId,
  notifyAdminsNewAppeal,
  notifyAdminsNewQuestion,
  notifyAdminsNewsLike,
  sendReplyToCitizenTelegram,
  sendStatusNoticeToCitizenTelegram
} = require('./bot');
const { generateLegalAIResponse } = require('./ai');

const app = express();
const server = http.createServer(app);

// Middlewares
app.use(cors());
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, '..', 'public')));

function isValidAdminSecret(code, forPanel = false) {
  if (!code || typeof code !== 'string') return false;
  const trimmed = code.trim();
  if (forPanel) {
    return config.ADMIN_PANEL_SECRET_CODES.includes(trimmed);
  }
  return trimmed === config.ADMIN_SECRET_CODE || config.ADMIN_PANEL_SECRET_CODES.includes(trimmed);
}

// Server-Sent Events (SSE)
let sseClients = [];

function broadcastEvent(eventData) {
  const payload = `data: ${JSON.stringify(eventData)}\n\n`;
  sseClients.forEach(res => {
    try {
      res.write(payload);
    } catch (e) {
      // client disconnected
    }
  });
}

app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  sseClients.push(res);
  res.write(`data: ${JSON.stringify({ type: 'CONNECTED' })}\n\n`);

  req.on('close', () => {
    sseClients = sseClients.filter(client => client !== res);
  });
});

// Authentication Middlewares
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ success: false, message: 'Avtorizatsiya talab etiladi!' });
  }

  jwt.verify(token, config.JWT_SECRET, (err, user) => {
    if (err) {
      return res.status(403).json({ success: false, message: 'Sessiya eskirgan yoki yaroqsiz. Qaytadan kiring!' });
    }
    req.user = user;
    next();
  });
}

function requireAdmin(req, res, next) {
  authenticateToken(req, res, () => {
    if (req.user && req.user.role === 'admin') {
      next();
    } else {
      res.status(403).json({ success: false, message: 'Ushbu amal faqat partiya administratori uchun ruxsat etilgan!' });
    }
  });
}

function signUserToken(user, adminPanelUnlocked = false) {
  return jwt.sign(
    {
      id: user.id,
      username: user.username,
      role: user.role,
      fullName: user.fullName,
      adminPanelUnlocked: Boolean(adminPanelUnlocked && user.role === 'admin')
    },
    config.JWT_SECRET,
    { expiresIn: '30d' }
  );
}

// ----------------- AUTH ROUTES ----------------- //

app.post('/api/auth/register', async (req, res) => {
  try {
    const { username, fullName, phone, password, role, adminSecretCode } = req.body;

    if (!username || !password || !fullName) {
      return res.status(400).json({ success: false, message: 'Barcha majburiy maydonlarni to‘ldiring!' });
    }

    const existing = usersStore.findOne(u => u.username.toLowerCase() === username.toLowerCase().trim());
    if (existing) {
      return res.status(400).json({
        success: false,
        message: 'Bu foydalanuvchi nomi (login) allaqachon mavjud! Boshqa nom tanlang yoki tizimga kiring.'
      });
    }

    let userRole = 'citizen';
    let unlocked = false;

    if (role === 'admin') {
      if (!isValidAdminSecret(adminSecretCode, false)) {
        return res.status(403).json({
          success: false,
          message: 'Maxfiy adminlik kodi noto‘g‘ri! Rasmiy kodsiz admin bo‘lib ro‘yxatdan o‘tolmaysiz.'
        });
      }
      userRole = 'admin';
      unlocked = true;
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    const newUser = usersStore.insert({
      username: username.trim(),
      fullName: fullName.trim(),
      phone: phone ? phone.trim() : '',
      passwordHash,
      role: userRole,
      deviceInfo: req.headers['user-agent'] || 'Brauzer',
      ip: req.ip || ''
    });

    notificationsStore.insert({
      type: 'NEW_USER',
      title: 'Yangi foydalanuvchi ro‘yxatdan o‘tdi',
      message: `${newUser.fullName} (${userRole === 'admin' ? 'Administrator' : 'Fuqaro'}) tizimda ro‘yxatdan o‘tdi.`,
      userId: newUser.id,
      createdAt: new Date().toISOString()
    });

    broadcastEvent({
      type: 'USER_REGISTERED',
      user: { id: newUser.id, username: newUser.username, fullName: newUser.fullName, role: newUser.role }
    });

    const token = signUserToken(newUser, unlocked);

    res.json({
      success: true,
      message: 'Muvaffaqiyatli ro‘yxatdan o‘tdingiz!',
      token,
      user: {
        id: newUser.id,
        username: newUser.username,
        fullName: newUser.fullName,
        phone: newUser.phone,
        role: newUser.role,
        adminPanelUnlocked: unlocked
      }
    });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ success: false, message: 'Serverda xatolik yuz berdi!' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { username, password, adminSecretCode, requireSecretCode } = req.body;

    if (!username || !password) {
      return res.status(400).json({ success: false, message: 'Login va parolni kiriting!' });
    }

    const user = usersStore.findOne(u => u.username.toLowerCase() === username.toLowerCase().trim());
    if (!user) {
      return res.status(400).json({ success: false, message: 'Foydalanuvchi nomi yoki parol noto‘g‘ri!' });
    }

    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      return res.status(400).json({ success: false, message: 'Foydalanuvchi nomi yoki parol noto‘g‘ri!' });
    }

    let unlocked = false;
    if (requireSecretCode) {
      if (user.role !== 'admin') {
        return res.status(403).json({ success: false, message: 'Ushbu akkauntda adminlik huquqi mavjud emas!' });
      }
      if (!isValidAdminSecret(adminSecretCode, true)) {
        return res.status(403).json({ success: false, message: 'Maxfiy admin kodi noto‘g‘ri! Admin paneliga kirish rad etildi.' });
      }
      unlocked = true;
    }

    usersStore.update(user.id, {
      lastLogin: new Date().toISOString(),
      lastDevice: req.headers['user-agent'] || 'Brauzer'
    });

    const token = signUserToken(user, unlocked);

    res.json({
      success: true,
      message: 'Xush kelibsiz!',
      token,
      user: {
        id: user.id,
        username: user.username,
        fullName: user.fullName,
        phone: user.phone,
        role: user.role,
        adminPanelUnlocked: unlocked
      }
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ success: false, message: 'Serverda xatolik yuz berdi!' });
  }
});

// Verify secret code specifically for Admin Panel access (NEVER exposes the code)
app.post('/api/admin/verify-code', (req, res) => {
  const { adminSecretCode } = req.body;
  if (!isValidAdminSecret(adminSecretCode, true)) {
    return res.status(403).json({
      success: false,
      message: 'Maxfiy kod noto‘g‘ri! Admin paneliga kirish rad etildi.'
    });
  }

  // If caller already sent a valid admin JWT, refresh token with adminPanelUnlocked: true
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (token) {
    try {
      const decoded = jwt.verify(token, config.JWT_SECRET);
      if (decoded && decoded.role === 'admin') {
        const user = usersStore.findById(decoded.id) || decoded;
        const refreshedToken = signUserToken(user, true);
        return res.json({
          success: true,
          message: 'Maxfiy kod tasdiqlandi! Admin paneli ochildi.',
          token: refreshedToken,
          user: {
            id: user.id,
            username: user.username,
            fullName: user.fullName,
            phone: user.phone || '',
            role: 'admin',
            adminPanelUnlocked: true
          }
        });
      }
    } catch (e) {
      // ignore invalid old token
    }
  }

  return res.json({
    success: true,
    message: 'Maxfiy kod tasdiqlandi!'
  });
});

app.get('/api/auth/me', authenticateToken, (req, res) => {
  const user = usersStore.findById(req.user.id);
  const current = user || req.user;
  res.json({
    success: true,
    user: {
      id: current.id,
      username: current.username,
      fullName: current.fullName,
      phone: current.phone || '',
      role: current.role,
      adminPanelUnlocked: Boolean(req.user.adminPanelUnlocked),
      createdAt: current.createdAt
    }
  });
});

// ----------------- FUQAROLAR MUROJAATI (APPEALS) ----------------- //

app.post('/api/appeals', async (req, res) => {
  try {
    const { fullName, phone, email, address, region, subject, message, userId } = req.body;

    if (!fullName || !phone || !message) {
      return res.status(400).json({ success: false, message: 'Ism, telefon raqam va murojaat matni majburiy!' });
    }

    const newAppeal = appealsStore.insert({
      fullName: fullName.trim(),
      phone: phone.trim(),
      email: email ? email.trim() : '',
      address: address ? address.trim() : '',
      region: region || 'O‘zbekiston Respublikasi',
      subject: subject ? subject.trim() : 'Umumiy murojaat',
      message: message.trim(),
      userId: userId || null,
      status: 'new',
      adminReply: '',
      repliedAt: null,
      repliedBy: null,
      source: 'web'
    });

    notifyAdminsNewAppeal(newAppeal);

    notificationsStore.insert({
      type: 'NEW_APPEAL',
      title: 'Yangi murojaat qabul qilindi',
      message: `${newAppeal.fullName} tomonidan murojaat: "${newAppeal.subject}"`,
      appealId: newAppeal.id,
      createdAt: new Date().toISOString()
    });

    broadcastEvent({ type: 'NEW_APPEAL', appeal: newAppeal });

    res.json({
      success: true,
      message: 'Murojaatingiz muvaffaqiyatli qabul qilindi va ko‘rib chiqish uchun yuborildi!',
      appeal: newAppeal
    });
  } catch (err) {
    console.error('Error creating appeal:', err);
    res.status(500).json({ success: false, message: 'Murojaatni saqlashda xatolik yuz berdi.' });
  }
});

app.get('/api/appeals', requireAdmin, (req, res) => {
  const appeals = appealsStore.getAll();
  res.json({ success: true, appeals });
});

app.get('/api/appeals/my', authenticateToken, (req, res) => {
  const myAppeals = appealsStore.filter(a => String(a.userId) === String(req.user.id));
  res.json({ success: true, appeals: myAppeals });
});

app.post('/api/appeals/:id/reply', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { replyText, status = 'answered' } = req.body;

    if (!replyText || !String(replyText).trim()) {
      return res.status(400).json({ success: false, message: 'Javob matnini kiriting!' });
    }

    const appeal = appealsStore.findById(id);
    if (!appeal) {
      return res.status(404).json({ success: false, message: 'Murojaat topilmadi!' });
    }

    const cleanReply = String(replyText).trim();
    const updated = appealsStore.update(id, {
      adminReply: cleanReply,
      status: status || 'answered',
      repliedAt: new Date().toISOString(),
      repliedBy: req.user.fullName || 'Partiya Ma’muriyati'
    });

    if (appeal.telegramChatId) {
      await sendReplyToCitizenTelegram(appeal.telegramChatId, appeal, cleanReply);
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

    broadcastEvent({ type: 'APPEAL_REPLIED', appeal: updated });

    res.json({
      success: true,
      message: 'Javob muvaffaqiyatli saqlandi va fuqaroga yetkazildi!',
      appeal: updated
    });
  } catch (err) {
    console.error('Error replying to appeal:', err);
    res.status(500).json({ success: false, message: 'Javob yuborishda xatolik yuz berdi.' });
  }
});

const APPEAL_STATUS_LABELS = {
  new: '🔴 Yangi',
  accepted: '🔵 Qabul qilindi',
  in_progress: '🟡 Ko‘rib chiqilmoqda',
  returned: '🟠 Qaytarib yuborildi (to‘ldirish uchun)',
  answered: '🟢 Javob berilgan',
  rejected: '⛔ Rad etildi'
};

app.post('/api/appeals/:id/status', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { status, note } = req.body;
    const validStatuses = Object.keys(APPEAL_STATUS_LABELS);

    if (!validStatuses.includes(status)) {
      return res.status(400).json({ success: false, message: 'Noto‘g‘ri murojaat holati!' });
    }

    const appeal = appealsStore.findById(id);
    if (!appeal) {
      return res.status(404).json({ success: false, message: 'Murojaat topilmadi!' });
    }

    const updates = {
      status,
      statusUpdatedBy: req.user.fullName || 'Administrator',
      statusUpdatedAt: new Date().toISOString()
    };
    if (note && String(note).trim()) {
      updates.adminReply = String(note).trim();
      updates.repliedAt = new Date().toISOString();
      updates.repliedBy = req.user.fullName || 'Partiya Ma’muriyati';
    }

    const updated = appealsStore.update(id, updates);
    const statusLabel = APPEAL_STATUS_LABELS[status];

    if (appeal.telegramChatId) {
      await sendStatusNoticeToCitizenTelegram(appeal.telegramChatId, appeal, statusLabel);
      if (note && String(note).trim()) {
        await sendReplyToCitizenTelegram(appeal.telegramChatId, appeal, String(note).trim());
      }
    }

    if (appeal.userId) {
      notificationsStore.insert({
        type: 'APPEAL_STATUS_UPDATED',
        title: `Murojaat holati: ${statusLabel}`,
        message: `"${appeal.subject}" murojaatingiz holati "${statusLabel}" ga o‘zgartirildi.`,
        appealId: appeal.id,
        userId: appeal.userId,
        createdAt: new Date().toISOString()
      });
    }

    broadcastEvent({ type: 'APPEAL_STATUS_UPDATED', appeal: updated });
    res.json({ success: true, message: `Murojaat holati "${statusLabel}" ga yangilandi!`, appeal: updated });
  } catch (err) {
    console.error('Status update error:', err);
    res.status(500).json({ success: false, message: 'Holatni yangilashda xatolik yuz berdi.' });
  }
});

app.delete('/api/appeals/:id', requireAdmin, (req, res) => {
  try {
    const { id } = req.params;
    const appeal = appealsStore.findById(id);
    if (!appeal) {
      return res.status(404).json({ success: false, message: 'Murojaat topilmadi!' });
    }
    appealsStore.delete(id);
    broadcastEvent({ type: 'APPEAL_DELETED', id });
    res.json({ success: true, message: 'Murojaat tizimdan o‘chirildi!' });
  } catch (err) {
    res.status(500).json({ success: false, message: 'O‘chirishda xatolik yuz berdi.' });
  }
});

// ----------------- ADOLAT YURIDIK AI ----------------- //

app.post('/api/ai/ask', async (req, res) => {
  try {
    const { questionText } = req.body;
    if (!questionText || questionText.trim().length < 3) {
      return res.status(400).json({ success: false, message: 'Savolingizni to‘liqroq yozing.' });
    }
    const aiResult = generateLegalAIResponse(questionText);
    res.json(aiResult);
  } catch (err) {
    console.error('AI Error:', err);
    res.status(500).json({ success: false, message: 'AI xizmatida xatolik yuz berdi.' });
  }
});

app.post('/api/ai/draft-answer', requireAdmin, async (req, res) => {
  try {
    const { questionId } = req.body;
    const q = questionsStore.findById(questionId);
    if (!q) {
      return res.status(404).json({ success: false, message: 'Savol topilmadi!' });
    }
    const aiResult = generateLegalAIResponse(q.questionText);
    res.json({
      success: true,
      suggestedAnswer: aiResult.answer,
      code: aiResult.code
    });
  } catch (err) {
    console.error('Draft AI Error:', err);
    res.status(500).json({ success: false, message: 'AI tavsiyasini tayyorlashda xatolik.' });
  }
});

// ----------------- ADMIN TELEGRAM & BOT USERS ----------------- //

app.post('/api/admin/telegram-chat', requireAdmin, async (req, res) => {
  try {
    const { chatId } = req.body;
    if (!chatId) {
      return res.status(400).json({ success: false, message: 'Telegram Chat ID kiritilmadi!' });
    }
    const added = addAdminChatId(chatId);
    if (added) {
      res.json({ success: true, message: `Telegram ID ${chatId} tizimga ulandi! Xabarnoma yuborildi.` });
    } else {
      res.status(400).json({
        success: false,
        message: 'Noto‘g‘ri Chat ID (bot ID sini emas, o‘zingizning shaxsiy Telegram ID ingizni kiriting)!'
      });
    }
  } catch (err) {
    res.status(500).json({ success: false, message: 'Xatolik yuz berdi.' });
  }
});

app.get('/api/admin/bot-users', requireAdmin, (req, res) => {
  const botUsers = botSessionsStore.getAll();
  res.json({ success: true, botUsers });
});

app.post('/api/admin/bot-reply', requireAdmin, async (req, res) => {
  try {
    const { chatId, message } = req.body;
    if (!chatId || !message || !String(message).trim()) {
      return res.status(400).json({ success: false, message: 'Chat ID va xabar matni kiritilishi shart!' });
    }
    const fakeAppeal = { id: 'admin', subject: 'Muloqot', fullName: 'Hurmatli fuqaro' };
    const tgRes = await sendReplyToCitizenTelegram(chatId, fakeAppeal, String(message).trim());
    if (tgRes && tgRes.ok) {
      res.json({ success: true, message: 'Xabar Telegram bot orqali foydalanuvchiga yuborildi!' });
    } else {
      res.status(400).json({
        success: false,
        message: `Telegramga yuborib bo‘lmadi: ${tgRes?.description || tgRes?.error || 'Noma’lum xato'}`
      });
    }
  } catch (err) {
    console.error('Bot reply error:', err);
    res.status(500).json({ success: false, message: 'Xabar yuborishda xatolik yuz berdi.' });
  }
});

// Telegram webhook route (for Vercel / production webhook mode)
app.post('/api/telegram/webhook', async (req, res) => {
  try {
    await handleTelegramUpdate(req.body);
    res.json({ ok: true });
  } catch (err) {
    console.error('Webhook error:', err);
    res.status(200).json({ ok: false });
  }
});

// ----------------- SHAFFOF SAVOL-JAVOBLAR (Q&A) ----------------- //

app.get('/api/questions', (req, res) => {
  const { category } = req.query;
  let questions = questionsStore.getAll();

  if (category && category !== 'all') {
    questions = questions.filter(q => q.category.toLowerCase() === category.toLowerCase());
  }

  const sanitized = questions.map(q => ({
    id: q.id,
    category: q.category,
    citizenLabel: q.citizenLabel || 'Muhtaram Fuqaro',
    questionText: q.questionText,
    status: q.status,
    answerText: q.answerText || '',
    answeredBy: q.answeredBy || '',
    answeredAt: q.answeredAt,
    createdAt: q.createdAt
  }));

  res.json({ success: true, questions: sanitized });
});

app.post('/api/questions', authenticateToken, async (req, res) => {
  try {
    const { category, questionText } = req.body;

    if (!category || !questionText) {
      return res.status(400).json({ success: false, message: 'Kodeks sohasi va savol matnini to‘liq kiriting!' });
    }

    const citizenLabel = `Fuqaro #${Math.floor(1000 + Math.random() * 9000)}`;

    const newQuestion = questionsStore.insert({
      userId: req.user.id,
      category: category.trim(),
      citizenLabel,
      questionText: questionText.trim(),
      status: 'pending',
      answerText: '',
      answeredBy: '',
      answeredAt: null
    });

    notifyAdminsNewQuestion(newQuestion);

    notificationsStore.insert({
      type: 'NEW_QUESTION',
      title: 'Yangi huquqiy savol tushdi',
      message: `${newQuestion.category} bo‘yicha yangi savol qoldirildi.`,
      questionId: newQuestion.id,
      createdAt: new Date().toISOString()
    });

    broadcastEvent({ type: 'NEW_QUESTION', question: newQuestion });

    res.json({
      success: true,
      message: 'Savolingiz qabul qilindi! Partiya huquqshunoslari ko‘rib chiqqach, yashil javob shaklida e’lon qilinadi.',
      question: newQuestion
    });
  } catch (err) {
    console.error('Error posting question:', err);
    res.status(500).json({ success: false, message: 'Savolni yuborishda xatolik yuz berdi.' });
  }
});

app.post('/api/questions/:id/answer', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { answerText } = req.body;

    if (!answerText || !String(answerText).trim()) {
      return res.status(400).json({ success: false, message: 'Javob matnini kiriting!' });
    }

    const question = questionsStore.findById(id);
    if (!question) {
      return res.status(404).json({ success: false, message: 'Savol topilmadi!' });
    }

    const cleanAnswer = String(answerText).trim();
    const updated = questionsStore.update(id, {
      answerText: cleanAnswer,
      status: 'answered',
      answeredBy: req.user.fullName || 'Adolat SDP Yuridik Maslahatchisi (Admin)',
      answeredAt: new Date().toISOString()
    });

    if (question.telegramChatId) {
      const tgAns = {
        id: question.id,
        fullName: question.citizenLabel || 'Fuqaro',
        subject: question.category
      };
      await sendReplyToCitizenTelegram(question.telegramChatId, tgAns, cleanAnswer);
    }

    broadcastEvent({ type: 'QUESTION_ANSWERED', question: updated });

    res.json({
      success: true,
      message: 'Javob yashil rangda savol kartasiga joylashtirildi!',
      question: updated
    });
  } catch (err) {
    console.error('Error answering question:', err);
    res.status(500).json({ success: false, message: 'Javob berishda xatolik yuz berdi.' });
  }
});

app.delete('/api/questions/:id', requireAdmin, (req, res) => {
  try {
    const { id } = req.params;
    const q = questionsStore.findById(id);
    if (!q) {
      return res.status(404).json({ success: false, message: 'Savol topilmadi!' });
    }
    questionsStore.delete(id);
    broadcastEvent({ type: 'QUESTION_DELETED', id });
    res.json({ success: true, message: 'Savol o‘chirildi!' });
  } catch (err) {
    res.status(500).json({ success: false, message: 'O‘chirishda xatolik yuz berdi.' });
  }
});

// ----------------- YANGILIKLAR VA KONTENT (NEWS & CONTENT) ----------------- //

app.get('/api/news', (req, res) => {
  const news = newsStore.getAll();
  res.json({ success: true, news });
});

app.post('/api/news', requireAdmin, (req, res) => {
  try {
    const { title, category, summary, content, imageUrl } = req.body;

    if (!title || !content) {
      return res.status(400).json({ success: false, message: 'Sarlavha va matn kiritilishi shart!' });
    }

    const defaultImg = 'https://images.unsplash.com/photo-1589829545856-d10d557cf95f?auto=format&fit=crop&w=1200&q=80';
    const cleanImg = imageUrl && String(imageUrl).trim() ? String(imageUrl).trim() : defaultImg;

    const newPost = newsStore.insert({
      title: String(title).trim(),
      category: category && String(category).trim() ? String(category).trim() : 'Partiya hayoti',
      summary: summary && String(summary).trim()
        ? String(summary).trim()
        : (String(content).trim().slice(0, 160) + (String(content).trim().length > 160 ? '...' : '')),
      content: String(content).trim(),
      imageUrl: cleanImg,
      author: req.user.fullName || 'Partiya Ma’muriyati',
      date: new Date().toISOString().split('T')[0],
      likesCount: 0,
      likedUsers: []
    });

    broadcastEvent({ type: 'NEW_POST', post: newPost });

    res.json({
      success: true,
      message: 'Kontent saytda muvaffaqiyatli e’lon qilindi!',
      post: newPost
    });
  } catch (err) {
    console.error('Error adding news:', err);
    res.status(500).json({ success: false, message: 'Kontent qo‘shishda xatolik yuz berdi.' });
  }
});

app.put('/api/news/:id', requireAdmin, (req, res) => {
  try {
    const { id } = req.params;
    const existing = newsStore.findById(id);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Kontent topilmadi!' });
    }
    const { title, category, summary, content, imageUrl } = req.body;
    const updates = {};
    if (title) updates.title = String(title).trim();
    if (category) updates.category = String(category).trim();
    if (content) {
      updates.content = String(content).trim();
      if (!summary) {
        updates.summary = updates.content.slice(0, 160) + (updates.content.length > 160 ? '...' : '');
      }
    }
    if (summary) updates.summary = String(summary).trim();
    if (imageUrl !== undefined && String(imageUrl).trim()) updates.imageUrl = String(imageUrl).trim();

    const updated = newsStore.update(id, updates);
    broadcastEvent({ type: 'NEWS_UPDATED', post: updated });
    res.json({ success: true, message: 'Kontent yangilandi!', post: updated });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Kontentni yangilashda xatolik.' });
  }
});

app.delete('/api/news/:id', requireAdmin, (req, res) => {
  try {
    const { id } = req.params;
    const n = newsStore.findById(id);
    if (!n) {
      return res.status(404).json({ success: false, message: 'Yangilik topilmadi!' });
    }
    newsStore.delete(id);
    broadcastEvent({ type: 'NEWS_DELETED', id });
    res.json({ success: true, message: 'Kontent o‘chirildi!' });
  } catch (err) {
    res.status(500).json({ success: false, message: 'O‘chirishda xatolik yuz berdi.' });
  }
});

app.post('/api/news/:id/like', async (req, res) => {
  try {
    const { id } = req.params;
    const { userId, userName } = req.body;

    const newsItem = newsStore.findById(id);
    if (!newsItem) {
      return res.status(404).json({ success: false, message: 'Yangilik topilmadi!' });
    }

    newsItem.likesCount = (newsItem.likesCount || 0) + 1;
    newsItem.likedUsers = newsItem.likedUsers || [];
    if (userId && !newsItem.likedUsers.includes(userId)) {
      newsItem.likedUsers.push(userId);
    }
    newsStore.update(id, {
      likesCount: newsItem.likesCount,
      likedUsers: newsItem.likedUsers
    });

    let citizenUser = null;
    if (userId) citizenUser = usersStore.findById(userId);
    if (!citizenUser && userName) citizenUser = { fullName: userName };

    notifyAdminsNewsLike(newsItem, citizenUser);

    notificationsStore.insert({
      type: 'NEWS_LIKE',
      title: 'Yangilikka like bosildi',
      message: `${citizenUser ? citizenUser.fullName : 'Fuqaro'} "${newsItem.title}" yangiligiga like bosdi.`,
      newsId: newsItem.id,
      createdAt: new Date().toISOString()
    });

    broadcastEvent({
      type: 'NEWS_LIKED',
      newsId: id,
      likesCount: newsItem.likesCount,
      user: citizenUser
    });

    res.json({
      success: true,
      likesCount: newsItem.likesCount,
      message: 'Like qabul qilindi!'
    });
  } catch (err) {
    console.error('Error liking news:', err);
    res.status(500).json({ success: false, message: 'Like bosishda xatolik yuz berdi.' });
  }
});

// ----------------- ADMIN DASHBOARD & STATS ----------------- //

app.get('/api/admin/users', requireAdmin, (req, res) => {
  const users = usersStore.getAll().map(u => {
    const userAppeals = appealsStore.filter(a => String(a.userId) === String(u.id));
    const userQuestions = questionsStore.filter(q => String(q.userId) === String(u.id));

    return {
      id: u.id,
      username: u.username,
      fullName: u.fullName,
      phone: u.phone,
      role: u.role,
      deviceInfo: u.deviceInfo || u.lastDevice || 'Noma’lum',
      createdAt: u.createdAt,
      lastLogin: u.lastLogin,
      appealsCount: userAppeals.length,
      questionsCount: userQuestions.length
    };
  });

  res.json({ success: true, users });
});

app.get('/api/admin/stats', requireAdmin, (req, res) => {
  const users = usersStore.getAll();
  const appeals = appealsStore.getAll();
  const questions = questionsStore.getAll();
  const news = newsStore.getAll();

  const stats = {
    totalUsers: users.length,
    citizensCount: users.filter(u => u.role === 'citizen').length,
    adminsCount: users.filter(u => u.role === 'admin').length,
    totalAppeals: appeals.length,
    newAppeals: appeals.filter(a => a.status === 'new').length,
    answeredAppeals: appeals.filter(a => a.status === 'answered').length,
    totalQuestions: questions.length,
    answeredQuestions: questions.filter(q => q.status === 'answered').length,
    totalNews: news.length,
    totalLikes: news.reduce((acc, curr) => acc + (curr.likesCount || 0), 0),
    botUsersCount: botSessionsStore.getAll().length
  };

  res.json({ success: true, stats });
});

app.get('/api/admin/notifications', requireAdmin, (req, res) => {
  const notifications = notificationsStore.getAll().slice(0, 50);
  res.json({ success: true, notifications });
});

// ----------------- HEALTH & KEEP-ALIVE ----------------- //

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ONLINE',
    party: config.PARTY_NAME,
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    telegramBot: 'Active (@AdolatSD_bot)',
    storage: process.env.VERCEL ? 'Serverless (/tmp)' : 'Persistent Local JSON'
  });
});

// Fallback HTML routing
app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ success: false, message: 'API endpoint topilmadi' });
  }
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

app.use((err, req, res, next) => {
  console.error('[Unhandled Server Error]:', err);
  res.status(500).json({ success: false, message: 'Server ichki xatoligi yuz berdi.' });
});

if (require.main === module) {
  process.on('uncaughtException', (err) => {
    console.error('[CRITICAL UNCAUGHT EXCEPTION]:', err);
  });

  process.on('unhandledRejection', (reason) => {
    console.error('[UNHANDLED PROMISE REJECTION]:', reason);
  });

  setInterval(() => {
    http.get(`http://localhost:${config.PORT}/api/health`, () => {}).on('error', () => {});
  }, 5 * 60 * 1000);

  initBot((event) => {
    broadcastEvent(event);
  });

  server.listen(config.PORT, () => {
    console.log(`=======================================================`);
    console.log(`🏛  ${config.PARTY_NAME}`);
    console.log(`🌐  Portal ishga tushdi: http://localhost:${config.PORT}`);
    console.log(`🤖  Telegram Bot: @AdolatSD_bot faol`);
    console.log(`⚡  Real-time SSE, Adolat AI & Keep-Alive xizmati yoqildi`);
    console.log(`=======================================================`);
  });
}

module.exports = app;
