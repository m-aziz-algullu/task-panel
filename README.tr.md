# Task Panel

[![CI](https://github.com/m-aziz-algullu/task-panel/actions/workflows/ci.yml/badge.svg)](https://github.com/m-aziz-algullu/task-panel/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[English](README.md) · **Türkçe**

Küçük bir ekibin ve bir yapay zekâ ajanının aynı tasklar üzerinde çalıştığı, kendi sunucuna kurduğun bir kanban panosu. Admin işi planlar; çalışanlar hesaplarını kendileri açar, üstlenmek istedikleri taskları bildirir ve ilerletir; gömülü ajan ise kendisine verilen tasklar üzerinde, Claude üyeliğinle ya da seçtiğin sağlayıcının API key'iyle çalışır. Her taskın kendi renklerinle etiketleri, story point'leri, bir günü ve son tarihi var; zamanlanmış rutinler senin yerine task oluşturur; biten tasklar gece yarısı panodan kalkıp gün gün listelenen bir arşive geçer; birinin ya da ajanın sana ihtiyacı olduğunda anlık bildirim gelir.

![Pano](docs/screenshots/board-light.png)

| Koyu tema | Task detayı | Tamamlananlar (gün gün) | Zamanlanmış bir rutin |
| --- | --- | --- | --- |
| ![Koyu temada pano](docs/screenshots/board-dark.png) | ![Task penceresi](docs/screenshots/task-light.png) | ![Tamamlanan tasklar](docs/screenshots/completed-dark.png) | ![Zamanlanmış rutin](docs/screenshots/routine-light.png) |

## Özellikler

- **Admin ve çalışanlar:** herkes kullanıcı adı ve şifreyle girer. İlk hesap admin'indir; ondan sonra kaydolan herkes çalışandır. Admin planlar, atar ve onaylar; çalışanlar kendi taskları üzerinde çalışır, gerisi için talepte bulunur. Üzerinde açık task olmayan çalışana pano, admin'iyle görüşmesini söyler. [Admin ve çalışanlar](#admin-ve-çalışanlar) bölümüne bak.
- **Talepler:** çalışan, kimsede olmayan bir taskı üstlenmek ya da bir taskın ajana verilmesini istemek için talepte bulunur. Admin **Talepler** sayfasında ya da taskın içinde onaylar veya reddeder; o zamana kadar taskta hiçbir şey değişmez, ajan da başlamaz.
- **Pano:** dört sabit kolon (Backlog, In Progress, Pending, Done). Kolonlar arasında ve kolon içinde sürükle-bırak; fare, dokunmatik ve klavyeyle çalışır. Açık bir sayfa, başkalarının ve ajanın yaptıklarını birkaç saniye içinde kendiliğinden gösterir.
- **Task:** başlık, açıklama, gün, son tarih, story point (1, 2, 3, 5, 8, 13, 21), etiketler ve taskı yürüten bir kişi. Kartta etiketler, o kişi, gün, son tarih (kısa biçimde, ör. *23 Kas*; tam tarih üzerine gelince), `#id` ve puan görünür. Kartın alt satırı bir tarihi ya da puan rozetini asla ikiye bölmez: yer yetmezse tarihler ve `#id`/puan grubu bütün hâlinde alt satıra geçer. Günü geçmiş açık taskların günü kırmızı yazılır.
- **Son tarih:** her taskın bir son tarihi vardır (varsayılan bugün; *Bugün*, *Yarın* ve *1 hafta sonra* tek tıkla seçilir). Son tarihten iki gün önce açık bir taskın kartında son tarihin yanında turuncu bir ışık yanar, tarih geçince kırmızıya döner. Rutinlerden oluşan tasklar oluşturuldukları gün bitmelidir; ajan da son tarihi prompt'ta görür.
- **Zengin metin açıklama** (Jira gibi): başlıklar, kalın/italik/altı çizili/üstü çizili, yazı rengi ve vurgu, madde ve numaralı listeler, yapılacaklar listesi, alıntı, kod, link, tablo ve ayırıcı. Markdown kısayolları (`# `, `- `, `[ ] `, `**kalın**`…), `/` ile hızlı ekleme menüsü, link için `Ctrl+K`, açmak için `Ctrl`+tık.
- **Yorumlar:** her taskta üzerinde çalışanların, ajanın ve sistemin yorumları (örneğin bir ajan çalışmasının neden durduğu).
- **Etiketler:** isim ve istediğin renk. Panoyu kişiye ve etikete göre filtreleyebilir ya da metinle arayabilirsin.
- **Gün sonu:** Done'a taşınan tasklar gece yarısına kadar (`APP_TIMEZONE`'a göre) panoda kalır, sonra **Tamamlananlar** sayfasına geçer. Orada gün gün ve panodakiyle aynı kart boyutunda listelenir; son 7 ya da 30 güne veya bir aya bakabilirsin. Açık sekme gece yarısı kendini yeniler. Başka bir güne planlanmış bir taskı Done'a taşıyınca, o günde mi tamamlandı sayılacağı yoksa bugüne mi taşınacağı sorulur.
- **Rutinler:** panonun sonunda, tekrarlayan işler için bir kolon. Her rutin bir başlık ve Markdown notlardan oluşur. Task değildirler, yani durumları, günleri ya da puanları yoktur. Bir rutine zamanlama verirsen (her gün, seçtiğin günler ya da bir cron ifadesi, `APP_TIMEZONE` saatiyle) zamanı her geldiğinde Task Panel ondan bir task oluşturur, notları da açıklaması olur; *Task'ı ajana ver* seçiliyse o task varsayılan ayarlarla ajana da gider (ör. her sabah haber özeti). Sunucu kapalıyken kaçan zamanlar telafi edilmez: tek bir task oluşur, zamanlama kaldığı yerden devam eder. *Şimdi task oluştur* rutini zamanlamasına dokunmadan bir kez çalıştırır.
- **Yapay zekâ ajanı (isteğe bağlı):** varsayılan Docker imajında tasklarının üzerinde çalışan bir [OpenClaw](https://openclaw.ai) ajanı gelir. **Claude üyeliğinle** ya da bir **API key** ile çalışır, ikisi arasında istediğin zaman geçersin; [Ajanın iki yöntemi](#ajanın-iki-yöntemi) bölümüne bak.
  - Taskta **Ajana ver** bir çalışmayı kuyruğa ekler: task In Progress'e geçer, ajan raporunu yorum olarak yazar ve taskı ilerletir (Pending'e). Her çalışmanın kendi modeli, düşünme seviyesi, süre sınırı ve token bütçesi vardır (Basit, Orta ya da Zor; ajanın uyduğu yumuşak bir bütçe ya da Task Panel'in uyguladığı sert bir bütçe). Çalışma ancak ajanın raporu bitti diyorsa tamamlanmış sayılır; `RESULT:` satırı olmayan bir rapor takıldı sayılır, böylece sen bakarsın. Bir çalışmayı durdurmak ya da taskını silmek, çalışma daha başlarken bile ajanı OpenClaw'da da durdurur.
  - Ajanın üzerinde çalıştığı bir taska admin'in yazdığı yorum aynı konuşmayı sürdürür.
  - **Ajan** sayfası hangi yöntemin aktif olduğunu, çalışıp çalışmadığını ve ajanın o an ne yaptığını canlı gösterir. Yöntemleri kurmak, aralarında geçmek ve OpenClaw'ın kendi arayüzünü açmak da bu sayfadan yapılır.
- **Anlık bildirimler:** *Ayarlar*'dan her tarayıcı ya da telefon için ayrı açılır; ajan bir taskı bitirdiğinde ya da durup seni beklediğinde (takıldığında, bütçesi ya da süresi bittiğinde, hata aldığında) raporunun başıyla birlikte bildirim gelir. Yeni talepler admin'e, taleplerin sonucu ve kendisine atanan tasklar da çalışana bildirilir. Bildirime tıklayınca task açılır. Standart Web Push (VAPID, üçüncü parti hesap gerekmez) ve yeniden deneme sayesinde bildirim yeniden başlatmada ya da bildirim servisindeki bir aksaklıkta kaybolmaz. [Bildirimler](#bildirimler) bölümüne bak.
- **Yedekleme ve geri yükleme:** *Ayarlar* sayfası oluşturduğun her şeyi (etiketleri ve yorumlarıyla tasklar, etiketler, rutinler ve ajan ayarları) tek bir JSON dosyası olarak indirir, paneli de böyle bir dosyadan tek adımda geri yükler. Geri yükleme panoyu baştan kurar, her `#id` aynı kalır; aktif bir ajan çalışması varken yapılmaz. Bir taskın ve yorumun kime ait olduğu kullanıcı adıyla saklanır. Hesaplar, talepler, API key'ler ve ajan çalışma geçmişi dahil değildir.
- **Türkçe ve İngilizce** arayüz. Tarayıcı diline göre seçilir, header'dan değiştirilebilir.
- Açık ve koyu tema.
- Kısayollar: `N` yeni task, `/` arama, `Ctrl+Enter` kaydet, `Esc` kapat. Task penceresi yalnızca × düğmesiyle ya da `Esc` ile kapanır; yanına yanlışlıkla tıklamak yazdıklarını kaybettirmez.
- **Korumalı kurulum, deneme sınırı olan giriş** ([Kayıt nasıl çalışır](#kayıt-nasıl-çalışır)).

## Admin ve çalışanlar

Rol, sunucuda her işlemde ve her istekte kontrol edilir; butonların gizlenmesi yalnızca sayfayı sade tutmak içindir.

| | Admin | Çalışan |
| --- | --- | --- |
| Panoyu, arşivi ve yorumları görür | Evet | Evet |
| Task oluşturur, düzenler, atar, siler; etiketleri ve rutinleri yönetir | Evet | Hayır |
| Taskın durumunu değiştirir, yorum yazar | Her taskta | Kendi yürüttüğü tasklarda |
| Taskı üstlenme | Doğrudan istediği kişiye atar | Talep eder, admin onaylar |
| Taskı ajana verme | Doğrudan | Talep eder, admin onaylar |
| Talepler sayfası | Herkesin taleplerini yanıtlar | Kendi taleplerini izler ve geri çeker |
| Ekip ve Ajan sayfaları, yedekler | Evet | Hayır |

Çalışan bir taskı açar, onu üstlenmek ya da ajana verdirmek istediğini bildirir:

![Çalışan bir taskı üstlenmek ya da ajana verdirmek için talepte bulunuyor](docs/screenshots/agent-request-light.png)

Admin bekleyenleri **Talepler** sayfasında, kartın üzerinde ve taskın içinde görür, tek tıkla yanıtlar. Bir taskı birine vermek, o task için bekleyen bütün üstlenme taleplerini yanıtlamış olur.

| Talepler | Ekip |
| --- | --- |
| ![Talepler sayfası](docs/screenshots/requests-light.png) | ![Ekip sayfası](docs/screenshots/team-light.png) |

**Ekip** sayfasında admin kimlerin katıldığını ve üzerlerinde ne olduğunu görür, kayıt adresini kopyalar, hesapları kapatır ya da yeniden açar. Hesabı kapatılan kişinin her cihazda oturumu kapanır; bitmemiş taskları kimseye atanmamış olur, bekleyen talepleri kapanır. Bitirdiği işler ve yorumları adıyla kalır.

## Yedekleme ve geri yükleme

*Ayarlar* sayfası tüm paneli tek bir JSON dosyası olarak indirir ve böyle bir dosyadan geri yükler.

![Yedekleme ve geri yükleme ile Ayarlar sayfası](docs/screenshots/settings-light.png)

Yedek inerken buton dönen bir çark gösterir: sunucu dosyayı hazırlarken *Yedek hazırlanıyor…*, dosya gelirken *İndiriliyor… %42*, dosya kaydedilince de kısa bir süre onay işaretiyle *İndirildi*. İndirme başarısız olursa ya da bağlantı koparsa sebebi butonların altında görünür ve buton tekrar denemeye hazır olur.

| Hazırlanıyor | Tamamlandı (koyu tema) |
| --- | --- |
| ![Yedek hazırlanırken yedek butonu](docs/screenshots/backup-download-light.png) | ![İndirme bittikten sonra yedek butonu, koyu tema](docs/screenshots/backup-download-dark.png) |

## Bildirimler

*Ayarlar* → *Bildirimler* → *Bu cihazda aç* tarayıcıdan izin ister ve onu abone eder. Bundan sonra bir ajan çalışması bittiğinde açtığın her cihaza bildirim gelir: *Ajan bitirdi: …* ya da *Ajan seni bekliyor: …*, altında ajanın raporunun başı ya da durma sebebi. Bu bildirim admin'e ve taskı yürüten kişiye gider. Yeni bir talep admin'e, talebin sonucu ya da atanan bir task da ilgili kişiye bildirilir. Tıklayınca task panoda açılır. Kendi durdurduğun bir çalışma bildirim göndermez. *Deneme gönder* bildirim servisinin bildirimi kabul edip etmediğini hemen gösterir; cihaz listesi her cihazın son teslimini ya da hatasını gösterir.

![Ayarlar'da bildirimler](docs/screenshots/notifications-light.png)

- Chrome, Edge, Firefox ve Safari'de (macOS) her HTTPS adresinde (ya da `localhost`'ta) çalışır. iPhone ve iPad'de Safari bunu yalnızca Ana Ekran'a eklenmiş sitelere izin verir: *Paylaş* → *Ana Ekrana Ekle*, Task Panel'i oradan aç, sonra bildirimleri aç.
- Ayar gerekmez: sunucu ilk kullanımda bir VAPID anahtar çifti üretir ve veritabanında saklar; böylece yeniden deploy'da kaybolmaz (yedeklere dahil değildir). Anahtarları kendin yönetmek istersen `VAPID_PUBLIC_KEY` ve `VAPID_PRIVATE_KEY` ver (`npx web-push generate-vapid-keys`). Anahtarlar değişirse tarayıcılar uygulama bir sonraki açılışta yeniden abone olur.
- Bildirimler çalışmayı bitiren veritabanı transaction'ı içinde bir outbox'a yazılır, sonra gönderilir; çalışmayan ya da yavaşlatan bir bildirim servisi artan aralıklarla yeniden denenir (bir gün içinde en fazla 8 deneme). Aboneliği biten ya da kaldırılan bir cihaz (404/410) otomatik silinir.
- Bildirim servislerine her bildirimle birlikte bir iletişim adresi gider (VAPID'in *subject* alanı); Apple'ınki uydurma adresleri kabul etmez. Varsayılan bu projenin sayfasıdır (kullanıcı adlarından önce açılmış bir hesapta admin'in e-postası); kendi adresini vermek için `VAPID_SUBJECT` ayarla (`mailto:sen@ornek.com` ya da bir `https://` adresi).

## Zamanlanmış rutinler

Bir rutine zamanlama verirsen zamanı gelince task'ını kendisi oluşturur. Burada her sabah 07:30'da bir haber özeti, doğrudan ajana veriliyor; rutin kartı zamanlamayı, rutinin kendisi de sonraki ve son çalışmayı gösterir.

![Rutin zamanlamasını düzenleme](docs/screenshots/routine-schedule-light.png)

## Ajanın iki yöntemi

**Ajan** sayfasında iki yöntem yan yana durur: solda API key, sağda Claude üyeliği. İkisi de kurulu olabilir, biri aktiftir, diğerine tek tıkla geçilir; her kartın üstündeki şerit o yöntemin aktif mi pasif mi olduğunu söyler. Yeni kurulumda aktif olan API key'dir: bir key kaydedince ajan çalışmaya hazır olur. Sayfanın üstü her zaman hangisinin hangi modelle aktif olduğunu, çalışıp çalışmadığını ve ajanın hangi task üzerinde olduğunu söyler; değişiklikleri kendiliğinden izler.

![Aktif yöntemi, API key'i ve Claude üyeliğini gösteren Ajan sayfası](docs/screenshots/agent-light.png)

- **Claude üyeliği:** ajan kendi Claude hesabınla, Claude Code üzerinden, üyeliğinin limitleri içinde çalışır. Terminalde bir kez giriş yaparsın; adımlar sayfada yazar ([ayrıntısı aşağıda](#ajan-claude-hesabınla-giriş)).
- **API key:** sağlayıcıyı seç, key'ini yapıştır, modeli seç ve *Kaydet ve test et*'e bas. Model listesi sağlayıcının kendi listesidir; listede olmayan bir modelin adını yazabilirsin. Task Panel key'i OpenClaw'a verir; kendisi saklamaz, göstermez ve yedeklere koymaz.
  - **Bulut:** DeepSeek, OpenAI (ChatGPT), Anthropic (Claude), Google (Gemini), xAI (Grok), Mistral, OpenRouter, Alibaba (Qwen), Baidu Qianfan, Baseten, BytePlus ModelArk, Cerebras, Chutes, Cohere, Featherless, Fireworks AI, Groq, Hugging Face, LongCat, Meta, MiniMax, Moonshot AI (Kimi), Novita AI, NVIDIA, Ollama Cloud, OpenCode Go, OpenCode Zen, Together AI, Venice AI, Vercel AI Gateway, Volcengine (Doubao), Xiaomi (MiMo) ve Z.ai (GLM).
  - **Kendi bilgisayarında ya da sunucunda:** Ollama, LM Studio, vLLM, SGLang ya da OpenAI'ın API'siyle konuşan başka herhangi bir sunucu (llama.cpp, LocalAI, şirket içi bir gateway…), key'li ya da key'siz.

**"Çalışıyor" ancak gerçek bir yanıttan sonra yazar.** Bir ayara bakarak ölmüş bir girişi ya da bakiyesi bitmiş bir hesabı sağlamından ayırmak mümkün değildir. Bu yüzden bir bağlantı ancak model çok kısa bir test mesajına yanıt verince kaydedilir, bir yönteme de ancak o zaman geçilir. *Test et* bunu istediğin an tekrarlar; son 12 saatte çalıştığını gösteren bir şey yoksa aktif yöntem sayfa açılınca kendiliğinden de denenir. Sorunlar birbirinden ayrılır: giriş yapılmamış, girişin süresi dolmuş, key reddedilmiş, bakiye bitmiş, limit dolmuş, model bulunamamış, sunucuya ulaşılamıyor. Bunlardan birine takılan bir çalışma, taskın yorumunda sorunu ve ne yapılacağını yazar; sayfa da hemen gösterir.

**Yöntem değiştirmek hiçbir taskı bozmaz.** Bir çalışma, başladığı anda aktif olan yöntemi kullanır: kuyrukta bekleyen tasklar yeni yönteme geçer, üzerinde çalışılan task başladığı yöntemle biter. Geçişten sonra bir taska yorum yazarsan ajan, taskın tamamı ve yorumlarıyla yeni bir konuşma başlatır; çünkü bir konuşma başladığı yöntemde ve sağlayıcıda kalır.

## Ajan iş başında

Ajana verilen bir task bir çalışma başlatır; ajan raporunu yorum olarak yazar ve taskı ilerletir. Admin yorumlarda cevap yazarak aynı konuşmaya devam edebilir.

![Ajanın bir taska yazdığı rapor](docs/screenshots/agent-run-light.png)

**OpenClaw'ın kendi arayüzünde** (Ajan sayfası → *OpenClaw arayüzünü aç*) ajanla doğrudan konuşabilir, yeni ajanlar oluşturabilir, her ajanın tool'larını ve skill'lerini seçebilirsin.

| OpenClaw'da sohbet | Ajanların |
| --- | --- |
| ![OpenClaw'da sohbet](docs/screenshots/openclaw-chat.png) | ![OpenClaw'da ajanlar](docs/screenshots/openclaw-agents.png) |
| **Bir ajanın tool'ları** | **Bir ajanın skill'leri** |
| ![Ajan tool'ları](docs/screenshots/openclaw-tools.png) | ![Ajan skill'leri](docs/screenshots/openclaw-skills.png) |

## Kayıt nasıl çalışır

Yeni kurulumda hiç kullanıcı yoktur ve ilk hesabı, yani admin'in hesabını, sadece sunucuyu çalıştıran kişi oluşturabilir:

1. Sunucu açılışta loglarına tek seferlik bir **kurulum kodu** basar:
   ```
   ============================================================
    Task Panel setup: no admin account yet.
    Open /register and enter this setup code:

        K7PQ-3XMA-9WRT-H2CD
   ============================================================
   ```
2. Uygulamayı açınca **Kurulum** sayfası gelir. Bu kodu, adını, bir kullanıcı adı ve şifre ister.
3. Admin hesabı oluştuktan sonra aynı adres **kayıt** sayfası olur: açan herkes bir çalışan hesabı oluşturabilir. Tek bir admin vardır.

Kurulum kodu sadece sunucu loglarında olduğu için adresini senden önce bulan biri paneli ele geçiremez. Kodu kendin belirlemek istersen `SETUP_TOKEN` ortam değişkenini ver. Sonrasında adresi bilen herkes kaydolup panoyu görebilir; tanımadığın hesapları **Ekip** sayfasından kapat.

| Kurulum (admin) | Kayıt (çalışanlar) |
| --- | --- |
| ![Kurulum sayfası](docs/screenshots/setup.png) | ![Kayıt sayfası](docs/screenshots/sign-up.png) |

**Kaba kuvvet koruması:** girişte 15 dakika içinde IP başına 10, hesap başına 50 başarısız denemeye izin verilir. Sonrasında süre dolana kadar yeni denemeler şifre kontrol edilmeden reddedilir. Kurulum kodu denemeleri de IP başına aynı şekilde sınırlıdır; bir IP bu sürede en fazla 30 hesap açabilir. Yanıtlar `Strict-Transport-Security` başlığı da gönderir; tarayıcı domain'ini bir kez HTTPS ile gördükten sonra hep HTTPS kullanır.

## Hızlı başlangıç (lokal geliştirme)

Node.js 24+ gerekir.

```bash
npm install
npm run dev
```

http://localhost:3000 adresini aç ve terminalde yazan kurulum kodunu kullan. `DATABASE_URL` yoksa geliştirme ortamı `./.data/pglite` altında gömülü bir PostgreSQL ([PGlite](https://pglite.dev)) kullanır, başka bir şey kurman gerekmez. Gerçek bir Postgres kullanmak istersen `.env.example` dosyasını `.env.local` olarak kopyalayıp `DATABASE_URL` gir.

```bash
npm run lint
npm run typecheck
npm test
```

`npm test`, `tests/db/` içindeki veritabanı testlerini de çalıştırır (Server Action'lar, roller ve talepler, ajanın bağlantısı ve çalışma kuyruğu, rutin zamanlayıcı); bellekte çalışan bir PGlite kullandıkları için onlar da hiçbir kurulum istemez. CI her pull request'te lint, typecheck, testler ve build'i çalıştırır.

Bu README'deki ekran görüntüleri `npm run screenshots` ile alınır: uygulamayı geçici bir veritabanıyla açar, demo veriyle doldurur ve görüntüleri `docs/screenshots/` altına kaydeder (Chromium'lu Playwright gerekir; ajan ve OpenClaw görüntüleri elle alınır).

**Gömülü OpenClaw ajanı (isteğe bağlı):** ikinci bir terminalde `npm run agent:dev` çalıştır. OpenClaw Gateway'i ilk seferde `./.data/openclaw-runtime` altına kurar ve `./.data/openclaw` klasörünü HOME olarak kullanarak `127.0.0.1:18799` üzerinde açar. Kendi `~/.openclaw` klasörüne dokunmaz. Sonra **Ajan** sayfasından bir yöntem kur: bir sağlayıcının API key'ini yapıştır ya da bilgisayarında Claude Code'a giriş yapıp (`claude auth login`; Linux ve macOS'ta Gateway'in HOME'u farklı olduğu için `HOME="$PWD/.data/openclaw" claude auth login`) *Claude üyeliği* altında *Test et*'e bas.

OpenClaw'ın başka bir sürümüne geçmek için `npm run openclaw:upgrade -- <sürüm>` çalıştır: imaj yayınlandıysa istemci paketlerini ve Docker imajının `OPENCLAW_VERSION` değerini birlikte günceller. İkisinin aynı olması gerektiğinden Dependabot OpenClaw'a dokunmaz.

## Kendi sunucuna kurulum

Production **sadece PostgreSQL** ile çalışır: `DATABASE_URL` yoksa sunucu açılmaz. Tablolar açılışta otomatik oluşturulur ve güncellenir.

Varsayılan Docker imajı Task Panel'le aynı container'da gömülü bir [OpenClaw](https://openclaw.ai) Gateway'i de çalıştırır:
- Gateway sadece container içinden (loopback) erişilir ve token'ını ilk açılışta kendisi üretir. Task Panel'den sonra başlar; ajan, container açıldıktan yaklaşık bir dakika sonra hazır olur ve **Ajan** sayfası bunu gösterir. Ortam değişkenlerinden ona sadece model sağlayıcı anahtarları ve OpenClaw'ın kendi ayarları aktarılır; `DATABASE_URL` ve uygulamanın diğer değişkenleri Task Panel'de kalır.
- OpenClaw'ın kendi web arayüzü (Control UI: ayarlar, oturumlar, ajanlar, dosyalar) **Ajan** sayfasındaki **OpenClaw arayüzünü aç** butonuyla açılır. Task Panel'in kendi adresinde `/openclaw/` altında, sadece giriş yapmış admin'e sunulur; SSH tüneli ya da ek port gerekmez. Task Panel'in her açılışta yazdığı ayarlar (o sayfada listelenir) orada değiştirilse de kalıcı olmaz.
- Ajanın hafızası, oturumları, API key'leri, Claude girişi ve skill'leri `/data` altında tutulur. **`/data`'ya bir volume bağla**, yoksa her deploy'da sıfırlanır.
- Bu imaj için en az 2 GB RAM ayır.
- Ajanın tarayıcısı (Chromium) `browser.noSandbox` ve `--disable-dev-shm-usage` ile çalışır: Chromium'un kendi sandbox'ı Docker'ın vermediği izinler ister, Docker'ın `/dev/shm`'i de sadece 64 MB. Tarayıcıyı container ve root olmayan kullanıcısı yine yalıtır. Chromium'un sandbox'ını korumak istersen container'a `--cap-add=SYS_ADMIN` (ya da buna izin veren bir seccomp profili) ver ve `TASKPANEL_BROWSER_SANDBOX=on` ayarla.
- Her model çağrısı küçük kalsın diye ajana sadece Task Panel'in işine yarayan araçlar verilir (`tools.allow`: dosyalar, shell, `web_search`, `web_fetch`, hafıza, hedefler, PDF, görsel ve skill'ler; tarayıcı, oturumlar, canvas ve medya üretimi yok). OpenClaw'la gelen skill'lerden birkaçı açık kalır (`skills.allowBundled`; senin kurduğun skill'ler etkilenmez). Sonnet 5.5 ve Opus 5.5 için bağlam 150k token'la sınırlıdır (`models.providers.anthropic.models[].contextTokens`); Claude Code konuşmayı bu noktada sıkıştırır. Bunlar her açılışta yeniden yazılır; ajana daha fazlasını vermek için `docker/openclaw-bootstrap.mjs` içindeki `managedConfig`'i değiştir.
- Ajan sadece bir görev verildiğinde çalıştığı için OpenClaw'un kendi kendine yaptığı model çağrıları kapatılır: saatlik heartbeat (`agents.defaults.heartbeat.every: 0m`), gece çalışan dreaming (`plugins.entries.memory-core.config.dreaming.enabled`) ve oturum başlıkları, aktivite özetleri ile ilerleme anlatımını yapan utility model (`agents.defaults.utilityModel: ""`). Claude üyeliğiyle bunların her biri tam bir Claude Code turu demek; heartbeat ayrıca ana oturumun geçmişini doldurur, bu yüzden oraya yazılan bir "merhaba" bile on binlerce token tutuyordu. Her system prompt'a eklenen workspace dosyaları (`AGENTS.md`, `MEMORY.md`, …) dosya başına 8.000, toplamda 20.000 karakterle sınırlıdır (`agents.defaults.bootstrapMaxChars`, `bootstrapTotalMaxChars`).
- Ajan web'de OpenClaw'ın `web_search` aracıyla arar, sayfaları `web_fetch` ile okur. Her açılışta Parallel eklentisi (`@openclaw/parallel-plugin`, OpenClaw ile aynı versiyon) eksikse kurulur, hiçbir arama sağlayıcısı seçili değilse anahtarsız `parallel-free` seçilir. Kendin seçtiğin bir sağlayıcı (`tools.web.search.provider`) korunur.
- Ajan istemiyorsan daha küçük imaj için `docker build --target plain .` kullan, ya da imaj içinde `TASKPANEL_AGENT=off` ver.

### Docker Compose

```bash
POSTGRES_PASSWORD=bir-sifre-sec docker compose up -d
docker compose logs app   # kurulum kodu burada
```

Sonra http://localhost:3000 adresini aç. `app-data` volume'ü `/data`'ya bağlıdır. Dosya, container'ın aynı makinedeki bir model sunucusuna `http://host.docker.internal:<port>` ile ulaşmasını da sağlar ([Kendi bilgisayarındaki bir model](#ajan-kendi-bilgisayarındaki-bir-model)).

### Dokploy

1. **Veritabanı:** *Create Service → Database → PostgreSQL* oluştur, deploy et ve **Internal Connection URL**'i kopyala.
2. **Uygulama:** *Create Service → Application*, bu repoyu bağla, **Build Type: Dockerfile** seç.
3. **Environment:**
   ```
   DATABASE_URL=<1. adımdaki internal URL>
   APP_TIMEZONE=Europe/Istanbul
   ```
4. **Volume:** *Advanced → Volumes → Volume Mount* altında adı `task-panel-data`, mount yolu `/data` olan bir volume ekle.
5. **Domain:** **Container Port 3000** ile domain ekle, HTTPS'i aç.
6. **Deploy** et, **Logs** sekmesinden kurulum kodunu kopyala ve domain'ini açıp admin hesabını oluştur.

**Yedekleme:** task'lar sunucudaki Postgres volume'ünde, ajan verisi `task-panel-data` volume'ünde durur. Dokploy'da *Settings → S3 Destinations* altında bir S3 hedefi ekle (AWS S3, Cloudflare R2, Backblaze B2 vb.), sonra veritabanının **Backups** sekmesinden zamanlanmış yedek kur (ör. her gün `0 3 * * *`).

### Ajan: Claude hesabınla giriş

Ajan, API key olmadan kendi Claude üyeliğinle, resmi Claude Code CLI üzerinden çalışabilir. Bunu sunucu başına bir kez yap; CLI ve girişi `/data` volume'unda kalır:

```bash
docker exec -it -u node <container> /srv/docker/agent-shell.sh
curl -fsSL https://claude.ai/install.sh | bash     # Claude Code'u /data altına kurar
claude auth login                                   # Anthropic'in kendi giriş akışını açar
```

Sonra **Ajan** sayfasında *Claude üyeliği* altında *Test et*'e bas. Sayfa aynı adımları gösterir; model de orada seçilir.

Kendi hesabınla giriş yaparsın ve giriş her zaman Anthropic'in akışında tamamlanır; Task Panel Claude kimlik bilgilerini hiç görmez ve saklamaz. Abonelik limitleri olağan bireysel kullanıma göre belirlenir; Anthropic'in [Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance) sayfasına bak. Yoğun ve sürekli kullanım için API key yöntemine geç.

Bir giriş sona erebilir (uzun bir aradan, şifre değişikliğinden ya da çıkış yaptıktan sonra). Bunu fark eden çalışma taskın yorumunda söyler, **Ajan** sayfası da *Yeniden giriş gerekli* yazar: ajan kabuğunu aç, `claude auth login`'i yeniden çalıştır ve *Test et*'e bas. Bunu beklemek istemezsen ya da üyeliğinin limiti dolduysa API key'e geç.

### Ajan: API key

**Ajan** sayfasında *API key* altında: sağlayıcıyı seç, key'i yapıştır (*Key oluştur* sağlayıcının kendi sayfasını açar), modeli seç, *Kaydet ve test et*'e, sonra *Bu yönteme geç*'e bas. Bazı sağlayıcılar OpenClaw eklentisidir ve ilk kullanımda kurulur; bu yarım dakika kadar sürer.

Ortam değişkeni olarak verilen key'ler (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, …) de OpenClaw'a ulaşır; onlar için sadece sağlayıcıyı ve modeli seçersin.

### Ajan: kendi bilgisayarındaki bir model

Ollama, LM Studio, vLLM, SGLang ya da *OpenAI uyumlu başka bir sunucu* seç ve adresini yaz. Bilmen gereken iki şey:

- Task Panel bir container'da çalışır; orada `localhost` container'ın kendisidir. Buradaki Compose dosyasıyla aynı makinedeki bir sunucunun adresi `http://host.docker.internal:11434` olur (Ollama'nın portu). Dokploy'da bunun yerine makinenin ağdaki adresini kullan.
- Model sunucusu kendi dışından gelen bağlantıları kabul etmelidir: Linux'ta Ollama'yı `OLLAMA_HOST=0.0.0.0` ile başlat.

Modelin tool çağrılarını desteklemesi ve context'inin en az 32 bin token olması gerekir; ajanın kendi talimatları ve araçları bunun önemli bir kısmını kaplar.

### Ortam değişkenleri

| Değişken | Zorunlu | Açıklama |
| --- | --- | --- |
| `DATABASE_URL` | Production'da | PostgreSQL bağlantı adresi. |
| `APP_TIMEZONE` | Hayır | Günün ne zaman bittiğini belirleyen IANA saat dilimi. Varsayılan `Europe/Istanbul`. |
| `SETUP_TOKEN` | Hayır | Kendi kurulum kodun. Verilmezse kod üretilip loglara yazılır. |
| `DATABASE_POOL_SIZE` | Hayır | En fazla Postgres bağlantısı. Varsayılan `5`. |
| `PGLITE_DIR` | Hayır | Sadece geliştirme: gömülü veritabanının klasörü. |
| `TASKPANEL_AGENT` | Hayır | `off` verilirse ajan imajı OpenClaw'ı başlatmaz. |
| `TASKPANEL_BROWSER_SANDBOX` | Hayır | `on` verilirse ajanın tarayıcısı Chromium'un kendi sandbox'ıyla çalışır; container'a `SYS_ADMIN` ya da uygun bir seccomp profili gerekir. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Hayır | Web Push anahtar çifti (URL-safe base64; ikisi birden ya da hiçbiri). Verilmezse üretilip veritabanında saklanır. |
| `VAPID_SUBJECT` | Hayır | Bildirim servisleri için iletişim adresi: `mailto:` ya da `https://` adresi. Varsayılan: bu projenin sayfası. |
| `OPENCLAW_GATEWAY_TOKEN` | Hayır | Gateway token'ını kendin sabitlemek istersen. Verilmezse üretilip `/data/secrets` altında saklanır. |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, … | Hayır | Model sağlayıcı key'leri, OpenClaw'a aktarılır. Genelde gerekmez: key'leri **Ajan** sayfasından yapıştır. |

Sağlık kontrolü: `GET /api/health`.

## Teknolojiler

Next.js 16 (App Router, Cache Components, Server Actions), React 19, Tailwind CSS 4, Drizzle ORM, PostgreSQL, dnd-kit, TipTap, Web Push (`web-push`) ve ajan için [OpenClaw](https://openclaw.ai). Şifreler scrypt ile hash'lenir; oturumlar rastgele token'lardır ve veritabanında SHA-256 hash'i olarak tutulur.

## Proje yapısı

```
docs/analiz-ve-tasarim.md      Analiz ve tasarım dokümanı: gereksinimler, use case, ER, mimari ve sequence diyagramları
src/app/[lang]/(panel)/        Pano, Tamamlananlar, Talepler, Ekip, Ajan ve Ayarlar sayfaları
src/app/[lang]/(auth)/         Kurulum (admin), kayıt (çalışanlar), giriş, çıkış
src/app/actions.ts             Task, yorum, etiket, rutin, talep, hesap ve ajan çalışması Server Action'ları
src/app/api/health/            Sağlık kontrolü
src/app/api/backup/            Yedek indirme ve geri yükleme
src/app/api/push/              Bildirim aboneliği, VAPID açık anahtarı, deneme bildirimi
src/app/manifest.ts            Web uygulaması manifest'i (Ana Ekran'a ekleme; iOS'ta bildirim için gerekli)
public/sw.js                   Service worker: bildirimleri gösterir, tıklanınca taskı açar
src/app/api/updates/           Açık sayfaların birbirinin değişikliklerini izlemek için sorduğu adres
src/app/api/agent/             Ajanın yöntemini kurma, test etme ve değiştirme, çalışma seçenekleri, Control UI oturumu
docker/                        Container supervisor'ı, gömülü OpenClaw kurulumu, Control UI proxy'si
scripts/agent-dev.mjs          Geliştirmede OpenClaw Gateway'i
scripts/screenshots.mjs        README ekran görüntülerini demo veriden yeniden alır; kart alt satırı bozulursa hata verir
src/proxy.ts                   Dil yönlendirmesi ve oturum çerezi kontrolü
src/i18n/                      Sözlükler (en, tr) ve yardımcılar
src/lib/db/                    Bağlantı, şema, migration'lar
src/lib/session.ts             Oturum doğrulama (veritabanından)
src/lib/permissions.ts         Kimin ne yapabileceği; sunucu ve arayüz aynı kuralları kullanır
src/lib/requests.ts            Talepler, onaylanmaları ve task atama
src/lib/team.ts                Ekip listesi, hesap kapatma ve yeniden açma
src/lib/live.ts                Sayfaların gösterdiği her şey için tek bir sürüm bilgisi
src/lib/auth.ts                Şifre hash'leme, oturum token'ları
src/lib/setup*.ts              Tek seferlik kurulum kodu
src/lib/rate-limit*.ts         Giriş denemesi sınırları
src/lib/dates.ts               Saat dilimine göre gün hesapları
src/lib/due-date.ts            Karttaki son tarih ışığının ne zaman yanacağı
src/lib/routine-schedule*.ts   Rutin zamanlamaları (cron) ve task'larını oluşturan döngü
src/lib/rich-text/             Açıklama şeması, her kayıtta kontrol edilir
src/lib/backup*.ts             Yedek dosyasının yapısı ve hep-ya-hiç geri yükleme
src/lib/download.ts            İlerleme gösteren dosya indirme (yedek butonu)
src/lib/agent/                 Ajan çalışma kuyruğu ve worker'ı, prompt'lar; sağlayıcılar, bağlantı ve testi
src/lib/push/                  Web Push: VAPID anahtarları, abonelikler, outbox ve gönderim döngüsü, bildirim metinleri
src/lib/openclaw/              OpenClaw Gateway bağlantısı
src/components/                Arayüz
tests/                         Birim testleri; tests/db/ gerçek (bellekte) bir veritabanında çalışır
```

Şema değişiklikleri `src/lib/db/migrations.ts` dosyasına yeni bir sürüm olarak eklenir; yayınlanmış sürümler düzenlenmez.

## Katkı

Bir değişiklik, aynı pull request'te testleri eklenmiş ya da güncellenmiş, iki README de (İngilizce ve Türkçe) onu anlatıyor (arayüz değiştiyse yeni ekran görüntüleriyle), `CLAUDE.md` yeni bir kuralı yansıtıyor ve GitHub reposunun About açıklaması ile konuları uygulamayla hâlâ uyuşuyorsa bitmiş sayılır. Listenin tamamı [CLAUDE.md](CLAUDE.md#definition-of-done) içinde.

## Lisans

[MIT](LICENSE)
