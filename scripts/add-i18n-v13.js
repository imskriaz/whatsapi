#!/usr/bin/env node
/* Add the V13 real-data UI strings to all 9 non-English i18n dictionaries. */
'use strict';
const fs = require('fs');
const path = require('path');

const STRINGS = {
  /* dashboard funnel + feed + kpis */
  'Acknowledged': { es: 'Confirmados', pt: 'Confirmados', fr: 'Confirmés', de: 'Bestätigt', ru: 'Доставлено на сервер', hi: 'स्वीकृत', bn: 'স্বীকৃত', id: 'Diterima server', ar: 'تم الاستلام' },
  'Message types': { es: 'Tipos de mensajes', pt: 'Tipos de mensagens', fr: 'Types de messages', de: 'Nachrichtentypen', ru: 'Типы сообщений', hi: 'संदेश प्रकार', bn: 'বার্তার ধরন', id: 'Jenis pesan', ar: 'أنواع الرسائل' },
  'No messages yet — connect an instance to start.': { es: 'Aún no hay mensajes — conecta una instancia para empezar.', pt: 'Ainda não há mensagens — conecte uma instância para começar.', fr: 'Aucun message pour l’instant — connectez une instance pour commencer.', de: 'Noch keine Nachrichten — verbinde eine Instanz, um zu beginnen.', ru: 'Сообщений пока нет — подключите инстанс, чтобы начать.', hi: 'अभी कोई संदेश नहीं — शुरू करने के लिए एक इंस्टेंस कनेक्ट करें।', bn: 'এখনও কোনো বার্তা নেই — শুরু করতে একটি ইনস্ট্যান্স কানেক্ট করুন।', id: 'Belum ada pesan — hubungkan instance untuk mulai.', ar: 'لا رسائل بعد — اربط جهازًا للبدء.' },
  'Real traffic across all instances': { es: 'Tráfico real en todas las instancias', pt: 'Tráfego real em todas as instâncias', fr: 'Trafic réel sur toutes les instances', de: 'Echter Verkehr über alle Instanzen', ru: 'Реальный трафик по всем инстансам', hi: 'सभी इंस्टेंस पर वास्तविक ट्रैफ़िक', bn: 'সব ইনস্ট্যান্সে প্রকৃত ট্রাফিক', id: 'Lalu lintas nyata di semua instance', ar: 'حركة حقيقية عبر جميع الأجهزة' },
  'Incoming that answered your messages': { es: 'Entrantes que respondieron a tus mensajes', pt: 'Entradas que responderam às suas mensagens', fr: 'Messages reçus en réponse aux vôtres', de: 'Eingänge, die deine Nachrichten beantwortet haben', ru: 'Входящие, ответившие на ваши сообщения', hi: 'आपके संदेशों के उत्तर देने वाले आने वाले संदेश', bn: 'আপনার বার্তার উত্তর দেওয়া ইনকামিং', id: 'Pesan masuk yang menjawab pesan Anda', ar: 'الرسائل الواردة التي ردّت على رسائلك' },

  /* automations real flows */
  'Flows that reply, route, follow up and notify — the same live flows your instances run.': { es: 'Flujos que responden, enrutan y notifican — los mismos flujos activos que ejecutan tus instancias.', pt: 'Fluxos que respondem, encaminham e notificam — os mesmos fluxos ativos das suas instâncias.', fr: 'Des flux qui répondent, routent et notifient — les mêmes flux actifs que vos instances exécutent.', de: 'Flows die antworten, routen und benachrichtigen — dieselben Live-Flows deiner Instanzen.', ru: 'Потоки, которые отвечают, маршрутизируют и уведомляют — те же активные потоки ваших инстансов.', hi: 'जवाब देने, रूट करने और सूचित करने वाले फ़्लो — वही लाइव फ़्लो जो आपके इंस्टेंस चलाते हैं।', bn: 'উত্তর দেওয়া, রাউট করা ও জানানো ফ্লো — আপনার ইনস্ট্যান্স চালানো একই লাইভ ফ্লো।', id: 'Flow yang membalas, merutekan, dan memberi tahu — flow aktif yang sama di instance Anda.', ar: 'تدفقات تردّ وتوجّه وتُبلِّغ — نفس التدفقات الحية التي تعمل عليها أجهزتك.' },
  'No automation flows yet': { es: 'Aún no hay flujos de automatización', pt: 'Ainda não há fluxos de automação', fr: 'Aucun flux d’automatisation pour l’instant', de: 'Noch keine Automatisierungs-Flows', ru: 'Пока нет потоков автоматизации', hi: 'अभी कोई ऑटोमेशन फ़्लो नहीं', bn: 'এখনও কোনো অটোমেশন ফ্লো নেই', id: 'Belum ada flow otomatis', ar: 'لا تدفقات أتمتة بعد' },
  'Create your first flow': { es: 'Crea tu primer flujo', pt: 'Crie seu primeiro fluxo', fr: 'Créez votre premier flux', de: 'Ersten Flow erstellen', ru: 'Создайте первый поток', hi: 'अपना पहला फ़्लो बनाएँ', bn: 'আপনার প্রথম ফ্লো তৈরি করুন', id: 'Buat flow pertama Anda', ar: 'أنشئ تدفّقك الأول' },
  'total runs': { es: 'ejecuciones totales', pt: 'execuções totais', fr: 'exécutions totales', de: 'Läufe gesamt', ru: 'всего запусков', hi: 'कुल रन', bn: 'মোট রান', id: 'total eksekusi', ar: 'إجمالي التشغيل' },
  'never': { es: 'nunca', pt: 'nunca', fr: 'jamais', de: 'nie', ru: 'никогда', hi: 'कभी नहीं', bn: 'কখনও না', id: 'tidak pernah', ar: 'أبدًا' },
  'flow builder': { es: 'constructor de flujos', pt: 'construtor de fluxos', fr: 'constructeur de flux', de: 'Flow-Builder', ru: 'конструктор потоков', hi: 'फ़्लो बिल्डर', bn: 'ফ্লো বিল্ডার', id: 'pembuat flow', ar: 'منشئ التدفقات' },

  /* broadcasts */
  'Send to many at once — audience, delivery and replies, live per broadcast.': { es: 'Envía a muchos a la vez — audiencia, entrega y respuestas en vivo por difusión.', pt: 'Envie para muitos de uma vez — público, entrega e respostas ao vivo por transmissão.', fr: 'Envoyez à plusieurs à la fois — audience, livraison et réponses en direct par diffusion.', de: 'Sende an viele gleichzeitig — Zielgruppe, Zustellung und Antworten live pro Broadcast.', ru: 'Массовая отправка — аудитория, доставка и ответы в реальном времени.', hi: 'एक बार में कई लोगों को भेजें — प्रति ब्रॉडकास्ट ऑडियंस, डिलीवरी और उत्तर लाइव।', bn: 'একসাথে অনেককে পাঠান — প্রতিটি ব্রডকাস্টে অডিয়েন্স, ডেলিভারি ও উত্তর লাইভ।', id: 'Kirim ke banyak sekaligus — audiens, pengiriman, dan balasan langsung per siaran.', ar: 'أرسل للكثيرين دفعة واحدة — الجمهور والتسليم والردود مباشرة لكل حملة.' },
  'No broadcasts yet': { es: 'Aún no hay difusiones', pt: 'Ainda não há transmissões', fr: 'Aucune diffusion pour l’instant', de: 'Noch keine Broadcasts', ru: 'Пока нет рассылок', hi: 'अभी कोई ब्रॉडकास्ट नहीं', bn: 'এখনও কোনো ব্রডকাস্ট নেই', id: 'Belum ada siaran', ar: 'لا حملات بعد' },
  'Broadcast paused': { es: 'Difusión pausada', pt: 'Transmissão pausada', fr: 'Diffusion en pause', de: 'Broadcast pausiert', ru: 'Рассылка приостановлена', hi: 'ब्रॉडकास्ट रुका', bn: 'ব্রডকাস্ট থামানো হয়েছে', id: 'Siaran dijeda', ar: 'تم إيقاف الحملة مؤقتًا' },
  'Pick a template…': { es: 'Elige una plantilla…', pt: 'Escolha um modelo…', fr: 'Choisissez un modèle…', de: 'Vorlage wählen…', ru: 'Выберите шаблон…', hi: 'एक टेम्पलेट चुनें…', bn: 'একটি টেমপ্লেট বেছে নিন…', id: 'Pilih templat…', ar: 'اختر قالبًا…' },
  'Message template *': { es: 'Plantilla de mensaje *', pt: 'Modelo de mensagem *', fr: 'Modèle de message *', de: 'Nachrichtenvorlage *', ru: 'Шаблон сообщения *', hi: 'संदेश टेम्पलेट *', bn: 'বার্তা টেমপ্লেট *', id: 'Templat pesan *', ar: 'قالب الرسالة *' },
  'Custom rule': { es: 'Regla personalizada', pt: 'Regra personalizada', fr: 'Règle personnalisée', de: 'Eigene Regel', ru: 'Своё правило', hi: 'कस्टम नियम', bn: 'কাস্টম নিয়ম', id: 'Aturan kustom', ar: 'قاعدة مخصصة' },
  'Custom rule…': { es: 'Regla personalizada…', pt: 'Regra personalizada…', fr: 'Règle personnalisée…', de: 'Eigene Regel…', ru: 'Своё правило…', hi: 'कस्टम नियम…', bn: 'কাস্টম নিয়ম…', id: 'Aturan kustom…', ar: 'قاعدة مخصصة…' },
  'All contacts': { es: 'Todos los contactos', pt: 'Todos os contatos', fr: 'Tous les contacts', de: 'Alle Kontakte', ru: 'Все контакты', hi: 'सभी संपर्क', bn: 'সব পরিচিতি', id: 'Semua kontak', ar: 'كل جهات الاتصال' },
  'Customers': { es: 'Clientes', pt: 'Clientes', fr: 'Clients', de: 'Kunden', ru: 'Клиенты', hi: 'ग्राहक', bn: 'গ্রাহক', id: 'Pelanggan', ar: 'العملاء' },
  'Leads': { es: 'Prospectos', pt: 'Potenciais', fr: 'Prospects', de: 'Leads', ru: 'Лиды', hi: 'लीड्स', bn: 'লিড', id: 'Prospek', ar: 'العملاء المحتملون' },
  'Prospects': { es: 'Oportunidades', pt: 'Oportunidades', fr: 'Opportunités', de: 'Interessenten', ru: 'Проспекты', hi: 'संभावित ग्राहक', bn: 'সম্ভাব্য গ্রাহক', id: 'Calon pelanggan', ar: 'المستبصرون' },
  'Churned': { es: 'Perdidos', pt: 'Perdidos', fr: 'Perdus', de: 'Abgewandert', ru: 'Отток', hi: 'चर्न हुए', bn: 'হারানো', id: 'Beralih', ar: 'متوقفون' },
  'Silent 60+ days': { es: 'Silenciosos 60+ días', pt: 'Silenciosos 60+ dias', fr: 'Silencieux depuis 60+ jours', de: 'Stille über 60 Tage', ru: 'Молчат 60+ дней', hi: '60+ दिन से शांत', bn: '৬০+ দিন নীরব', id: 'Diam 60+ hari', ar: 'صامتون لأكثر من 60 يومًا' },
  'Pick a message template first': { es: 'Elige primero una plantilla de mensaje', pt: 'Escolha um modelo de mensagem primeiro', fr: 'Choisissez d’abord un modèle de message', de: 'Wähle zuerst eine Nachrichtenvorlage', ru: 'Сначала выберите шаблон сообщения', hi: 'पहले एक संदेश टेम्पलेट चुनें', bn: 'প্রথমে একটি বার্তা টেমপ্লেট বেছে নিন', id: 'Pilih templat pesan dulu', ar: 'اختر قالب رسالة أولاً' },
};

const DIR = path.join(process.cwd(), 'public', 'i18n');
const langs = ['es', 'pt', 'fr', 'de', 'ru', 'hi', 'bn', 'id', 'ar'];
for (const lang of langs) {
  const file = path.join(DIR, `${lang}.json`);
  const dict = JSON.parse(fs.readFileSync(file, 'utf8'));
  let added = 0;
  for (const [en, translations] of Object.entries(STRINGS)) {
    const tr = translations[lang];
    if (!tr) continue;
    if (dict[en] === undefined) { dict[en] = tr; added += 1; }
  }
  fs.writeFileSync(file, JSON.stringify(dict, null, 2) + '\n');
  console.log(`${lang}: +${added} entries (total ${Object.keys(dict).length})`);
}
console.log('i18n update complete.');
