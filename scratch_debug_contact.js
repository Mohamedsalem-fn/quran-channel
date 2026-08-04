import pkg from 'whatsapp-web.js';
const { Client, LocalAuth } = pkg;
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import qrcode from 'qrcode-terminal';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));

// Clean locks
try {
    const sessionPath = path.join(__dirname, '.wwebjs_auth', 'session');
    if (fs.existsSync(sessionPath)) {
        fs.rmSync(path.join(sessionPath, 'SingletonLock'), { force: true });
        fs.rmSync(path.join(sessionPath, 'LOCK'), { force: true });
        console.log('Cleaned locks.');
    }
} catch (e) {
    console.error('Lock cleanup failed:', e.message);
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
    },
    webVersionCache: {
        type: 'remote',
        remotePath: 'https://raw.githubusercontent.com/wppconnect-team/wa-version/main/html/2.2412.54.html'
    }
});

client.on('qr', (qr) => {
    console.log('📱 QR code needed. Please scan:');
    qrcode.generate(qr, { small: true });
});

client.on('ready', async () => {
    console.log('Client is ready!');
    try {
        console.log('Admin configured number:', config.adminNumber);
        
        // Fetch by phone number
        const contact = await client.getContactById(config.adminNumber);
        console.log('--- Admin Contact ---');
        console.log('id:', contact.id);
        console.log('number:', contact.number);
        console.log('name:', contact.name);
        console.log('pushname:', contact.pushname);
        console.log('isMe:', contact.isMe);
        console.log('isUser:', contact.isUser);
        console.log('isGroup:', contact.isGroup);
        console.log('isWAContact:', contact.isWAContact);
        console.log('isMyContact:', contact.isMyContact);
        console.log('Raw contact keys:', Object.keys(contact));
        
        // Let's check the client's own contact
        const botContact = await client.getContactById(client.info.wid._serialized);
        console.log('--- Bot Contact ---');
        console.log('id:', botContact.id);
        console.log('number:', botContact.number);
        console.log('name:', botContact.name);

    } catch (err) {
        console.error('Error fetching contact:', err);
    } finally {
        await client.destroy();
        console.log('Done!');
        process.exit(0);
    }
});

client.initialize();
