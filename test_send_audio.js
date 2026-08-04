import pkg from 'whatsapp-web.js';
const { Client, LocalAuth, MessageMedia } = pkg;
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import https from 'https';
import { execSync } from 'child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function downloadFile(url, dest) {
    return new Promise((resolve, reject) => {
        const file = fs.createWriteStream(dest);
        https.get(url, (response) => {
            if (response.statusCode !== 200) {
                reject(new Error(`Failed to download: ${response.statusCode}`));
                return;
            }
            response.pipe(file);
            file.on('finish', () => {
                file.close(resolve);
            });
        }).on('error', (err) => {
            fs.unlink(dest, () => {});
            reject(err);
        });
    });
}

function convertToOggOpus(inputPath, outputPath) {
    console.log('🔄 Converting to OGG Opus via ffmpeg...');
    execSync(
        `ffmpeg -y -i "${inputPath}" -ac 1 -ar 48000 -c:a libopus -b:a 24k -vbr on -application voip "${outputPath}"`,
        { stdio: 'pipe' }
    );
    const stats = fs.statSync(outputPath);
    console.log(`✅ Conversion finished. Size: ${(stats.size / 1024 / 1024).toFixed(2)} MB`);
}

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
    }
});

client.on('qr', () => {
    console.log('📷 QR code required. Session expired.');
});

client.on('ready', async () => {
    console.log('✅ Client is ready!');
    
    const channelId = '120363407625954889@newsletter';
    const testMp3 = path.join(__dirname, 'test_fatihah.mp3');
    const testOgg = path.join(__dirname, 'test_fatihah.ogg');
    
    try {
        console.log('📥 Downloading test MP3...');
        await downloadFile('https://server12.mp3quran.net/maher/001.mp3', testMp3);
        console.log('✅ Download complete.');
        
        // Convert to OGG Opus
        convertToOggOpus(testMp3, testOgg);

        // Test 1: Send OGG Opus with sendAudioAsVoice: true
        console.log('\n--- TEST 1: Sending OGG Opus with sendAudioAsVoice: true ---');
        try {
            const mediaOgg = MessageMedia.fromFilePath(testOgg);
            mediaOgg.mimetype = 'audio/ogg; codecs=opus';
            const res1 = await client.sendMessage(channelId, mediaOgg, { sendAudioAsVoice: true });
            console.log('🎉 TEST 1 SUCCESS! Msg ID:', res1?.id?._serialized);
        } catch (err) {
            console.error('❌ TEST 1 FAILED:', err.message);
            if (err.stack) console.error(err.stack);
        }

        // Test 2: Send OGG Opus with sendAudioAsVoice: false
        console.log('\n--- TEST 2: Sending OGG Opus with sendAudioAsVoice: false ---');
        try {
            const mediaOgg = MessageMedia.fromFilePath(testOgg);
            mediaOgg.mimetype = 'audio/ogg; codecs=opus';
            const res2 = await client.sendMessage(channelId, mediaOgg, { sendAudioAsVoice: false });
            console.log('🎉 TEST 2 SUCCESS! Msg ID:', res2?.id?._serialized);
        } catch (err) {
            console.error('❌ TEST 2 FAILED:', err.message);
        }

        // Test 3: Send original MP3 with sendAudioAsVoice: false (as standard audio)
        console.log('\n--- TEST 3: Sending original MP3 with sendAudioAsVoice: false ---');
        try {
            const mediaMp3 = MessageMedia.fromFilePath(testMp3);
            const res3 = await client.sendMessage(channelId, mediaMp3, { sendAudioAsVoice: false });
            console.log('🎉 TEST 3 SUCCESS! Msg ID:', res3?.id?._serialized);
        } catch (err) {
            console.error('❌ TEST 3 FAILED:', err.message);
        }

    } catch (err) {
        console.error('❌ General error:', err);
    } finally {
        if (fs.existsSync(testMp3)) fs.unlinkSync(testMp3);
        if (fs.existsSync(testOgg)) fs.unlinkSync(testOgg);
        console.log('👋 Destroying client...');
        await client.destroy();
        process.exit(0);
    }
});

console.log('🚀 Initializing client...');
client.initialize();
