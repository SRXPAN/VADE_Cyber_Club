/* =====================================================================
   VADE Cyber Club — Політика приватності та керування cookies (RODO / GDPR)
   Безпечний DOM-рендер через createElement / textContent (без innerHTML та inline-стилів)
   ===================================================================== */

(() => {
  "use strict";

  const C = window.VADE_CONFIG || {};
  const SITE = C.site || {};
  const CONTACTS = C.contacts || {};

  const LANG_KEY = "vade_lang";
  const CONSENT_KEY = "vade_consent_v1";
  const LANG_ALIASES = { ua: "uk" };

  const DEFAULT_LANGS = [
    { code: "pl", label: "PL", name: "Polski", locale: "pl-PL" },
    { code: "uk", label: "UA", name: "Українська", locale: "uk-UA" },
    { code: "en", label: "EN", name: "English", locale: "en-GB" },
    { code: "ru", label: "RU", name: "Русский", locale: "ru-RU" },
  ];

  const LANGS = Array.isArray(C.languages?.list) && C.languages.list.length
    ? C.languages.list.filter((l) => l && l.code)
    : DEFAULT_LANGS;
  const CODES = LANGS.map((l) => l.code);
  const DEFAULT_LANG = CODES.includes(C.languages?.default) ? C.languages.default : "pl";

  const CLUB_NAME = SITE.fullName || "VADE Cyber Club";
  const CLUB_ADDRESS = CONTACTS.address || "Starowiślna 95, 31-052 Kraków";
  const CLUB_PHONE = CONTACTS.phoneLabel || "+48 515 588 475";

  // Безпечне сховище (на випадок приватного режиму чи блокування localStorage)
  const store = {
    get(key) {
      try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : null;
      } catch {
        return null;
      }
    },
    getRaw(key) {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    set(key, val) {
      try {
        localStorage.setItem(key, typeof val === "string" ? val : JSON.stringify(val));
      } catch {
        /* ігноруємо обмеження сховища */
      }
    },
    remove(key) {
      try {
        localStorage.removeItem(key);
      } catch {
        /* ігноруємо обмеження сховища */
      }
    },
  };

  function normLang(tag) {
    if (!tag) return null;
    const base = String(tag).toLowerCase().split(/[-_]/)[0];
    const code = LANG_ALIASES[base] || base;
    return CODES.includes(code) ? code : null;
  }

  function detectLanguage() {
    const fromUrl = normLang(new URLSearchParams(location.search).get("lang"));
    if (fromUrl) return fromUrl;
    const saved = normLang(store.getRaw(LANG_KEY));
    if (saved) return saved;
    const preferred = navigator.languages?.length ? navigator.languages : [navigator.language];
    for (const tag of preferred) {
      const code = normLang(tag);
      if (code) return code;
    }
    return DEFAULT_LANG;
  }

  let lang = detectLanguage();

  function readConsent() {
    const data = store.get(CONSENT_KEY);
    if (!data || typeof data !== "object") return null;
    return {
      analytics: Boolean(data.analytics),
      marketing: Boolean(data.marketing),
      ts: typeof data.ts === "number" ? data.ts : null,
    };
  }

  function saveConsent(choice) {
    const next = {
      analytics: Boolean(choice.analytics),
      marketing: Boolean(choice.marketing),
      ts: Date.now(),
    };
    store.set(CONSENT_KEY, next);
    if (typeof window.gtag === "function") {
      const ads = next.marketing ? "granted" : "denied";
      window.gtag("consent", "update", {
        analytics_storage: next.analytics ? "granted" : "denied",
        ad_storage: ads,
        ad_user_data: ads,
        ad_personalization: ads,
      });
    }
    return next;
  }

  function resetConsent() {
    store.remove(CONSENT_KEY);
    if (typeof window.gtag === "function") {
      window.gtag("consent", "update", {
        analytics_storage: "denied",
        ad_storage: "denied",
        ad_user_data: "denied",
        ad_personalization: "denied",
      });
    }
  }

  // Тексти політики приватності чотирма мовами (pl, uk, en, ru)
  const COPY = {
    pl: {
      pageTitle: "Polityka prywatności — VADE Cyber Club",
      metaDesc: "Polityka prywatności i plików cookie VADE Cyber Club (RODO / GDPR). Kraków, Starowiślna 95.",
      langAria: "Wybór języka",
      backHome: "Powrót na stronę główną",
      badge: "RODO / GDPR",
      title: "Polityka prywatności i plików cookie",
      lead: "Niniejsza polityka wyjaśnia, w jaki sposób przetwarzamy dane osobowe oraz wykorzystujemy pliki cookie i pamięć lokalną przeglądarki podczas korzystania ze strony VADE Cyber Club oraz naszych usług w Krakowie.",
      metaUpdatedLabel: "Aktualizacja:",
      metaUpdatedValue: "25.11.2026",
      metaJurisdictionLabel: "Jurysdykcja:",
      metaJurisdictionValue: "Polska / UE (RODO)",
      metaClubLabel: "Lokal:",
      toc: [
        { id: "sec-manage", label: "Ustawienia cookie" },
        { id: "sec-controller", label: "Administrator danych" },
        { id: "sec-purposes", label: "Cele i podstawy (RODO)" },
        { id: "sec-cookies", label: "Cookies i API statusu PC" },
        { id: "sec-recipients", label: "Odbiorcy danych" },
        { id: "sec-transfers", label: "Przekazywanie poza EOG" },
        { id: "sec-retention", label: "Okres przechowywania" },
        { id: "sec-rights", label: "Twoje prawa" },
        { id: "sec-complaint", label: "Skarga do UODO" },
      ],
      consentBox: {
        title: "Zarządzanie zgodą na pliki cookie",
        desc: "Narzędzia analityczne (Google Analytics 4) oraz marketingowe (Meta Pixel) są domyślnie zablokowane i uruchamiają się wyłącznie po wyrażeniu wyraźnej zgody. Wybór możesz zmienić lub wycofać w dowolnym momencie.",
        statusLabel: "Aktualny status zgody:",
        statusUnset: "Nie wybrano (narzędzia analityczne i marketingowe wyłączone)",
        statusAll: "Zaakceptowano wszystkie (analityczne i marketingowe)",
        statusNecessary: "Tylko niezbędne (analityczne i marketingowe wyłączone)",
        statusCustom: "Niestandardowy (analityka: {a}, marketing: {m})",
        on: "wł.",
        off: "wył.",
        necessaryTitle: "Niezbędne (techniczne i preferencje)",
        necessaryHint: "Zapisanie wybranego języka (vade_lang), wyboru cookies (vade_consent_v1) oraz atrybucji sesji (vade_utm).",
        analyticsTitle: "Analityczne (Google Analytics 4)",
        analyticsHint: "Pomagają mierzyć ruch na stronie i ulepszać działanie serwisu. Aktywowane wyłącznie za zgodą.",
        marketingTitle: "Marketingowe (Meta Pixel / Google Ads)",
        marketingHint: "Umożliwiają ocenę skuteczności kampanii reklamowych klubu. Aktywowane wyłącznie za zgodą.",
        btnSave: "Zapisz wybór",
        btnAcceptAll: "Akceptuj wszystkie",
        btnNecessary: "Tylko niezbędne",
        btnReset: "Resetuj zgodę (pokaż baner ponownie)",
        savedMsg: "Zapisano ustawienia plików cookie.",
        resetMsg: "Zgoda została zresetowana — baner cookies pojawi się ponownie na stronie głównej.",
      },
      controller: {
        title: "1. Administrator danych osobowych",
        intro: "Administratorem Twoich danych osobowych w rozumieniu art. 4 pkt 7 Rozporządzenia Parlamentu Europejskiego i Rady (UE) 2016/679 (RODO) jest:",
        fields: [
          { label: "Nazwa podmiotu", value: "[NAZWA FIRMY / IMIĘ I NAZWISKO]", placeholder: true },
          { label: "NIP", value: "[NIP]", placeholder: true },
          { label: "KRS / REGON", value: "[KRS / REGON]", placeholder: true },
          { label: "Adres siedziby", value: "[ADRES SIEDZIBY W KRAKOWIE]", placeholder: true },
          { label: "E-mail w sprawach RODO", value: "[EMAIL KONTAKTOWY]", placeholder: true },
          { label: "Adres lokalu i telefon", value: `${CLUB_NAME}, ${CLUB_ADDRESS}, tel. ${CLUB_PHONE}`, placeholder: false },
        ],
        note: "W sprawach dotyczących ochrony danych osobowych oraz realizacji przysługujących praw możesz skontaktować się z Administratorem pod wskazanym adresem e-mail lub korespondencyjnie.",
      },
      purposes: {
        title: "2. Cele i podstawy prawne przetwarzania",
        intro: "Przetwarzamy dane wyłącznie w konkretnie określonych celach i na podstawie odpowiednich przepisów RODO:",
        items: [
          {
            head: "Obsługa zapytań i rezerwacji stanowisk PC (art. 6 ust. 1 lit. b RODO)",
            body: "podejmowanie działań na żądanie osoby przed zawarciem umowy oraz realizacja usług klubu (kontakt telefoniczny, obsługa zapytań oraz przyszłe rezerwacje online stanowisk komputerowych — w tym imię lub nick, numer telefonu/e-mail i wybrane parametry sesji).",
          },
          {
            head: "Analityka ruchu i marketing (art. 6 ust. 1 lit. a RODO)",
            body: "wykorzystanie Google Analytics 4 oraz Meta Pixel wyłącznie na podstawie dobrowolnej zgody wyrażonej w banerze cookies. Masz prawo wycofać zgodę w dowolnym momencie — nie wpływa to na zgodność z prawem przetwarzania sprzed wycofania.",
          },
          {
            head: "Bezpieczeństwo serwisu i obrona przed roszczeniami (art. 6 ust. 1 lit. f RODO)",
            body: "prawnie uzasadniony interes Administratora polegający na ochronie strony przed atakami DDoS i nadużyciami, zapewnieniu ciągłości działania, diagnostyce błędów technicznych oraz ewentualnym ustaleniu, dochodzeniu lub obronie roszczeń.",
          },
          {
            head: "Obowiązki prawne i podatkowe (art. 6 ust. 1 lit. c RODO)",
            body: "wypełnianie obowiązków wynikających z przepisów podatkowych i rachunkowych przy świadczeniu odpłatnych usług w klubie.",
          },
        ],
      },
      cookies: {
        title: "3. Pliki cookie, pamięć lokalna oraz publiczne API statusu PC",
        intro: "Strona korzysta z pamięci przeglądarki (localStorage / sessionStorage) oraz opcjonalnych narzędzi zewnętrznych. Publiczna mapa stanowisk na stronie głównej pobiera wyłącznie zagregowany stan techniczny komputerów (wolny / zajęty / offline) bez danych osobowych gości.",
        headers: ["Mechanizm / Narzędzie", "Cel", "Podstawa prawna", "Okres ważności"],
        rows: [
          ["vade_lang (localStorage)", "Zapamiętanie wybranego języka interfejsu (PL/UA/EN/RU)", "Niezbędny do działania (art. 6 ust. 1 lit. f RODO)", "Do usunięcia przez użytkownika"],
          ["vade_consent_v1 (localStorage)", "Zapisanie decyzji dotyczącej plików cookie", "Obowiązek rozliczalności zgody (art. 6 ust. 1 lit. c/f RODO)", "Do wycofania lub usunięcia"],
          ["vade_utm (sessionStorage)", "Przekazanie parametrów UTM w obrębie jednej sesji", "Uzasadniony interes (art. 6 ust. 1 lit. f RODO)", "Do zamknięcia karty przeglądarki"],
          ["Cloudflare (ochrona Edge)", "Ochrona przed botami, ruchem automatycznym i DDoS", "Niezbędny dla bezpieczeństwa (art. 6 ust. 1 lit. f RODO)", "Sesyjnie / krótkoterminowo"],
          ["Google Analytics 4", "Statystyki odwiedzin i interakcji na stronie", "Zgoda użytkownika (art. 6 ust. 1 lit. a RODO)", "Zgodnie z ustawieniami GA4 (2–14 mies.)"],
          ["Meta Pixel", "Pomiar konwersji i skuteczności reklam", "Zgoda użytkownika (art. 6 ust. 1 lit. a RODO)", "Do 180 dni / do wycofania zgody"],
          ["Google Maps (iframe)", "Wyświetlenie mapy dojazdu do klubu na stronie głównej", "Uzasadniony interes / usługa mapowa Google", "Zgodnie z polityką Google"],
        ],
      },
      recipients: {
        title: "4. Odbiorcy danych",
        intro: "W zależności od sposobu korzystania ze strony i wyrażonych zgód dane mogą być powierzane lub udostępniane następującym kategoriom podmiotów:",
        items: [
          { head: "Cloudflare, Inc.", body: "hosting statyczny (Cloudflare Pages), sieć CDN, filtrowanie ruchu i ochrona przed DDoS." },
          { head: "Google Ireland Limited (Irlandia)", body: "Google Analytics 4 (wyłącznie po wyrażeniu zgody analitycznej), Google Fonts oraz osadzona mapa Google Maps." },
          { head: "Meta Platforms Ireland Limited (Irlandia)", body: "Meta Pixel (wyłącznie po wyrażeniu zgody marketingowej)." },
          { head: "Podmioty wspierające i organy publiczne", body: "upoważniony personel klubu, biuro rachunkowe, dostawcy hostingu/IT na podstawie umów powierzenia (art. 28 RODO), a także organy uprawnione na podstawie przepisów prawa." },
        ],
      },
      transfers: {
        title: "5. Przekazywanie danych poza Europejski Obszar Gospodarczy (EOG)",
        paragraphs: [
          "W związku z korzystaniem z infrastruktury Cloudflare oraz narzędzi Google i Meta, niektóre dane techniczne lub analityczne mogą być przekazywane do państw trzecich, w szczególności do Stanów Zjednoczonych.",
          "Przekazywanie odbywa się wyłącznie w oparciu o mechanizmy przewidziane w rozdziale V RODO: decyzję wykonawczą Komisji Europejskiej stwierdzającą odpowiedni stopień ochrony w ramach programu EU–U.S. Data Privacy Framework (DPF) dla certyfikowanych podmiotów oraz/lub Standardowe Klauzule Umowne (SCC) zatwierdzone przez Komisję Europejską.",
        ],
      },
      retention: {
        title: "6. Okres przechowywania danych",
        items: [
          { head: "Logi bezpieczeństwa i ruchu sieciowego (Cloudflare):", body: "przechowywane krótkoterminowo przez czas niezbędny do wykrywania incydentów i zapewnienia stabilności (zwykle od kilku dni do 30 dni)." },
          { head: "Dane analityczne i marketingowe:", body: "do momentu wycofania zgody lub upływu okresu retencji u dostawcy (np. GA4 maksymalnie 2–14 miesięcy, Meta Pixel do 180 dni)." },
          { head: "Dane zapytań, rezerwacji i rozliczeń:", body: "przez czas realizacji usługi, a następnie przez okres przedawnienia roszczeń oraz obowiązkowy okres przechowywania dokumentacji księgowo-podatkowej wynikający z polskiego prawa (zazwyczaj do 5 lat podatkowych)." },
          { head: "Preferencje lokalne w przeglądarce:", body: "do momentu ich usunięcia przez użytkownika lub wyczyszczenia danych witryny." },
        ],
      },
      rights: {
        title: "7. Prawa osoby, której dane dotyczą",
        intro: "Na zasadach określonych w RODO przysługują Ci następujące prawa:",
        items: [
          { head: "Prawo dostępu do danych (art. 15 RODO)", body: "uzyskanie potwierdzenia, czy dane są przetwarzane, oraz kopii danych." },
          { head: "Prawo do sprostowania (art. 16 RODO)", body: "poprawienie nieprawidłowych lub uzupełnienie niekompletnych danych." },
          { head: "Prawo do usunięcia danych (art. 17 RODO)", body: "tzw. prawo do bycia zapomnianym, gdy dane nie są już niezbędne lub zgoda została cofnięta." },
          { head: "Prawo do ograniczenia przetwarzania (art. 18 RODO)", body: "czasowe wstrzymanie operacji na danych w przypadkach przewidzianych prawem." },
          { head: "Prawo do przenoszenia danych (art. 20 RODO)", body: "otrzymanie danych przetwarzanych automatycznie na podstawie zgody lub umowy." },
          { head: "Prawo do sprzeciwu (art. 21 RODO)", body: "wobec przetwarzania opartego na prawnie uzasadnionym interesie Administratora." },
          { head: "Prawo do wycofania zgody (art. 7 ust. 3 RODO)", body: "w dowolnym momencie za pomocą panelu powyżej, bez wpływu na wcześniejsze przetwarzanie." },
        ],
        note: "Podanie danych przy rezerwacji lub kontakcie jest dobrowolne, lecz niezbędne do obsługi zgłoszenia. Nie podejmujemy wobec odwiedzających zautomatyzowanych decyzji wywołujących skutki prawne w rozumieniu art. 22 RODO.",
      },
      complaint: {
        title: "8. Prawo wniesienia skargi do organu nadzorczego",
        paragraphs: [
          "Jeżeli uznasz, że przetwarzanie Twoich danych osobowych narusza przepisy RODO, masz prawo wnieść skargę do organu nadzorczego — Prezesa Urzędu Ochrony Danych Osobowych (UODO):",
        ],
        authorityName: "Prezes Urzędu Ochrony Danych Osobowych (UODO)",
        authorityAddress: "ul. Stawki 2, 00-193 Warszawa, Polska",
        authorityUrlLabel: "Oficjalna strona UODO:",
        authorityUrl: "https://uodo.gov.pl",
      },
      footerTop: "Na górę",
      footerHome: "Strona główna",
    },

    uk: {
      pageTitle: "Політика конфіденційності — VADE Cyber Club",
      metaDesc: "Політика конфіденційності та cookies VADE Cyber Club (RODO / GDPR). Краків, Starowiślna 95.",
      langAria: "Вибір мови",
      backHome: "На головну",
      badge: "RODO / GDPR",
      title: "Політика приватності та файлів cookie",
      lead: "Цей документ пояснює, як ми обробляємо персональні дані та використовуємо файли cookie й локальне сховище браузера під час користування сайтом VADE Cyber Club і послугами клубу у Кракові.",
      metaUpdatedLabel: "Оновлено:",
      metaUpdatedValue: "25.11.2026",
      metaJurisdictionLabel: "Юрисдикція:",
      metaJurisdictionValue: "Польща / ЄС (RODO / GDPR)",
      metaClubLabel: "Заклад:",
      toc: [
        { id: "sec-manage", label: "Налаштування cookies" },
        { id: "sec-controller", label: "Адміністратор даних" },
        { id: "sec-purposes", label: "Цілі та підстави" },
        { id: "sec-cookies", label: "Cookies і статус ПК" },
        { id: "sec-recipients", label: "Отримувачі даних" },
        { id: "sec-transfers", label: "Передача за межі ЄЕЗ" },
        { id: "sec-retention", label: "Строки зберігання" },
        { id: "sec-rights", label: "Ваші права" },
        { id: "sec-complaint", label: "Скарга до UODO" },
      ],
      consentBox: {
        title: "Керування згодою на файли cookie",
        desc: "Аналітичні (Google Analytics 4) та маркетингові інструменти (Meta Pixel) заблоковані за замовчуванням і запускаються лише після вашої явної згоди. Ви можете змінити або відкликати вибір у будь-який момент.",
        statusLabel: "Поточний статус згоди:",
        statusUnset: "Не обрано (аналітика та маркетинг вимкнені)",
        statusAll: "Прийнято всі (аналітика та маркетинг)",
        statusNecessary: "Лише необхідні (аналітика та маркетинг вимкнені)",
        statusCustom: "Вибірковий (аналітика: {a}, маркетинг: {m})",
        on: "увімк.",
        off: "вимк.",
        necessaryTitle: "Необхідні (технічні та налаштування)",
        necessaryHint: "Збереження обраної мови (vade_lang), вибору cookies (vade_consent_v1) та UTM-атрибуції сесії (vade_utm).",
        analyticsTitle: "Аналітичні (Google Analytics 4)",
        analyticsHint: "Допомагають оцінювати відвідуваність і покращувати роботу сайту. Вмикаються лише за згодою.",
        marketingTitle: "Маркетингові (Meta Pixel / Google Ads)",
        marketingHint: "Дозволяють оцінювати ефективність рекламних кампаній клубу. Вмикаються лише за згодою.",
        btnSave: "Зберегти вибір",
        btnAcceptAll: "Прийняти всі",
        btnNecessary: "Лише необхідні",
        btnReset: "Скинути згоду (показати банер знову)",
        savedMsg: "Налаштування cookies збережено.",
        resetMsg: "Згоду скинуто — банер cookies знову з'явиться на головній сторінці.",
      },
      controller: {
        title: "1. Адміністратор персональних даних",
        intro: "Адміністратором ваших персональних даних у розумінні ст. 4 п. 7 Регламенту (ЄС) 2016/679 (RODO / GDPR) є:",
        fields: [
          { label: "Суб'єкт господарювання", value: "[ПОВНА НАЗВА ФОП/ТОВ]", placeholder: true },
          { label: "NIP", value: "[NIP]", placeholder: true },
          { label: "KRS / REGON", value: "[KRS/REGON]", placeholder: true },
          { label: "Юридична адреса", value: "[АДРЕСА]", placeholder: true },
          { label: "Контактний E-mail (RODO)", value: "[EMAIL]", placeholder: true },
          { label: "Адреса клубу та телефон", value: `${CLUB_NAME}, ${CLUB_ADDRESS}, тел. ${CLUB_PHONE}`, placeholder: false },
        ],
        note: "З усіх питань щодо захисту персональних даних та реалізації ваших прав ви можете звернутися до Адміністратора за вказаною електронною або поштовою адресою.",
      },
      purposes: {
        title: "2. Цілі та правові підстави обробки",
        intro: "Ми обробляємо дані виключно для визначених цілей і на законних підставах RODO / GDPR:",
        items: [
          {
            head: "Обслуговування запитів і бронювання ПК (ст. 6(1)(b) RODO)",
            body: "дії на запит клієнта до укладення договору та надання послуг клубу: телефонні звернення, консультації та майбутнє онлайн-бронювання комп'ютерних місць (ім'я/нікнейм, контактний телефон/email, обрана зона й час сесії).",
          },
          {
            head: "Веб-аналітика та маркетинг (ст. 6(1)(a) RODO)",
            body: "використання Google Analytics 4 і Meta Pixel виключно за добровільною згодою користувача. Ви маєте право відкликати згоду будь-коли без впливу на законність обробки до моменту відкликання.",
          },
          {
            head: "Безпека сервісу та захист від зловживань (ст. 6(1)(f) RODO)",
            body: "законний інтерес Адміністратора щодо захисту сайту від DDoS-атак, ботів і зловживань, діагностики збоїв, стабільної роботи платформи та захисту або пред'явлення правових вимог.",
          },
          {
            head: "Виконання податкових і бухгалтерських обов'язків (ст. 6(1)(c) RODO)",
            body: "виконання вимог польського податкового та бухгалтерського законодавства при наданні платних послуг.",
          },
        ],
      },
      cookies: {
        title: "3. Cookies, локальне сховище та публічне API статусу ПК",
        intro: "Сайт використовує локальне сховище браузера (localStorage / sessionStorage) та опціональні зовнішні сервіси. Публічна мапа комп'ютерів на головній сторінці (/api/status) передає лише технічний статус робочих місць (вільний / зайнятий / офлайн) без жодних персональних даних відвідувачів.",
        headers: ["Механізм / Сервіс", "Призначення", "Правова підстава", "Строк дії"],
        rows: [
          ["vade_lang (localStorage)", "Збереження обраної мови сайту (PL/UA/EN/RU)", "Необхідно для інтерфейсу (ст. 6(1)(f) RODO)", "До видалення користувачем"],
          ["vade_consent_v1 (localStorage)", "Фіксація вибору щодо файлів cookie", "Підтвердження згоди (ст. 6(1)(c)/(f) RODO)", "До відкликання або скидання"],
          ["vade_utm (sessionStorage)", "Збереження UTM-міток у межах однієї сесії", "Законний інтерес (ст. 6(1)(f) RODO)", "До закриття вкладки"],
          ["Cloudflare (захист Edge)", "Фільтрація ботів, технічна безпека, захист від DDoS", "Безпека сервісу (ст. 6(1)(f) RODO)", "Сесійно / короткостроково"],
          ["Google Analytics 4", "Статистика відвідувань та взаємодії з сайтом", "Згода користувача (ст. 6(1)(a) RODO)", "Згідно з налаштуваннями GA4 (2–14 міс.)"],
          ["Meta Pixel", "Вимірювання конверсій та ефективності реклами", "Згода користувача (ст. 6(1)(a) RODO)", "До 180 днів / до відкликання згоди"],
          ["Google Maps (iframe)", "Відображення інтерактивної карти проїзду до клубу", "Законний інтерес / сервіс карт Google", "Згідно з політикою Google"],
        ],
      },
      recipients: {
        title: "4. Отримувачі даних",
        intro: "Залежно від ваших дій та наданих згод дані можуть передаватися або доручатися таким категоріям отримувачів:",
        items: [
          { head: "Cloudflare, Inc.", body: "хостинг статичних файлів (Cloudflare Pages), CDN, маршрутизація та захист від DDoS-атак." },
          { head: "Google Ireland Limited (Ірландія)", body: "Google Analytics 4 (лише за наявності аналітичної згоди), Google Fonts та вбудована карта Google Maps." },
          { head: "Meta Platforms Ireland Limited (Ірландія)", body: "Meta Pixel (лише за наявності маркетингової згоди)." },
          { head: "Уповноважені підрядники й державні органи", body: "працівники клубу, бухгалтерія, ІТ-підрядники за договорами доручення обробки (ст. 28 RODO), а також державні органи у випадках, передбачених законом." },
        ],
      },
      transfers: {
        title: "5. Передача даних за межі ЄЕЗ",
        paragraphs: [
          "У зв'язку з використанням інфраструктури Cloudflare, а також сервісів Google та Meta, окремі технічні чи аналітичні дані можуть оброблятися на серверах поза межами Європейської економічної зони (зокрема у США).",
          "Така передача здійснюється на підставі механізмів розділу V RODO: рішення Європейської комісії про достатність захисту в межах EU–U.S. Data Privacy Framework (DPF) для сертифікованих компаній та/або Стандартних договірних застережень (SCC), затверджених Європейською комісією.",
        ],
      },
      retention: {
        title: "6. Строки зберігання даних",
        items: [
          { head: "Технічні логи безпеки (Cloudflare):", body: "короткостроково протягом часу, необхідного для виявлення інцидентів та стабільності мережі (зазвичай від кількох днів до 30 днів)." },
          { head: "Аналітичні та рекламні дані:", body: "до моменту відкликання згоди або завершення строку зберігання у постачальника (наприклад, GA4 до 2–14 місяців, Meta Pixel до 180 днів)." },
          { head: "Дані бронювань, звернень і розрахунків:", body: "протягом надання послуги, а далі — протягом строку позовної давності та обов'язкового зберігання податково-бухгалтерських документів за законодавством Польщі (зазвичай до 5 податкових років)." },
          { head: "Локальні налаштування браузера:", body: "до очищення користувачем у браузері або через панель керування вище." },
        ],
      },
      rights: {
        title: "7. Права суб'єкта даних",
        intro: "Відповідно до RODO / GDPR ви маєте такі права:",
        items: [
          { head: "Право доступу до даних (ст. 15 RODO)", body: "отримати підтвердження обробки та копію своїх персональних даних." },
          { head: "Право на виправлення (ст. 16 RODO)", body: "уточнити неточні або доповнити неповні дані." },
          { head: "Право на видалення (ст. 17 RODO)", body: "вимагати видалення даних («право бути забутим»), якщо підстави обробки зникли або згоду відкликано." },
          { head: "Право на обмеження обробки (ст. 18 RODO)", body: "тимчасово зупинити обробку даних у випадках, визначених законом." },
          { head: "Право на перенесення даних (ст. 20 RODO)", body: "отримати дані, що обробляються автоматизовано на підставі згоди або договору." },
          { head: "Право на заперечення (ст. 21 RODO)", body: "заперечити проти обробки, що здійснюється на підставі законного інтересу Адміністратора." },
          { head: "Право відкликати згоду (ст. 7(3) RODO)", body: "у будь-який момент через панель вище, без впливу на законність попередньої обробки." },
        ],
        note: "Надання даних під час звернення чи бронювання є добровільним, але необхідним для обробки запиту. Щодо відвідувачів сайту не приймаються автоматизовані рішення, які породжують юридичні наслідки (ст. 22 RODO).",
      },
      complaint: {
        title: "8. Право на подання скарги до наглядового органу",
        paragraphs: [
          "Якщо ви вважаєте, що обробка ваших персональних даних порушує норми RODO, ви маєте право подати скаргу до польського наглядового органу — Голови Управління захисту персональних даних (Prezes Urzędu Ochrony Danych Osobowych — UODO):",
        ],
        authorityName: "Prezes Urzędu Ochrony Danych Osobowych (UODO)",
        authorityAddress: "ul. Stawki 2, 00-193 Warszawa, Польща",
        authorityUrlLabel: "Офіційний сайт UODO:",
        authorityUrl: "https://uodo.gov.pl",
      },
      footerTop: "Догори",
      footerHome: "На головну",
    },

    en: {
      pageTitle: "Privacy Policy — VADE Cyber Club",
      metaDesc: "Privacy & Cookie Policy of VADE Cyber Club (GDPR / RODO). Kraków, Starowiślna 95.",
      langAria: "Language selection",
      backHome: "Back to home",
      badge: "GDPR / RODO",
      title: "Privacy & Cookie Policy",
      lead: "This policy explains how we process personal data and use cookies and browser local storage when you visit the VADE Cyber Club website or use our gaming club services in Kraków.",
      metaUpdatedLabel: "Last updated:",
      metaUpdatedValue: "25.11.2026",
      metaJurisdictionLabel: "Jurisdiction:",
      metaJurisdictionValue: "Poland / EU (GDPR)",
      metaClubLabel: "Venue:",
      toc: [
        { id: "sec-manage", label: "Cookie settings" },
        { id: "sec-controller", label: "Data Controller" },
        { id: "sec-purposes", label: "Purposes & Legal Bases" },
        { id: "sec-cookies", label: "Cookies & PC Status API" },
        { id: "sec-recipients", label: "Data Recipients" },
        { id: "sec-transfers", label: "Transfers outside EEA" },
        { id: "sec-retention", label: "Retention" },
        { id: "sec-rights", label: "Your Rights" },
        { id: "sec-complaint", label: "UODO Complaint" },
      ],
      consentBox: {
        title: "Manage Cookie Consent",
        desc: "Analytics (Google Analytics 4) and marketing tools (Meta Pixel) are blocked by default and load only after your explicit consent. You can update or withdraw your consent at any time.",
        statusLabel: "Current consent status:",
        statusUnset: "Not selected yet (analytics and marketing disabled)",
        statusAll: "All accepted (analytics and marketing)",
        statusNecessary: "Necessary only (analytics and marketing disabled)",
        statusCustom: "Custom (analytics: {a}, marketing: {m})",
        on: "on",
        off: "off",
        necessaryTitle: "Strictly Necessary (technical & preferences)",
        necessaryHint: "Stores your selected language (vade_lang), consent decision (vade_consent_v1), and session UTM attribution (vade_utm).",
        analyticsTitle: "Analytics (Google Analytics 4)",
        analyticsHint: "Helps measure site traffic and improve user experience. Enabled only with your consent.",
        marketingTitle: "Marketing (Meta Pixel / Google Ads)",
        marketingHint: "Helps measure club ad campaign performance. Enabled only with your consent.",
        btnSave: "Save choices",
        btnAcceptAll: "Accept all",
        btnNecessary: "Necessary only",
        btnReset: "Reset consent (show banner again)",
        savedMsg: "Cookie preferences have been saved.",
        resetMsg: "Consent has been reset — the cookie banner will appear again on the main page.",
      },
      controller: {
        title: "1. Data Controller",
        intro: "The Controller of your personal data within the meaning of Article 4(7) of Regulation (EU) 2016/679 (GDPR) is:",
        fields: [
          { label: "Legal entity", value: "[COMPANY NAME / FULL NAME]", placeholder: true },
          { label: "NIP (Tax ID)", value: "[NIP]", placeholder: true },
          { label: "KRS / REGON", value: "[KRS / REGON]", placeholder: true },
          { label: "Registered address", value: "[REGISTERED ADDRESS IN KRAKÓW]", placeholder: true },
          { label: "Privacy contact e-mail", value: "[CONTACT EMAIL]", placeholder: true },
          { label: "Club venue & phone", value: `${CLUB_NAME}, ${CLUB_ADDRESS}, tel. ${CLUB_PHONE}`, placeholder: false },
        ],
        note: "For any privacy inquiries or to exercise your GDPR rights, please contact the Controller via the e-mail or postal address listed above.",
      },
      purposes: {
        title: "2. Purposes and Legal Bases of Processing",
        intro: "We process personal data solely for specified purposes and on valid legal bases under GDPR:",
        items: [
          {
            head: "Handling inquiries and PC reservations (Art. 6(1)(b) GDPR)",
            body: "taking steps prior to entering into a contract and providing club services — phone inquiries, customer support, and future online PC station reservations (such as name/nickname, phone/e-mail, and chosen station/session time).",
          },
          {
            head: "Website analytics and marketing (Art. 6(1)(a) GDPR)",
            body: "loading Google Analytics 4 and Meta Pixel strictly based on your voluntary consent in the cookie banner. You may withdraw consent at any time without affecting the lawfulness of prior processing.",
          },
          {
            head: "Service security and abuse prevention (Art. 6(1)(f) GDPR)",
            body: "our legitimate interest in protecting the website against DDoS attacks and abuse, ensuring availability, diagnosing technical issues, and establishing, exercising, or defending legal claims.",
          },
          {
            head: "Tax and accounting compliance (Art. 6(1)(c) GDPR)",
            body: "fulfilling statutory tax and accounting obligations under Polish law for paid club services.",
          },
        ],
      },
      cookies: {
        title: "3. Cookies, Local Storage & Public PC Status API",
        intro: "The site uses browser storage (localStorage / sessionStorage) and optional third-party tools. The live PC map on the homepage (/api/status) transmits only technical station states (free / busy / offline) without visitor personal data.",
        headers: ["Mechanism / Tool", "Purpose", "Legal Basis", "Retention"],
        rows: [
          ["vade_lang (localStorage)", "Remembers selected interface language (PL/UA/EN/RU)", "Necessary / legitimate interest (Art. 6(1)(f))", "Until cleared by user"],
          ["vade_consent_v1 (localStorage)", "Stores your cookie consent choice", "Consent accountability (Art. 6(1)(c)/(f))", "Until withdrawn or reset"],
          ["vade_utm (sessionStorage)", "Preserves UTM campaign tags during one browsing session", "Legitimate interest (Art. 6(1)(f))", "Until browser tab closes"],
          ["Cloudflare (Edge security)", "Bot filtering, network security, DDoS mitigation", "Service security (Art. 6(1)(f))", "Session / short-term"],
          ["Google Analytics 4", "Website traffic and interaction statistics", "User consent (Art. 6(1)(a))", "Per GA4 retention settings (2–14 months)"],
          ["Meta Pixel", "Ad conversion measurement", "User consent (Art. 6(1)(a))", "Up to 180 days / until withdrawn"],
          ["Google Maps (iframe)", "Displays interactive directions map on homepage", "Legitimate interest / Google Maps service", "Per Google policy"],
        ],
      },
      recipients: {
        title: "4. Data Recipients",
        intro: "Depending on how you interact with the website and your consent choices, data may be processed by or shared with:",
        items: [
          { head: "Cloudflare, Inc.", body: "static site hosting (Cloudflare Pages), CDN, traffic filtering, and DDoS protection." },
          { head: "Google Ireland Limited (Ireland)", body: "Google Analytics 4 (only with analytics consent), Google Fonts, and embedded Google Maps." },
          { head: "Meta Platforms Ireland Limited (Ireland)", body: "Meta Pixel (only with marketing consent)." },
          { head: "Authorized processors & public authorities", body: "authorized club staff, accounting and IT/hosting vendors bound by DPAs (Art. 28 GDPR), and public authorities when required by law." },
        ],
      },
      transfers: {
        title: "5. Transfers Outside the European Economic Area (EEA)",
        paragraphs: [
          "Due to the use of Cloudflare infrastructure as well as Google and Meta tools, certain technical or analytical data may be transferred to third countries, in particular the United States.",
          "Any such transfers rely on Chapter V GDPR safeguards: the European Commission adequacy decision for the EU–U.S. Data Privacy Framework (DPF) for certified providers and/or European Commission Standard Contractual Clauses (SCC).",
        ],
      },
      retention: {
        title: "6. Data Retention Periods",
        items: [
          { head: "Security and edge traffic logs (Cloudflare):", body: "retained short-term as necessary for incident detection and operational stability (typically a few days up to 30 days)." },
          { head: "Analytics and marketing data:", body: "until consent is withdrawn or the provider's configured retention expires (e.g., GA4 2–14 months, Meta Pixel up to 180 days)." },
          { head: "Reservations, inquiries & billing records:", body: "for the duration of service delivery and subsequently for statutory limitation and tax/accounting retention periods under Polish law (typically up to 5 fiscal years)." },
          { head: "Browser local preferences:", body: "until cleared in your browser settings or via the consent controls above." },
        ],
      },
      rights: {
        title: "7. Your Rights Under GDPR",
        intro: "Subject to the conditions set out in GDPR, you have the right to:",
        items: [
          { head: "Right of access (Art. 15 GDPR)", body: "obtain confirmation of processing and a copy of your personal data." },
          { head: "Right to rectification (Art. 16 GDPR)", body: "correct inaccurate or complete incomplete personal data." },
          { head: "Right to erasure (Art. 17 GDPR)", body: "request deletion ('right to be forgotten') where data is no longer necessary or consent is withdrawn." },
          { head: "Right to restriction of processing (Art. 18 GDPR)", body: "temporarily restrict processing in legally defined circumstances." },
          { head: "Right to data portability (Art. 20 GDPR)", body: "receive data processed by automated means based on consent or contract." },
          { head: "Right to object (Art. 21 GDPR)", body: "object to processing based on the Controller's legitimate interest." },
          { head: "Right to withdraw consent (Art. 7(3) GDPR)", body: "at any time using the panel above, without affecting prior lawful processing." },
        ],
        note: "Providing personal data for bookings or inquiries is voluntary, though necessary to process your request. No automated decision-making producing legal effects (Art. 22 GDPR) is carried out.",
      },
      complaint: {
        title: "8. Right to Lodge a Complaint",
        paragraphs: [
          "If you believe that the processing of your personal data infringes GDPR, you have the right to lodge a complaint with the Polish supervisory authority — the President of the Personal Data Protection Office (Prezes Urzędu Ochrony Danych Osobowych — UODO):",
        ],
        authorityName: "Prezes Urzędu Ochrony Danych Osobowych (UODO)",
        authorityAddress: "ul. Stawki 2, 00-193 Warszawa, Poland",
        authorityUrlLabel: "Official UODO website:",
        authorityUrl: "https://uodo.gov.pl",
      },
      footerTop: "Back to top",
      footerHome: "Home",
    },

    ru: {
      pageTitle: "Политика конфиденциальности — VADE Cyber Club",
      metaDesc: "Политика конфиденциальности и cookies VADE Cyber Club (RODO / GDPR). Краков, Starowiślna 95.",
      langAria: "Выбор языка",
      backHome: "На главную",
      badge: "RODO / GDPR",
      title: "Политика конфиденциальности и файлов cookie",
      lead: "Настоящая политика объясняет, как мы обрабатываем персональные данные и используем файлы cookie и локальное хранилище браузера при посещении сайта VADE Cyber Club и пользовании услугами клуба в Кракове.",
      metaUpdatedLabel: "Обновлено:",
      metaUpdatedValue: "25.11.2026",
      metaJurisdictionLabel: "Юрисдикция:",
      metaJurisdictionValue: "Польша / ЕС (RODO / GDPR)",
      metaClubLabel: "Клуб:",
      toc: [
        { id: "sec-manage", label: "Настройки cookies" },
        { id: "sec-controller", label: "Администратор данных" },
        { id: "sec-purposes", label: "Цели и основания" },
        { id: "sec-cookies", label: "Cookies и статус ПК" },
        { id: "sec-recipients", label: "Получатели данных" },
        { id: "sec-transfers", label: "Передача за пределы ЕЭЗ" },
        { id: "sec-retention", label: "Сроки хранения" },
        { id: "sec-rights", label: "Ваши права" },
        { id: "sec-complaint", label: "Жалоба в UODO" },
      ],
      consentBox: {
        title: "Управление согласием на файлы cookie",
        desc: "Аналитические (Google Analytics 4) и маркетинговые инструменты (Meta Pixel) по умолчанию заблокированы и запускаются только после вашего явного согласия. Вы можете изменить или отозвать выбор в любой момент.",
        statusLabel: "Текущий статус согласия:",
        statusUnset: "Не выбран (аналитика и маркетинг отключены)",
        statusAll: "Приняты все (аналитика и маркетинг)",
        statusNecessary: "Только необходимые (аналитика и маркетинг отключены)",
        statusCustom: "Выборочно (аналитика: {a}, маркетинг: {m})",
        on: "вкл.",
        off: "выкл.",
        necessaryTitle: "Необходимые (технические и настройки)",
        necessaryHint: "Сохранение выбранного языка (vade_lang), выбора cookies (vade_consent_v1) и UTM-меток сессии (vade_utm).",
        analyticsTitle: "Аналитические (Google Analytics 4)",
        analyticsHint: "Помогают анализировать посещаемость и улучшать работу сайта. Включаются только при наличии согласия.",
        marketingTitle: "Маркетинговые (Meta Pixel / Google Ads)",
        marketingHint: "Позволяют оценивать эффективность рекламных кампаний клуба. Включаются только при наличии согласия.",
        btnSave: "Сохранить выбор",
        btnAcceptAll: "Принять все",
        btnNecessary: "Только необходимые",
        btnReset: "Сбросить согласие (показать баннер снова)",
        savedMsg: "Настройки файлов cookie сохранены.",
        resetMsg: "Согласие сброшено — баннер cookies снова появится на главной странице.",
      },
      controller: {
        title: "1. Администратор персональных данных",
        intro: "Администратором ваших персональных данных в смысле ст. 4 п. 7 Регламента (ЕС) 2016/679 (RODO / GDPR) является:",
        fields: [
          { label: "Юридическое лицо / ИП", value: "[ПОЛНОЕ НАЗВАНИЕ ФЛП/ООО]", placeholder: true },
          { label: "NIP", value: "[NIP]", placeholder: true },
          { label: "KRS / REGON", value: "[KRS / REGON]", placeholder: true },
          { label: "Юридический адрес", value: "[АДРЕС В КРАКОВЕ]", placeholder: true },
          { label: "Контактный E-mail (RODO)", value: "[КОНТАКТНЫЙ EMAIL]", placeholder: true },
          { label: "Адрес клуба и телефон", value: `${CLUB_NAME}, ${CLUB_ADDRESS}, тел. ${CLUB_PHONE}`, placeholder: false },
        ],
        note: "По всем вопросам защиты персональных данных и реализации ваших прав вы можете обратиться к Администратору по указанному электронному или почтовому адресу.",
      },
      purposes: {
        title: "2. Цели и правовые основания обработки",
        intro: "Мы обрабатываем данные исключительно в определенных целях и на законных основаниях RODO / GDPR:",
        items: [
          {
            head: "Обработка обращений и бронирование ПК (ст. 6(1)(b) RODO)",
            body: "действия по запросу клиента до заключения договора и оказание услуг клуба: телефонные обращения, консультации и будущее онлайн-бронирование компьютерных мест (имя/никнейм, телефон/email, выбранная зона и время сессии).",
          },
          {
            head: "Веб-аналитика и маркетинг (ст. 6(1)(a) RODO)",
            body: "использование Google Analytics 4 и Meta Pixel исключительно на основании добровольного согласия пользователя. Вы вправе отозвать согласие в любой момент без влияния на законность обработки до отзыва.",
          },
          {
            head: "Безопасность сервиса и защита от злоупотреблений (ст. 6(1)(f) RODO)",
            body: "законный интерес Администратора по защите сайта от DDoS-атак, ботов и злоупотреблений, диагностике сбоев и защите или предъявлению правовых требований.",
          },
          {
            head: "Исполнение налоговых и бухгалтерских обязанностей (ст. 6(1)(c) RODO)",
            body: "соблюдение требований польского налогового и бухгалтерского законодательства при оказании платных услуг.",
          },
        ],
      },
      cookies: {
        title: "3. Cookies, локальное хранилище и публичное API статуса ПК",
        intro: "Сайт использует локальное хранилище браузера (localStorage / sessionStorage) и опциональные внешние сервисы. Публичная карта компьютеров на главной странице (/api/status) передает только технический статус мест (свободно / занято / офлайн) без персональных данных посетителей.",
        headers: ["Механизм / Сервис", "Назначение", "Правовое основание", "Срок действия"],
        rows: [
          ["vade_lang (localStorage)", "Сохранение выбранного языка сайта (PL/UA/EN/RU)", "Необходимо для интерфейса (ст. 6(1)(f) RODO)", "До удаления пользователем"],
          ["vade_consent_v1 (localStorage)", "Фиксация выбора относительно файлов cookie", "Подтверждение согласия (ст. 6(1)(c)/(f) RODO)", "До отзыва или сброса"],
          ["vade_utm (sessionStorage)", "Сохранение UTM-меток в рамках одной сессии", "Законный интерес (ст. 6(1)(f) RODO)", "До закрытия вкладки"],
          ["Cloudflare (защита Edge)", "Фильтрация ботов, техническая безопасность, защита от DDoS", "Безопасность сервиса (ст. 6(1)(f) RODO)", "Сессионно / краткосрочно"],
          ["Google Analytics 4", "Статистика посещений и взаимодействий с сайтом", "Согласие пользователя (ст. 6(1)(a) RODO)", "Согласно настройкам GA4 (2–14 мес.)"],
          ["Meta Pixel", "Оценка конверсий и эффективности рекламы", "Согласие пользователя (ст. 6(1)(a) RODO)", "До 180 дней / до отзыва согласия"],
          ["Google Maps (iframe)", "Отображение карты проезда к клубу на главной странице", "Законный интерес / сервис карт Google", "Согласно политике Google"],
        ],
      },
      recipients: {
        title: "4. Получатели данных",
        intro: "В зависимости от ваших действий и выданных согласий данные могут передаваться или поручаться следующим категориям получателей:",
        items: [
          { head: "Cloudflare, Inc.", body: "хостинг статических файлов (Cloudflare Pages), CDN, фильтрация трафика и защита от DDoS-атак." },
          { head: "Google Ireland Limited (Ирландия)", body: "Google Analytics 4 (только при наличии аналитического согласия), Google Fonts и встроенная карта Google Maps." },
          { head: "Meta Platforms Ireland Limited (Ирландия)", body: "Meta Pixel (только при наличии маркетингового согласия)." },
          { head: "Уполномоченные подрядчики и госорганы", body: "сотрудники клуба, бухгалтерия, ИТ-подрядчики по договорам поручения обработки (ст. 28 RODO), а также государственные органы в случаях, предусмотренных законом." },
        ],
      },
      transfers: {
        title: "5. Передача данных за пределы ЕЭЗ",
        paragraphs: [
          "В связи с использованием инфраструктуры Cloudflare, а также инструментов Google и Meta, отдельные технические или аналитические данные могут обрабатываться на серверах за пределами Европейской экономической зоны (в частности, в США).",
          "Такая передача осуществляется на основании механизмов главы V RODO: решения Европейской комиссии об адекватности защиты в рамках EU–U.S. Data Privacy Framework (DPF) для сертифицированных компаний и/или Стандартных договорных оговорок (SCC), утвержденных Европейской комиссией.",
        ],
      },
      retention: {
        title: "6. Сроки хранения данных",
        items: [
          { head: "Технические логи безопасности (Cloudflare):", body: "краткосрочно в течение времени, необходимого для выявления инцидентов и стабильности сети (обычно от нескольких дней до 30 дней)." },
          { head: "Аналитические и маркетинговые данные:", body: "до отзыва согласия или истечения срока хранения у поставщика (например, GA4 2–14 месяцев, Meta Pixel до 180 дней)." },
          { head: "Данные бронирований, обращений и расчетов:", body: "в течение оказания услуги, а затем в течение срока исковой давности и обязательного хранения налогово-бухгалтерских документов по праву Польши (обычно до 5 налоговых лет)." },
          { head: "Локальные настройки браузера:", body: "до очистки пользователем в браузере или через панель управления выше." },
        ],
      },
      rights: {
        title: "7. Права субъекта данных",
        intro: "В соответствии с RODO / GDPR вы обладаете следующими правами:",
        items: [
          { head: "Право доступа к данным (ст. 15 RODO)", body: "получить подтверждение обработки и копию своих персональных данных." },
          { head: "Право на исправление (ст. 16 RODO)", body: "уточнить неточные или дополнить неполные данные." },
          { head: "Право на удаление (ст. 17 RODO)", body: "потребовать удаления данных («право быть забытым»), если основания обработки отпали или согласие отозвано." },
          { head: "Право на ограничение обработки (ст. 18 RODO)", body: "временно приостановить обработку данных в случаях, предусмотренных законом." },
          { head: "Право на переносимость данных (ст. 20 RODO)", body: "получить данные, обрабатываемые автоматически на основании согласия или договора." },
          { head: "Право на возражение (ст. 21 RODO)", body: "возразить против обработки на основании законного интереса Администратора." },
          { head: "Право отозвать согласие (ст. 7(3) RODO)", body: "в любой момент через панель выше, без влияния на законность предыдущей обработки." },
        ],
        note: "Предоставление данных при обращении или бронировании добровольно, но необходимо для обработки запроса. В отношении посетителей не принимаются автоматизированные решения, влекущие юридические последствия (ст. 22 RODO).",
      },
      complaint: {
        title: "8. Право на подачу жалобы в надзорный орган",
        paragraphs: [
          "Если вы считаете, что обработка ваших персональных данных нарушает нормы RODO, вы вправе подать жалобу в польский надзорный орган — Президенту Управления по защите персональных данных (Prezes Urzędu Ochrony Danych Osobowych — UODO):",
        ],
        authorityName: "Prezes Urzędu Ochrony Danych Osobowych (UODO)",
        authorityAddress: "ul. Stawki 2, 00-193 Warszawa, Польша",
        authorityUrlLabel: "Официальный сайт UODO:",
        authorityUrl: "https://uodo.gov.pl",
      },
      footerTop: "Наверх",
      footerHome: "На главную",
    },
  };

  // Допоміжна функція безпечного створення DOM-елементів
  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "className") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k === "checked") node.checked = Boolean(v);
      else if (k === "disabled") node.disabled = Boolean(v);
      else node.setAttribute(k, String(v));
    }
    const list = Array.isArray(children) ? children : [children];
    for (const child of list) {
      if (child == null) continue;
      if (typeof child === "string") node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  function homeHref() {
    const params = new URLSearchParams(location.search);
    return params.has("lang") ? `index.html?lang=${encodeURIComponent(lang)}` : "index.html";
  }

  function formatStatusText(c, cbox) {
    if (!c) return cbox.statusUnset;
    if (c.analytics && c.marketing) return cbox.statusAll;
    if (!c.analytics && !c.marketing) return cbox.statusNecessary;
    return cbox.statusCustom
      .replace("{a}", c.analytics ? cbox.on : cbox.off)
      .replace("{m}", c.marketing ? cbox.on : cbox.off);
  }

  function renderLangSwitch() {
    const box = document.getElementById("langSwitch");
    if (!box) return;
    const t = COPY[lang] || COPY.pl;
    box.setAttribute("aria-label", t.langAria);
    box.replaceChildren(
      ...LANGS.map((l) => {
        const btn = el("button", {
          className: "lang-switch__btn",
          type: "button",
          "data-lang": l.code,
          lang: l.code,
          title: l.name,
          "aria-pressed": String(l.code === lang),
          text: l.label,
        });
        btn.addEventListener("click", () => setLanguage(l.code));
        return btn;
      })
    );
  }

  function renderListSection(id, sectionData) {
    return el("article", { className: "privacy-card", id }, [
      el("h2", { className: "privacy-card__title", text: sectionData.title }),
      sectionData.intro ? el("p", { text: sectionData.intro }) : null,
      el(
        "ul",
        { className: "privacy-list" },
        sectionData.items.map((item) =>
          el("li", {}, [
            el("strong", { text: item.head }),
            " — ",
            item.body,
          ])
        )
      ),
      sectionData.note ? el("p", { text: sectionData.note }) : null,
    ]);
  }

  function renderConsentSection(t) {
    const cbox = t.consentBox;
    const current = readConsent();

    const statusValue = el("span", {
      className: "consent-status-bar__state",
      id: "consentStateText",
      text: formatStatusText(current, cbox),
    });

    const analyticsInput = el("input", {
      className: "switch",
      type: "checkbox",
      id: "consentAnalytics",
      checked: current ? current.analytics : false,
    });
    const marketingInput = el("input", {
      className: "switch",
      type: "checkbox",
      id: "consentMarketing",
      checked: current ? current.marketing : false,
    });

    const feedback = el("p", {
      className: "consent-feedback",
      id: "consentFeedback",
      role: "status",
      "aria-live": "polite",
    });

    const updateUi = (state, msg) => {
      statusValue.textContent = formatStatusText(state, cbox);
      analyticsInput.checked = Boolean(state && state.analytics);
      marketingInput.checked = Boolean(state && state.marketing);
      feedback.textContent = msg;
    };

    const btnSave = el("button", { className: "btn btn--primary btn--sm", type: "button", text: cbox.btnSave });
    btnSave.addEventListener("click", () => {
      const next = saveConsent({ analytics: analyticsInput.checked, marketing: marketingInput.checked });
      updateUi(next, cbox.savedMsg);
    });

    const btnAll = el("button", { className: "btn btn--ghost btn--sm", type: "button", text: cbox.btnAcceptAll });
    btnAll.addEventListener("click", () => {
      const next = saveConsent({ analytics: true, marketing: true });
      updateUi(next, cbox.savedMsg);
    });

    const btnNecessary = el("button", { className: "btn btn--ghost btn--sm", type: "button", text: cbox.btnNecessary });
    btnNecessary.addEventListener("click", () => {
      const next = saveConsent({ analytics: false, marketing: false });
      updateUi(next, cbox.savedMsg);
    });

    const btnReset = el("button", { className: "btn btn--text btn--sm", type: "button", text: cbox.btnReset });
    btnReset.addEventListener("click", () => {
      resetConsent();
      updateUi(null, cbox.resetMsg);
    });

    return el("section", { className: "privacy-card privacy-card--accent", id: "sec-manage" }, [
      el("h2", { className: "privacy-card__title", text: cbox.title }),
      el("p", { text: cbox.desc }),
      el("div", { className: "consent-status-bar" }, [
        el("span", { text: cbox.statusLabel }),
        statusValue,
      ]),
      el("div", { className: "consent-controls" }, [
        el("label", { className: "switch-row switch-row--locked" }, [
          el("span", {}, [
            el("b", { text: cbox.necessaryTitle }),
            el("small", { text: cbox.necessaryHint }),
          ]),
          el("input", { className: "switch", type: "checkbox", checked: true, disabled: true }),
        ]),
        el("label", { className: "switch-row", for: "consentAnalytics" }, [
          el("span", {}, [
            el("b", { text: cbox.analyticsTitle }),
            el("small", { text: cbox.analyticsHint }),
          ]),
          analyticsInput,
        ]),
        el("label", { className: "switch-row", for: "consentMarketing" }, [
          el("span", {}, [
            el("b", { text: cbox.marketingTitle }),
            el("small", { text: cbox.marketingHint }),
          ]),
          marketingInput,
        ]),
      ]),
      el("div", { className: "consent-actions" }, [btnSave, btnAll, btnNecessary, btnReset]),
      feedback,
    ]);
  }

  function renderPage() {
    const t = COPY[lang] || COPY.pl;
    document.documentElement.lang = lang;
    document.title = t.pageTitle;
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) metaDesc.setAttribute("content", t.metaDesc);

    const homeUrl = homeHref();
    const brandLink = document.getElementById("brandLink");
    if (brandLink) brandLink.setAttribute("href", homeUrl);
    const backBtn = document.getElementById("backHomeBtn");
    if (backBtn) {
      backBtn.setAttribute("href", homeUrl);
      backBtn.textContent = t.backHome;
    }

    renderLangSwitch();

    const root = document.getElementById("privacyRoot");
    if (!root) return;

    const hero = el("section", { className: "privacy-hero" }, [
      el("span", { className: "privacy-badge", text: t.badge }),
      el("h1", { className: "privacy-title", text: t.title }),
      el("p", { className: "privacy-lead", text: t.lead }),
      el("div", { className: "privacy-meta" }, [
        el("span", { className: "privacy-meta__item" }, [
          el("span", { className: "privacy-meta__label", text: t.metaUpdatedLabel }),
          el("strong", { text: t.metaUpdatedValue }),
        ]),
        el("span", { className: "privacy-meta__item" }, [
          el("span", { className: "privacy-meta__label", text: t.metaJurisdictionLabel }),
          el("strong", { text: t.metaJurisdictionValue }),
        ]),
        el("span", { className: "privacy-meta__item" }, [
          el("span", { className: "privacy-meta__label", text: t.metaClubLabel }),
          el("strong", { text: `${CLUB_NAME} · ${CLUB_ADDRESS}` }),
        ]),
      ]),
      el(
        "nav",
        { className: "toc", "aria-label": t.title },
        t.toc.map((item) => el("a", { className: "toc__link", href: `#${item.id}`, text: item.label }))
      ),
    ]);

    const controllerSec = el("article", { className: "privacy-card", id: "sec-controller" }, [
      el("h2", { className: "privacy-card__title", text: t.controller.title }),
      el("p", { text: t.controller.intro }),
      el(
        "div",
        { className: "entity-grid" },
        t.controller.fields.map((f) =>
          el("div", { className: "entity-field" }, [
            el("span", { className: "entity-field__label", text: f.label }),
            el("span", {
              className: f.placeholder ? "entity-field__val entity-field__val--placeholder" : "entity-field__val",
              text: f.value,
            }),
          ])
        )
      ),
      el("p", { text: t.controller.note }),
    ]);

    const cookiesSec = el("article", { className: "privacy-card", id: "sec-cookies" }, [
      el("h2", { className: "privacy-card__title", text: t.cookies.title }),
      el("p", { text: t.cookies.intro }),
      el("div", { className: "table-wrap" }, [
        el("table", { className: "cookie-table" }, [
          el("thead", {}, [
            el(
              "tr",
              {},
              t.cookies.headers.map((h) => el("th", { scope: "col", text: h }))
            ),
          ]),
          el(
            "tbody",
            {},
            t.cookies.rows.map((row) =>
              el(
                "tr",
                {},
                row.map((cell) => el("td", { text: cell }))
              )
            )
          ),
        ]),
      ]),
    ]);

    const transfersSec = el("article", { className: "privacy-card", id: "sec-transfers" }, [
      el("h2", { className: "privacy-card__title", text: t.transfers.title }),
      ...t.transfers.paragraphs.map((p) => el("p", { text: p })),
    ]);

    const complaintSec = el("article", { className: "privacy-card", id: "sec-complaint" }, [
      el("h2", { className: "privacy-card__title", text: t.complaint.title }),
      ...t.complaint.paragraphs.map((p) => el("p", { text: p })),
      el("div", { className: "entity-grid" }, [
        el("div", { className: "entity-field" }, [
          el("span", { className: "entity-field__label", text: t.complaint.authorityName }),
          el("span", { className: "entity-field__val", text: t.complaint.authorityAddress }),
        ]),
        el("div", { className: "entity-field" }, [
          el("span", { className: "entity-field__label", text: t.complaint.authorityUrlLabel }),
          el("a", {
            className: "entity-field__val",
            href: t.complaint.authorityUrl,
            target: "_blank",
            rel: "noopener noreferrer",
            text: t.complaint.authorityUrl,
          }),
        ]),
      ]),
    ]);

    root.replaceChildren(
      hero,
      renderConsentSection(t),
      controllerSec,
      renderListSection("sec-purposes", t.purposes),
      cookiesSec,
      renderListSection("sec-recipients", t.recipients),
      transfersSec,
      renderListSection("sec-retention", t.retention),
      renderListSection("sec-rights", t.rights),
      complaintSec
    );

    const footer = document.getElementById("privacyFooter");
    if (footer) {
      footer.replaceChildren(
        el("p", { text: `© ${new Date().getFullYear()} ${CLUB_NAME}` }),
        el("div", { className: "footer__links" }, [
          el("a", { href: homeUrl, text: t.footerHome }),
          el("a", { href: "#top", text: t.footerTop }),
        ])
      );
    }
  }

  function setLanguage(code) {
    const next = normLang(code);
    if (!next || next === lang) return;
    lang = next;
    store.set(LANG_KEY, lang);
    try {
      const url = new URL(location.href);
      if (url.searchParams.has("lang")) {
        url.searchParams.set("lang", lang);
        history.replaceState(null, "", url);
      }
    } catch {
      /* ігноруємо помилку history */
    }
    renderPage();
  }

  renderPage();
})();
