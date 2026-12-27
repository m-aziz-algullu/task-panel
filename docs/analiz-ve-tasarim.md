# Task Panel: Sistem Analizi ve Tasarımı

İnsanların ve yapay zekâ ajanlarının birlikte görev aldığı web tabanlı görev yönetim sistemi.

## 1. Giriş

### 1.1 Problem

Küçük ekipler işlerini bir görev panosunda izliyor, yapay zekâ araçlarını ise ayrı bir sohbet penceresinde kullanıyor. Bu iki dünya birbirinden kopuk olduğu için:

- Yapay zekâya verilen iş panoda görünmüyor, sonucu elle taşınıyor.
- OpenClaw gibi açık kaynak ajan araçlarının kurulumu ve günlük işlere bağlanması teknik bilgi istiyor.
- Hangi işin kimde olduğu ve ajanı kimin, ne kadar bütçeyle çalıştırabileceği belirsiz kalıyor.

### 1.2 Amaç

Görevlerin kanban panosunda yönetildiği ve istenen görevin tek tıkla bir yapay zekâ ajanına verilebildiği bir web uygulaması geliştirmek. Ajan sonucunu görevin altına yorum olarak yazar ve görevi bir sonraki aşamaya taşır. Veriler kullanıcının kendi sunucusunda kalır.

### 1.3 Kapsam

| Kapsam içinde | Kapsam dışında |
| --- | --- |
| Tek ekip, tek pano, bir admin ve çalışanlar | Birden fazla ekip ya da proje panosu |
| Görev, etiket, yorum, talep, rutin, arşiv, yedekleme | Dosya eki, takvim, zaman takibi |
| Gömülü OpenClaw ajanı (API key ya da Claude üyeliği) | Ajanın kendi modelini eğitmek |
| Masaüstü ve mobil tarayıcı | Mağazadan indirilen mobil uygulama |

### 1.4 Terimler

| Terim | Anlamı |
| --- | --- |
| Task (görev) | Panodaki bir iş kartı |
| Story point | Görevin göreli büyüklüğü (1, 2, 3, 5, 8, 13, 21) |
| Rutin | Zamanı gelince kendisinden görev oluşturulan tekrarlı iş |
| Talep | Çalışanın bir görevi üstlenmek ya da ajana verdirmek için admin'den istediği onay |
| Ajan çalışması (run) | Bir görevin ajana bir kez verilmesi; kendi modeli, süresi ve token bütçesi vardır |
| Gateway | OpenClaw'ın ajanı çalıştıran sunucu bileşeni |

## 2. Paydaşlar ve aktörler

| Aktör | Tür | Rolü |
| --- | --- | --- |
| Admin | İnsan | İlk hesabın sahibi. İşi planlar, atar, talepleri yanıtlar, ajanı ve ekibi yönetir. |
| Çalışan | İnsan | Kendi kaydolur. Kendisine atanan görevleri yürütür, diğerleri için talepte bulunur. |
| Yapay zekâ ajanı | Yazılım | Kendisine verilen görevi yapar, raporunu yorum olarak yazar. |
| Zamanlayıcı | Yazılım | Zamanı gelen rutinlerden görev oluşturur. |

Dış sistemler: model sağlayıcıları (DeepSeek, OpenAI, Anthropic vb. ya da yerel bir model sunucusu) ve tarayıcıların anlık bildirim servisleri.

## 3. Gereksinimler

### 3.1 Fonksiyonel gereksinimler

**Hesaplar ve yetki**

| No | Gereksinim |
| --- | --- |
| FG-01 | İlk hesap, sunucu loglarındaki tek seferlik kurulum koduyla açılır ve admin olur. |
| FG-02 | Sonraki kullanıcılar kendileri kaydolur ve çalışan rolünü alır. |
| FG-03 | Kullanıcılar kullanıcı adı ve şifreyle giriş yapar, çıkış yapabilir. |
| FG-04 | Admin ekibi görür, bir hesabı kapatır ya da yeniden açar. Kapanan hesabın oturumları sonlanır, bitmemiş görevleri boşa çıkar. |

**Görevler**

| No | Gereksinim |
| --- | --- |
| FG-05 | Görevler Backlog, In Progress, Pending ve Done kolonlarında gösterilir, sürükle-bırak ile taşınır ve sıralanır. |
| FG-06 | Admin görev oluşturur, düzenler, atar ve siler. |
| FG-07 | Bir görevin başlığı, zengin metinli açıklaması, günü, son tarihi, story point'i, etiketleri ve yürüten kişisi olabilir. |
| FG-08 | Admin her görevde, çalışan yalnızca kendi görevlerinde durum değiştirir ve yorum yazar. |
| FG-09 | Görevler metin, etiket ve kişiye göre filtrelenir. |
| FG-10 | Biten görevler gece yarısı arşive geçer ve gün gün listelenir. |

**Talepler**

| No | Gereksinim |
| --- | --- |
| FG-11 | Çalışan, kimsede olmayan bir görevi üstlenmek için talep gönderir. |
| FG-12 | Çalışan, boştaki ya da kendi görevinin ajana verilmesi için talep gönderir. |
| FG-13 | Admin talebi onaylar ya da reddeder; çalışan bekleyen talebini geri çeker. |
| FG-14 | Üzerinde açık görev olmayan çalışana, admin'iyle görüşmesi gerektiği bildirilir. |

**Yapay zekâ ajanı**

| No | Gereksinim |
| --- | --- |
| FG-15 | Admin bir görevi tek tıkla ajana verir; model, düşünme seviyesi, süre ve token bütçesi seçebilir. |
| FG-16 | Ajan raporunu görevin altına yorum olarak yazar, görev bir sonraki aşamaya geçer. |
| FG-17 | Admin yorum yazarak ajanla aynı konuşmayı sürdürür. |
| FG-18 | Admin çalışmayı durdurabilir; süre ya da sert token bütçesi dolunca çalışma kendiliğinden durur. |
| FG-19 | Ajan API key ya da Claude üyeliği ile çalışır; admin yöntemler arasında geçer ve durumlarını canlı görür. |

**Rutinler, bildirimler ve veri**

| No | Gereksinim |
| --- | --- |
| FG-20 | Rutinler günlük, haftalık ya da cron ile zamanlanır ve zamanı gelince görev oluşturur; istenirse görev ajana da verilir. |
| FG-21 | Talep, atama ve ajan sonuçları ilgili kişinin tarayıcısına anlık bildirim olarak gider. |
| FG-22 | Admin panoyu tek bir JSON dosyası olarak yedekler ve bu dosyadan geri yükler. |
| FG-23 | Arayüz Türkçe ve İngilizce, açık ve koyu temada kullanılır. |

### 3.2 Fonksiyonel olmayan gereksinimler

| No | Nitelik | Gereksinim | Nasıl karşılandı |
| --- | --- | --- | --- |
| FOG-01 | Güvenlik | Yetki her istekte sunucuda denetlenir. | Kurallar tek modülde (`permissions.ts`); testler her API adresini oturumsuz, çalışan ve admin olarak dener. |
| FOG-02 | Güvenlik | Şifreler ve oturumlar açık metin saklanmaz. | Şifre `scrypt` ile, oturum anahtarı özet (hash) olarak saklanır. |
| FOG-03 | Güvenlik | Kaba kuvvet denemeleri sınırlanır. | 15 dakikada IP başına 10, hesap başına 50 başarısız giriş. |
| FOG-04 | Gizlilik | Veriler ve model anahtarları kullanıcının sunucusunda kalır. | API key uygulamanın veritabanına yazılmaz, yedeğe girmez. |
| FOG-05 | Güvenilirlik | Sunucu yeniden başlasa da kuyruk ve bildirimler kaybolmaz. | İkisi de veritabanında tutulur. |
| FOG-06 | Tutarlılık | Aynı anda yapılan değişiklikler birbirini bozmaz. | Transaction, satır kilitleri ve kısmi tekil indeksler. |
| FOG-07 | Kullanılabilirlik | Masaüstü ve mobilde, fare, dokunmatik ve klavyeyle kullanılır. | Duyarlı arayüz, dnd-kit. |
| FOG-08 | Güncellik | Başkasının değişikliği sayfayı yenilemeden görünür. | Açık sekme beş saniyede bir sürüm sorar. |
| FOG-09 | Taşınabilirlik | Tek komutla kurulur. | Docker ve Docker Compose. |
| FOG-10 | Bakım | Her değişiklik otomatik denetlenir. | Lint, tip denetimi, 456 otomatik test ve derleme. |

## 4. Use case modeli

### 4.1 Use case diyagramı

```mermaid
flowchart LR
  calisan["👤 Çalışan"]
  admin["👤 Admin"]
  ajan["🤖 Ajan"]
  zaman["⏱ Zamanlayıcı"]

  subgraph sistem["Task Panel"]
    direction TB
    U1(["UC-01 Kaydol ve giriş yap"])
    U2(["UC-02 Panoyu ve arşivi incele"])
    U3(["UC-03 Durum değiştir, yorum yaz"])
    U4(["UC-04 Talep gönder"])
    U5(["UC-05 Talebi yanıtla"])
    U6(["UC-06 Görevleri yönet ve ata"])
    U7(["UC-07 Görevi ajana ver"])
    U8(["UC-08 Ajanın bağlantısını kur"])
    U9(["UC-09 Rutinleri yönet"])
    U10(["UC-10 Ekibi yönet"])
    U11(["UC-11 Yedekle ve geri yükle"])
    U12(["UC-12 Görevi yap ve raporla"])
    U13(["UC-13 Rutinden görev oluştur"])
  end

  calisan --- U1 & U2 & U3 & U4
  U1 & U2 & U3 & U5 & U6 & U7 & U8 & U9 & U10 & U11 --- admin
  U12 --- ajan
  U13 --- zaman
  U7 -. "extend" .-> U5
  U7 -. "extend" .-> U13
```

UC-07, UC-05'i yalnızca bir ajan talebi onaylandığında, UC-13'ü ise yalnızca rutinde "Task'ı ajana ver" seçiliyse genişletir.

### 4.2 UC-04 ve UC-05: Görevi üstlenme talebi

| | |
| --- | --- |
| **Aktörler** | Çalışan, Admin |
| **Ön koşul** | Çalışan giriş yapmıştır; görev bitmemiştir ve kimseye atanmamıştır. |
| **Ana akış** | 1. Çalışan görevi açar ve "Üstlenmek istiyorum"a basar.<br>2. Sistem talebi "bekliyor" olarak kaydeder, admin'e bildirim gönderir.<br>3. Admin Talepler sayfasında talebi onaylar.<br>4. Sistem görevi çalışana atar, aynı görev için bekleyen diğer üstlenme taleplerini reddeder ve ilgililere bildirir. |
| **Alternatif akışlar** | 3a. Admin reddeder: görev değişmez, çalışana bildirilir.<br>3b. Çalışan talebini geri çeker: talep kapanır.<br>3c. Görev bu sırada biter: talep kendiliğinden kapanır. |
| **Son koşul** | Görevin bir yürüteni vardır; çalışan durumunu değiştirebilir ve yorum yazabilir. |

### 4.3 UC-07 ve UC-12: Görevi ajana verme

| | |
| --- | --- |
| **Aktörler** | Admin, Ajan |
| **Ön koşul** | Ajanın aktif yöntemi kuruludur; görevde süren bir ajan çalışması yoktur. |
| **Ana akış** | 1. Admin görevi açar, isterse model ve bütçe seçer, "Ajana ver"e basar.<br>2. Sistem çalışmayı kuyruğa ekler.<br>3. İşleyici çalışmayı kuyruktan alır, görevi In Progress'e taşır ve ajanı başlatır.<br>4. Ajan görevi yapar, raporunu verir.<br>5. Sistem raporu yorum olarak yazar, görevi Pending'e taşır, bildirim gönderir. |
| **Alternatif akışlar** | 4a. Ajan tıkanır: çalışma "tıkandı" olur, nedeni yorumda yazar.<br>4b. Süre ya da sert bütçe dolar: çalışma durdurulur.<br>4c. Admin durdurur: çalışma "durduruldu" olur.<br>4d. Bağlantı hatası: neden (key reddedildi, bakiye bitti vb.) yorumda yazar. |
| **Son koşul** | Çalışma sonuçlanmıştır; görevin altında bir rapor ya da durma nedeni vardır. |

### 4.4 UC-09 ve UC-13: Zamanlanmış rutin

| | |
| --- | --- |
| **Aktörler** | Admin, Zamanlayıcı |
| **Ön koşul** | Rutinin geçerli bir zamanlaması vardır. |
| **Ana akış** | 1. Admin rutini ve zamanını kaydeder.<br>2. Sistem sonraki çalışma zamanını hesaplar.<br>3. Zaman gelince zamanlayıcı görevi oluşturur, gerekiyorsa ajanın kuyruğuna ekler ve sonraki zamanı yazar. |
| **Alternatif akış** | 3a. Sunucu o sırada kapalıydı: açılınca tek bir görev oluşur, kaçan zamanlar telafi edilmez. |
| **Son koşul** | Backlog'da o güne ait yeni bir görev vardır. |

## 5. Yetki matrisi

| İşlem | Admin | Çalışan |
| --- | --- | --- |
| Panoyu, arşivi ve yorumları görme | Evet | Evet |
| Görev, etiket ve rutin yönetme | Evet | Hayır |
| Durum değiştirme ve yorum yazma | Her görevde | Kendi görevlerinde |
| Görevi üstlenme | Doğrudan atar | Talep eder |
| Görevi ajana verme | Doğrudan | Talep eder |
| Ekip, Ajan ve yedekleme | Evet | Hayır |

## 6. Mimari tasarım

### 6.1 Bileşenler

```mermaid
flowchart TB
  tarayici["Tarayıcı<br/>React 19 arayüzü"]

  subgraph kap["Docker container"]
    proxy["Giriş proxy'si<br/>(3000)"]
    subgraph app["Next.js uygulaması"]
      sayfa["Sayfalar<br/>(Server Components)"]
      eylem["Server Actions ve<br/>API route'ları"]
      kural["İş kuralları<br/>yetki, talep, görev"]
      isleyici["Arka plan işleyicileri<br/>ajan, rutin, bildirim"]
    end
    gateway["OpenClaw Gateway<br/>(yalnızca container içi)"]
  end

  db[("PostgreSQL")]
  model["Model sağlayıcısı<br/>ya da yerel model"]
  push["Anlık bildirim servisi"]

  tarayici -->|HTTPS| proxy
  proxy --> sayfa & eylem
  proxy -->|"yalnızca admin"| gateway
  sayfa & eylem --> kural
  kural --> db
  isleyici --> db
  isleyici -->|WebSocket| gateway
  gateway --> model
  isleyici --> push
  push -.-> tarayici
```

### 6.2 Katmanlar

| Katman | Sorumluluk | Yer |
| --- | --- | --- |
| Sunum | Sayfalar, bileşenler, iki dil | `src/app/[lang]`, `src/components`, `src/i18n` |
| Uygulama | İstekleri doğrulama (Zod), oturum ve yetki denetimi | `src/app/actions.ts`, `src/app/api` |
| İş kuralları | Yetki, talepler, sıralama, zamanlama, bütçe | `src/lib` |
| Ajan | Kuyruk, işleyici, bağlantı ve prompt | `src/lib/agent`, `src/lib/openclaw` |
| Veri | Şema, migration'lar, sorgular | `src/lib/db`, `src/lib/data.ts` |

### 6.3 Tasarım kararları

| Karar | Gerekçe |
| --- | --- |
| Frontend ve backend tek Next.js uygulamasında | Küçük ekip için tek kurulum; tipler iki tarafta ortak. |
| Kuyruk ayrı bir servis yerine PostgreSQL'de | Ek bileşen gerekmez; görev ve çalışma aynı transaction'da değişir. |
| Çalışanın isteği ajanı doğrudan başlatmaz | Ajan para ya da kota harcar; kararı admin verir. |
| Bağlantı ancak gerçek bir model yanıtından sonra "çalışıyor" sayılır | Ayara bakarak geçersiz key ya da biten bakiye anlaşılamaz. |
| Yetki kuralları arayüz ve sunucuda aynı saf fonksiyonlar | Arayüzün gösterdiği ile sunucunun izin verdiği ayrışmaz. |

### 6.4 Kurulum görünümü

```mermaid
flowchart LR
  kullanici["Kullanıcılar"] -->|HTTPS| ters["Traefik<br/>(Dokploy)"]
  subgraph sunucu["Kendi sunucun"]
    ters --> c1["task-panel container"]
    c1 --> c2[("PostgreSQL container")]
    c1 --- v1[/"/data volume<br/>ajan verisi, key'ler"/]
    c2 --- v2[/"veritabanı volume"/]
  end
  c1 -->|HTTPS| dis["Model sağlayıcısı"]
```

## 7. Veri tasarımı

### 7.1 ER diyagramı: görevler

```mermaid
erDiagram
  USERS |o--o{ TASKS : "yürütür"
  USERS |o--o{ TASK_COMMENTS : "yazar"
  USERS ||--o{ TASK_REQUESTS : "talep eder"
  USERS |o--o{ TASK_REQUESTS : "karara bağlar"
  TASKS ||--o{ TASK_COMMENTS : "içerir"
  TASKS ||--o{ TASK_REQUESTS : "konusudur"
  TASKS ||--o{ TASK_TAGS : "etiketlenir"
  TAGS ||--o{ TASK_TAGS : "kullanılır"
  TASKS ||--o{ AGENT_RUNS : "ajana verilir"
  AGENT_RUNS |o--o{ TASK_COMMENTS : "raporlar"

  USERS {
    int id PK
    text name
    text username UK
    text password_hash
    text role "admin, employee"
    bool active
  }
  TASKS {
    int id PK
    text title
    jsonb description_doc
    text status "4 kolon"
    int story_points
    date day
    date due_date
    float position
    timestamp completed_at
    int assignee_id FK
  }
  TAGS {
    int id PK
    text name UK
    text color
  }
  TASK_TAGS {
    int task_id PK, FK
    int tag_id PK, FK
  }
  TASK_COMMENTS {
    int id PK
    int task_id FK
    text author "user, agent, system"
    int user_id FK
    int run_id FK
    text body
  }
  TASK_REQUESTS {
    int id PK
    int task_id FK
    int user_id FK
    text kind "claim, agent"
    text status
    int decided_by FK
  }
  AGENT_RUNS {
    int id PK
    int task_id FK
    text status
    text trigger
    text method "subscription, api_key"
    text used_model
    int token_limit
    int tokens_used
    int timeout_seconds
    text error
  }
```

### 7.2 ER diyagramı: oturum, bildirim ve bağımsız tablolar

```mermaid
erDiagram
  USERS ||--o{ SESSIONS : "oturum açar"
  USERS ||--o{ PUSH_SUBSCRIPTIONS : "cihaz ekler"
  PUSH_SUBSCRIPTIONS ||--o{ PUSH_DELIVERIES : "alır"

  USERS {
    int id PK
    text username UK
  }
  SESSIONS {
    text id PK "anahtarın özeti"
    int user_id FK
    timestamp expires_at
  }
  PUSH_SUBSCRIPTIONS {
    int id PK
    int user_id FK
    text endpoint UK
    text locale
  }
  PUSH_DELIVERIES {
    int id PK
    int subscription_id FK
    jsonb payload
    int attempts
    timestamp next_attempt_at
  }
  ROUTINES {
    int id PK
    text title
    text body
    jsonb schedule
    bool hand_to_agent
    timestamp next_run_at
  }
  APP_SETTINGS {
    text key PK
    text value
  }
  AUTH_ATTEMPTS {
    int id PK
    text key
    timestamp at
  }
```

Diyagramlarda önemli alanlar gösterilir; tam şema `src/lib/db/schema.ts` dosyasındadır.

### 7.3 Bütünlük kuralları

- Bir görevde aynı anda tek ajan çalışması olabilir: `agent_runs` üzerinde yalnızca kuyruktaki ve çalışan satırları kapsayan kısmi tekil indeks.
- Bir kişinin bir görev için her türden tek bekleyen talebi olabilir: `task_requests` üzerinde kısmi tekil indeks.
- Durum, rol, talep türü ve yazar gibi alanlar `CHECK` kısıtlarıyla sınırlıdır.
- Görev silinince yorumları, etiket bağları, talepleri ve çalışmaları da silinir.

## 8. Davranış tasarımı

### 8.1 Sequence: üstlenme talebi ve onay

```mermaid
sequenceDiagram
  actor C as Çalışan
  participant W as Arayüz
  participant S as Sunucu
  participant D as PostgreSQL
  actor A as Admin

  C->>W: "Üstlenmek istiyorum"
  W->>S: requestTask(görev, claim)
  S->>S: Oturum ve yetki denetimi
  S->>D: Görevi kilitle, talebi ekle, bildirimi sıraya koy
  S-->>W: Admin onayı bekleniyor
  S-)A: Anlık bildirim
  A->>W: "Onayla"
  W->>S: decideTaskRequest(talep, onay)
  S->>D: Görevi ata, diğer üstlenme taleplerini reddet
  S-->>W: Görev atandı
  S-)C: Anlık bildirim
```

### 8.2 Sequence: görevin ajana verilmesi

```mermaid
sequenceDiagram
  actor A as Admin
  participant S as Sunucu
  participant D as PostgreSQL
  participant I as Ajan işleyicisi
  participant G as OpenClaw Gateway
  participant M as Model

  A->>S: "Ajana ver" (model, süre, bütçe)
  S->>D: Çalışmayı kuyruğa ekle
  S->>I: Uyandır
  I->>D: En eski çalışmayı al (SKIP LOCKED)
  I->>G: Oturumu ve prompt'u başlat
  I->>D: Görevi In Progress'e taşı
  loop Ajan çalışırken
    G->>M: Model çağrısı ve araçlar
    M-->>G: Yanıt
    I->>G: Bitti mi, kaç token?
  end
  alt Rapor geldi
    G-->>I: Rapor (RESULT: done ya da blocked)
    I->>D: Raporu yorum yaz, görevi Pending'e taşı
  else Süre ya da sert bütçe doldu
    I->>G: Çalışmayı durdur
    I->>D: Durma nedenini yorum yaz
  end
  I-)A: Anlık bildirim
```

### 8.3 Sequence: giriş

```mermaid
sequenceDiagram
  actor K as Kullanıcı
  participant S as Sunucu
  participant D as PostgreSQL

  K->>S: Kullanıcı adı ve şifre
  S->>D: Denemeyi kaydet ve say
  alt Sınır aşıldı
    S-->>K: Bir süre bekle
  else
    S->>D: Kullanıcıyı oku
    S->>S: Şifreyi scrypt ile doğrula
    alt Doğru ve hesap açık
      S->>D: Oturumu özet olarak kaydet
      S-->>K: Oturum çerezi, pano
    else Yanlış
      S-->>K: Hata mesajı
    end
  end
```

### 8.4 Durum diyagramı: ajan çalışması

```mermaid
stateDiagram-v2
  state "Kuyrukta" as queued
  state "Çalışıyor" as running
  state "Bitti" as done
  state "Tıkandı" as blocked
  state "Hata" as failed
  state "Süre doldu" as timed
  state "Limit doldu" as budget
  state "Durduruldu" as aborted

  [*] --> queued: Ajana verildi
  queued --> running: İşleyici aldı
  queued --> aborted: Admin durdurdu
  running --> done: Rapor geldi
  running --> blocked: Ajan ilerleyemedi
  running --> failed: Bağlantı ya da model hatası
  running --> timed: Süre sınırı
  running --> budget: Sert token bütçesi
  running --> aborted: Admin durdurdu
```

### 8.5 Durum diyagramı: talep

```mermaid
stateDiagram-v2
  state "Bekliyor" as p
  state "Onaylandı" as o
  state "Reddedildi" as r
  state "Kapandı" as k
  [*] --> p: Çalışan gönderdi
  p --> o: Admin onayladı
  p --> r: Admin reddetti
  p --> k: Geri çekildi ya da görev bitti
```

## 9. Güvenlik

- **Kurulum:** İlk hesap yalnızca sunucu loglarındaki kodla açılır; adresi bulan biri paneli ele geçiremez.
- **Yetki:** Her Server Action, API adresi ve sayfa oturumu ve rolü sunucuda yeniden denetler. Butonların gizlenmesi yalnızca görünüm içindir.
- **Girdi:** Tüm girdiler Zod ile, zengin metin ise izin verilen öğeler listesiyle doğrulanır.
- **Ajan:** Gateway internete açılmaz; ajanın arayüzüne yalnızca oturumu açık admin ulaşır. Uygulamanın veritabanı adresi ajana aktarılmaz.
- **Kalan risk:** Ajan web sayfası okuyabildiği ve komut çalıştırabildiği için kötü niyetli bir sayfadan etkilenebilir. Çalışanların ajanı doğrudan başlatamaması ve token bütçesi bu riski azaltır, tamamen kaldırmaz.

## 10. Test

456 otomatik test iki grupta çalışır: saf kurallar (tarih, sıralama, yetki, zamanlama) ve bellekte çalışan gerçek bir PostgreSQL motoru (PGlite) üzerinde sunucu işlemleri.

| Kabul senaryosu | Beklenen sonuç | Gereksinim |
| --- | --- | --- |
| Çalışan admin'e ait bir adresi çağırır | İstek reddedilir | FG-06, FOG-01 |
| İki çalışan aynı görevi ister, admin birini onaylar | Görev ona atanır, diğeri reddedilir | FG-11, FG-13 |
| Admin çalışan ajanı durdurur, ajan sonradan rapor verir | Rapor işlenmez, çalışma "durduruldu" kalır | FG-18, FOG-06 |
| Ajan raporu sonuç satırı içermez | Çalışma "tıkandı" sayılır | FG-16 |
| Sunucu kapalıyken rutin zamanı geçer | Açılınca tek görev oluşur | FG-20 |
| Yedek alınıp geri yüklenir | Görevler, yorumlar ve atamalar aynı kalır | FG-22 |

## 11. Proje önerisindeki hedeflerin karşılanması

| Öneri formundaki hedef | Karşılığı |
| --- | --- |
| Sürükle-bırak kanban panosu ve görev ayrıntıları | FG-05 - FG-09 |
| Çok kullanıcılı yapı, roller ve atama | FG-01 - FG-04, FG-06, FG-11 - FG-13 |
| Görevin tek tıkla ajana verilmesi, bütçe ve yorumla devam | FG-15 - FG-18 |
| Claude aboneliği ya da API key ile çalışma | FG-19 |
| Zamanlanan rutinler | FG-20 |
| Arşiv, yedekleme ve geri yükleme | FG-10, FG-22 |
| Türkçe ve İngilizce arayüz, güvenli kurulum ve giriş | FG-01, FG-03, FG-23, FOG-01 - FOG-03 |
| Analiz ve tasarım dokümanları | Bu doküman |
| Docker ile kurulum | FOG-09, bölüm 6.4 |

API key yöntemi, önerideki Anthropic'in yanında başka bulut sağlayıcılarını ve yerel modelleri de destekler. Claude üyeliği yönteminde sunucuda bir kez giriş yapmak gerekir.

## 12. Ekran görüntüleri

| Pano | Talepler |
| --- | --- |
| ![Pano](screenshots/board-light.png) | ![Talepler sayfası](screenshots/requests-light.png) |
| **Ajan sayfası** | **Ajanın raporu** |
| ![Ajan sayfası](screenshots/agent-light.png) | ![Ajanın raporu](screenshots/agent-run-light.png) |
