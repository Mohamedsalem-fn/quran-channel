import pkg from 'whatsapp-web.js';
const { Client, LocalAuth, MessageMedia } = pkg;
import qrcode from 'qrcode-terminal';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';
import axios from 'axios';
import { surahs } from './surahs.js';

// ESM path setup
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 🧹 تنظيف أقفال الجلسة العالقة لتجنب أخطاء فتح المتصفح
const sessionPath = path.join(__dirname, '.wwebjs_auth', 'session');
try {
    if (fs.existsSync(sessionPath)) {
        execSync(`find "${sessionPath}" -name "LOCK" -delete 2>/dev/null`);
        execSync(`find "${sessionPath}" -name "SingletonLock" -delete 2>/dev/null`);
        console.log('🧹 تم تنظيف ملفات LOCK و SingletonLock العالقة بنجاح.');
    }
} catch (e) {
    console.error('⚠️ تحذير أثناء تنظيف ملفات القفل:', e.message);
}

// ⚙️ دوال إدارة الإعدادات والحالة
function loadConfig() {
    return JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
}

function saveConfig(config) {
    fs.writeFileSync(path.join(__dirname, 'config.json'), JSON.stringify(config, null, 2), 'utf8');
}

function loadProgress() {
    return JSON.parse(fs.readFileSync(path.join(__dirname, 'progress.json'), 'utf8'));
}

function saveProgress(progress) {
    fs.writeFileSync(path.join(__dirname, 'progress.json'), JSON.stringify(progress, null, 2), 'utf8');
}

// تحميل الإعدادات الأولية
let config = loadConfig();
let loopTimeout = null;
let isPaused = true; // ⏸️ يبدأ متوقفاً مؤقتاً لتجنب الإرسال التلقائي فوراً
let isProcessing = false;

// 📥 دالة تحميل الملف مع محاولات إعادة الاتصال
async function downloadFile(url, destPath) {
    const writer = fs.createWriteStream(destPath);
    const response = await axios({
        url,
        method: 'GET',
        responseType: 'stream',
        timeout: 60000 // 1 minute timeout
    });
    response.data.pipe(writer);
    return new Promise((resolve, reject) => {
        writer.on('finish', resolve);
        writer.on('error', reject);
    });
}

async function downloadWithRetry(url, destPath, retries = 3) {
    for (let i = 0; i < retries; i++) {
        try {
            await downloadFile(url, destPath);
            return;
        } catch (err) {
            if (i === retries - 1) throw err;
            console.warn(`⚠️ فشل تحميل الملف (محاولة ${i + 1}/${retries}): ${err.message}. إعادة المحاولة بعد 5 ثوانٍ...`);
            await new Promise(resolve => setTimeout(resolve, 5000));
        }
    }
}

// 🔄 دالة ضغط وتحسين ملف الـ MP3 لضمان التوافق التام كـ Voice Note (أقل من 16MB)
function optimizeMp3(inputPath, outputPath) {
    console.log('🔄 جاري ضغط وتحسين ملف MP3 ليناسب قيود الفويس نوت (مكثف)...');

    // تم خفض الـ bitrate إلى 12k والـ sample rate إلى 24000 لضمان حجم صغير جداً لأطول السور
    execSync(
        `ffmpeg -y -i "${inputPath}" -ac 1 -ar 24000 -c:a libopus -b:a 12k -vbr on -application voip "${outputPath}"`,
        { stdio: 'pipe' }
    );

    const stats = fs.statSync(outputPath);
    const sizeMB = stats.size / (1024 * 1024);
    console.log(`✅ تم ضغط وتحسين الملف بنجاح: (${sizeMB.toFixed(2)} MB)`);

    // التحقق الصارم من حد الفويس نوت في واتساب (16 ميجابايت)
    if (sizeMB > 15.8) {
        console.warn(`⚠️ تنبيه: الحجم (${sizeMB.toFixed(2)} MB) قريب جداً من الحد الأقصى، جاري محاولة ضغط قصوى...`);
        execSync(
            `ffmpeg -y -i "${inputPath}" -ac 1 -ar 16000 -c:a libopus -b:a 8k -vbr on -application voip "${outputPath}"`,
            { stdio: 'pipe' }
        );
        const finalStats = fs.statSync(outputPath);
        const finalSizeMB = finalStats.size / (1024 * 1024);
        console.log(`♻️ إعادة الضغط القصوى نجحت: (${finalSizeMB.toFixed(2)} MB)`);

        if (finalSizeMB > 15.8) {
            throw new Error(`حجم الملف حتى بعد الضغط الأقصى (${finalSizeMB.toFixed(2)} MB) يتجاوز حد الفويس نوت (16 MB).`);
        }
        return finalSizeMB;
    }

    return sizeMB;
}

// ============================================
// 🔧 إعداد وتكوين عميل واتساب
// ============================================
const client = new Client({
    authStrategy: new LocalAuth({
        dataPath: path.join(__dirname, '.wwebjs_auth')
    }),
    puppeteer: {
        headless: true,
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-accelerated-2d-canvas',
            '--no-first-run',
            '--no-zygote'
        ],
        executablePath: process.env.CHROME_BIN || undefined
    },
    webVersionCache: {
        type: 'remote',
        remotePath: 'https://raw.githubusercontent.com/wppconnect-team/wa-version/main/html/2.2412.54.html'
    }
});

// عرض رمز QR للمصادقة
client.on('qr', (qr) => {
    console.log('📱 يرجى مسح رمز QR التالي لربط الحساب:');
    qrcode.generate(qr, { small: true });
});

// العميل جاهز للعمل
client.on('ready', async () => {
    console.log('✅ العميل جاهز ومتصل بنجاح!');

    // تحديث الإعدادات للتأكد من قراءة أحدث القيم
    config = loadConfig();

    // إرسال إشعار للمشرف عند التشغيل
    try {
        await client.sendMessage(config.adminNumber, '🚀 تم تشغيل بوت قناة القرآن الكريم بنجاح وهو جاهز للعمل الآن!');
    } catch (e) {
        console.error('⚠️ فشل إرسال إشعار التشغيل للمشرف:', e.message);
    }

    // بدء حلقة الإرسال التلقائي
    startProcessingLoop();
});

// ============================================
// 💬 استقبال الأوامر من المشرف
// ============================================
client.on('message_create', async (msg) => {
    config = loadConfig();

    console.log(`📩 [رسالة جديدة] من: ${msg.from} | إلى: ${msg.to} | نص: ${msg.body} | من جهتي: ${msg.fromMe}`);

    // 🔍 طباعة تفاصيل الاقتباس/الرد للتحليل
    if (msg.hasQuotedMsg) {
        console.log(`🔍 [تفاصيل الاقتباس] الرسالة تحتوي على رد/اقتباس.`);
        try {
            const quotedMsg = await msg.getQuotedMessage();
            console.log(`💬 نص الرسالة المقتبسة: ${quotedMsg ? quotedMsg.body : 'لا يوجد نص (قد تكون ميديا)'}`);
            if (quotedMsg) {
                console.log(`🆔 معرف الرسالة المقتبسة:`, JSON.stringify(quotedMsg.id, null, 2));
                console.log(`📦 بيانات الرسالة المقتبسة الخام (quotedMsg._data):`, JSON.stringify(quotedMsg._data, null, 2));
            }
        } catch (e) {
            console.error('⚠️ فشل جلب الرسالة المقتبسة:', e.message);
        }
        console.log(`📦 بيانات الرسالة الحالية الخام (msg._data):`, JSON.stringify({
            quotedMsg: msg._data.quotedMsg,
            quotedStanzaID: msg._data.quotedStanzaID,
            quotedParticipant: msg._data.quotedParticipant
        }, null, 2));
    }

    // التحقق مما إذا كانت الرسالة من المشرف أو من حساب البوت نفسه بطريقة قوية
    let isAdmin = false;
    try {
        const cleanAdminNumber = config.adminNumber.replace('@c.us', '').trim();
        const botNumber = client.info?.wid?.user;
        const senderId = msg.author || msg.from;

        if (msg.fromMe && botNumber === cleanAdminNumber) {
            isAdmin = true;
        } else if (senderId === config.adminNumber || senderId.replace('@c.us', '').trim() === cleanAdminNumber) {
            isAdmin = true;
        } else {
            const contact = await msg.getContact();
            if (contact && contact.number === cleanAdminNumber) {
                isAdmin = true;
            } else if (senderId.endsWith('@lid') && typeof client.getContactLidAndPhone === 'function') {
                try {
                    const mapping = await client.getContactLidAndPhone([senderId]);
                    if (mapping && mapping[0] && mapping[0].pn) {
                        const resolvedPn = mapping[0].pn;
                        if (resolvedPn === config.adminNumber || resolvedPn.replace('@c.us', '').trim() === cleanAdminNumber) {
                            isAdmin = true;
                        }
                    }
                } catch (lidErr) {
                    console.error('⚠️ فشل مطابقة الـ LID:', lidErr.message);
                }
            }
        }
    } catch (err) {
        console.error('⚠️ خطأ أثناء التحقق من هوية المرسل:', err.message);
    }

    if (!isAdmin) return;

    const text = msg.body.trim();

    if (text === '!حالة') {
        const progress = loadProgress();
        const activeReciter = config.reciters[config.activeReciterIndex];
        const surah = surahs[progress.currentSurahIndex - 1];

        const memory = process.memoryUsage();
        const rss = (memory.rss / 1024 / 1024).toFixed(2);
        const heapUsed = (memory.heapUsed / 1024 / 1024).toFixed(2);

        await msg.reply(
            `📊 *حالة بوت قناة القرآن الكريم:*\n\n` +
            `🎙️ *القارئ الحالي:* ${activeReciter.name}\n` +
            `📖 *السورة القادمة:* سورة ${surah ? surah.name : 'مكتمل'}\n` +
            `🔢 *رقم السورة:* ${progress.currentSurahIndex} / 114\n` +
            `⏱️ *الفاصل الزمني:* ${config.delayMinutes} دقيقة\n` +
            `🔧 *الحالة التلقائية:* ${isPaused ? '⏸️ متوقف مؤقتاً' : '▶️ يعمل ونشط'}\n` +
            `⏳ *حالة المعالجة:* ${isProcessing ? '🔄 قيد المعالجة الآن' : '🟢 جاهز'}\n` +
            `💾 *استهلاك الذاكرة:* RSS: ${rss} MB | Heap: ${heapUsed} MB`
        );
    }
    else if (text === '!توقف') {
        isPaused = true;
        await msg.reply('⏸️ تم إيقاف الإرسال التلقائي مؤقتاً.');
    }
    else if (text === '!ابدأ') {
        isPaused = false;
        await msg.reply('▶️ تم استئناف الإرسال التلقائي.');
        startProcessingLoop();
    }
    else if (text === '!إرسال_الآن') {
        await msg.reply('⏳ جاري تحميل ومعالجة وإرسال السورة التالية الآن...');
        try {
            await processSingleSurah();
        } catch (err) {
            await msg.reply(`❌ فشل الإرسال: ${err.message}`);
        }
    }
    else if (text === '!تخطي') {
        const progress = loadProgress();
        const currentConfig = loadConfig();
        const oldSurah = surahs[progress.currentSurahIndex - 1];

        progress.currentSurahIndex++;
        if (progress.currentSurahIndex > 114) {
            const nextIndex = currentConfig.activeReciterIndex + 1;
            if (nextIndex < currentConfig.reciters.length) {
                currentConfig.activeReciterIndex = nextIndex;
                saveConfig(currentConfig);
                progress.currentSurahIndex = 1;
                progress.completedSurahs = [];
                const nextReciter = currentConfig.reciters[nextIndex];
                await msg.reply(`🔄 تم تخطي السورة الأخيرة والانتقال للقارئ التالي: *${nextReciter.name}*`);
            } else {
                await msg.reply(`🏁 تم تخطي السورة الأخيرة والانتهاء من جميع السور لجميع القراء المتاحين!`);
                isPaused = true;
            }
        } else {
            const newSurah = surahs[progress.currentSurahIndex - 1];
            await msg.reply(`⏭️ تم تخطي سورة ${oldSurah ? oldSurah.name : ''}. السورة القادمة الآن هي: *سورة ${newSurah.name}*`);
        }
        saveProgress(progress);
    }
});

// ============================================
// 🎙️ دالة تحميل وتجهيز وإرسال سورة واحدة
// ============================================
async function processSingleSurah() {
    if (isProcessing) {
        throw new Error('البوت مشغول حالياً بمعالجة وإرسال سورة أخرى.');
    }

    isProcessing = true;
    let tempMp3 = '';
    let tempOptimizedMp3 = '';

    try {
        const currentConfig = loadConfig();
        const currentProgress = loadProgress();

        if (currentProgress.currentSurahIndex > 114) {
            // الانتقال للقارئ التالي
            const nextIndex = currentConfig.activeReciterIndex + 1;
            if (nextIndex < currentConfig.reciters.length) {
                currentConfig.activeReciterIndex = nextIndex;
                saveConfig(currentConfig);

                currentProgress.currentSurahIndex = 1;
                currentProgress.completedSurahs = [];
                saveProgress(currentProgress);

                const nextReciter = currentConfig.reciters[nextIndex];
                await client.sendMessage(currentConfig.adminNumber, `🔄 تم الانتهاء من كامل المصحف للقارئ السابق. جاري البدء في رفع تلاوات القارئ الجديد: *${nextReciter.name}*`);
            } else {
                await client.sendMessage(currentConfig.adminNumber, `🏁 تم الانتهاء من جميع السور لجميع القراء المتاحين في قائمة الإعدادات!`);
                isPaused = true;
                return;
            }
        }

        const activeReciter = currentConfig.reciters[currentConfig.activeReciterIndex];
        const surah = surahs[currentProgress.currentSurahIndex - 1];

        if (!surah) {
            throw new Error(`لم يتم العثور على سورة بالرقم: ${currentProgress.currentSurahIndex}`);
        }

        console.log(`🚀 البدء في معالجة: سورة ${surah.name} بصوت ${activeReciter.name}`);

        const surahStr = String(surah.id).padStart(3, '0');
        const mp3Url = `${activeReciter.server}${surahStr}.mp3`;

        tempMp3 = path.join(__dirname, `temp_${surahStr}.mp3`);
        tempOptimizedMp3 = path.join(__dirname, `temp_${surahStr}_opt.opus`);

        // 1. تحميل الملف
        console.log(`📥 جاري تحميل الملف الصوتي: ${mp3Url}`);
        await downloadWithRetry(mp3Url, tempMp3);

        // 2. ضغط وتحسين ملف الـ MP3 لضمان حجم متوافق وسريع
        optimizeMp3(tempMp3, tempOptimizedMp3);

        // 3. تجهيز الميديا للواتساب
        console.log('📎 جاري تحضير ملف الميديا...');
        const media = MessageMedia.fromFilePath(tempOptimizedMp3);

        // 4. إرسال ملف الصوت إلى القناة (معطلين خيار الإرسال كفويس نوت لتجنب القيود)
        console.log(`📤 جاري إرسال سورة ${surah.name} للقناة...`);
        const mediaMsg = await client.sendMessage(currentConfig.channelId, media, {
            sendAudioAsVoice: true,
            sendSeen: false
        });

        // 5. إرسال النص التعريفي للسورة (كرد على ملف الصوت)
        console.log('📤 جاري إرسال النص التعريفي كرد على ملف الصوت...');
        const messageText = `📖 *سورة ${surah.name}*\n` +
            `🎙️ *بصوت الشيخ:* ${activeReciter.name}\n` +
            `🕋 *النوع:* ${surah.type}\n` +
            `🔢 *عدد آياتها:* ${surah.verses} آية\n\n` +
            `🌿 تلاوة خاشعة مباركة.. نسأل الله أن يجعل القرآن العظيم ربيع قلوبنا ونور صدورنا وجلاء أحزاننا.`;

        if (mediaMsg && mediaMsg.id && mediaMsg.id.id) {
            try {
                // استخدام extraOptions لتخطي قيود الرد في القنوات بـ whatsapp-web.js
                await client.sendMessage(currentConfig.channelId, messageText, {
                    extraOptions: {
                        quotedParticipant: currentConfig.channelId,
                        quotedStanzaID: mediaMsg.id.id,
                        quotedMsg: {
                            type: mediaMsg.type || 'audio',
                            body: mediaMsg.body || ''
                        }
                    }
                });
                console.log('✅ تم إرسال النص التعريفي كرد بنجاح (عبر extraOptions).');
            } catch (replyErr) {
                console.error('⚠️ فشل إرسال الرد عبر extraOptions، جاري إرساله كرسالة عادية:', replyErr.message);
                await client.sendMessage(currentConfig.channelId, messageText);
            }
        } else {
            await client.sendMessage(currentConfig.channelId, messageText);
        }

        // 6. تحديث الحالة
        currentProgress.completedSurahs.push(surah.id);
        currentProgress.currentSurahIndex++;
        currentProgress.lastRunTimestamp = new Date().toISOString();
        saveProgress(currentProgress);

        // 7. إشعار للمشرف بالنجاح
        await client.sendMessage(currentConfig.adminNumber, `✅ تم إرسال *سورة ${surah.name}* بصوت *${activeReciter.name}* إلى القناة بنجاح!`);
        console.log(`✅ تم الانتهاء بنجاح من إرسال سورة ${surah.name}`);

    } catch (error) {
        console.error('❌ خطأ في معالجة وإرسال السورة:', error);
        throw error;
    } finally {
        // تنظيف الملفات المؤقتة
        try {
            if (tempMp3 && fs.existsSync(tempMp3)) fs.unlinkSync(tempMp3);
            if (tempOptimizedMp3 && fs.existsSync(tempOptimizedMp3)) fs.unlinkSync(tempOptimizedMp3);
            console.log('🧹 تم تنظيف الملفات المؤقتة بنجاح.');
        } catch (cleanupErr) {
            console.error('⚠️ خطأ أثناء تنظيف الملفات المؤقتة:', cleanupErr.message);
        }
        isProcessing = false;
    }
}

// ============================================
// ⏱️ الحلقة الزمنية للإرسال التلقائي
// ============================================
async function startProcessingLoop() {
    if (loopTimeout) {
        clearTimeout(loopTimeout);
    }

    if (isPaused) {
        console.log('⏸️ البوت متوقف مؤقتاً تلقائياً. بانتظار أمر التفعيل (!ابدأ)...');
        loopTimeout = setTimeout(startProcessingLoop, 60000); // التحقق كل دقيقة
        return;
    }

    try {
        await processSingleSurah();
    } catch (err) {
        console.error('❌ خطأ في حلقة الإرسال التلقائي:', err.message);
        try {
            const currentConfig = loadConfig();
            await client.sendMessage(currentConfig.adminNumber, `⚠️ فشل الإرسال التلقائي:\n📋 التفاصيل: ${err.message}\nسيعيد البوت المحاولة في الدورة القادمة.`);
        } catch (e) {
            console.error('⚠️ فشل إرسال تنبيه الخطأ للمشرف:', e.message);
        }
    }

    // قراءة أحدث تكوين للفاصل الزمني
    const currentConfig = loadConfig();
    const delayMs = currentConfig.delayMinutes * 60 * 1000;
    console.log(`💤 الانتظار لمدة ${currentConfig.delayMinutes} دقيقة قبل السورة التالية...`);
    loopTimeout = setTimeout(startProcessingLoop, delayMs);
}

// بدء تشغيل البوت
console.log('🚀 جاري تشغيل عميل واتساب لقناة القرآن الكريم...');
client.initialize();
