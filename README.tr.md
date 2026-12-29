<p align="center">
  <img src="docs/cover/cover.tr.jpg" alt="Vein: Blood ile yazıldı, damar gibi akar. Bir web sayfasının DOM ağacı anjiyogram gibi çizilmiş; tek bir kırmızı damar, a[title=&quot;Kan&quot;] seçicisiyle eşleşen öğeye gidiyor.">
</p>

<p align="center"><a href="README.md">English</a> · <b>Türkçe</b></p>

Vein, [Blood](https://github.com/anomalyco/blood) diliyle yazılmış, penceresiz (headless) bir tarayıcıdır.
HTML ayrıştırıcısı, DOM'u, CSS seçicileri, karakter kodlamaları ve ağ katmanı kendisine aittir. Hepsi
3,3 MB'lık tek bir programa derlenir.

Vein bir sayfayı indirir ya da HTML'i standart girdiden okur. Sonucu HTML, metin, bağlantı listesi, JSON
veya Markdown olarak standart çıktıya yazar. Bir CSS seçicisiyle sonucu daraltabilir ya da
yazmadan önce eşleşme arayabilirsiniz. [Bütün bir sitenin](#bütün-bir-site) sayfalarını listeleyebilir ya da
Markdown olarak kaydedebilirsiniz. [Neler çalışıyor](#neler-çalışıyor) bölümüne bakın.

```console
$ vein fetch https://tr.wikipedia.org/wiki/Toplardamar --select '#firstHeading, .mw-heading2 h2' --dump text
Toplardamar
Görevleri
Kaynakça
```

## Kurulum

Linux x86-64 için hazır programı [sürümler](https://github.com/ferdiunal/vein/releases) sayfasından
indirin. OpenSSL 3 ve en az glibc 2.34 ister; yani Ubuntu 22.04, Debian 12, Fedora 36 ve daha yeni
sistemlerde çalışır. Çıplak bir konteynerde `ca-certificates` paketi de gerekir.
Komut satırı veya MCP sunucusu için ayrıca V8 ya da Node.js kurmanız gerekmez.

```sh
sha256sum -c vein-0.7.0-linux-x86_64.tar.gz.sha256
tar xzf vein-0.7.0-linux-x86_64.tar.gz
./vein-0.7.0/vein --version
```

Kendiniz derlemek isterseniz [Blood 0.0.22](https://github.com/anomalyco/blood/releases/tag/v0.0.22),
Clang 16 veya üzeri ve OpenSSL 3 başlık dosyaları (`openssl-devel` veya `libssl-dev`) gerekir:

```sh
git clone https://github.com/ferdiunal/vein && cd vein
blood build vein.main --release -o vein
cp apps/vein/vein-browser.py .  # isteğe bağlı, sayfayı Chrome ile açmak için
```

## Kullanım

```sh
vein fetch example.com                                       # ayrıştırılmış sayfa, HTML olarak
vein fetch example.com --dump text                           # okurun gördüğü metin
vein fetch example.com --dump links                          # tüm bağlantılar, tam adresleriyle
vein fetch https://httpbin.org/html --select h1 --dump text  # yalnızca CSS seçicisiyle eşleşenler
vein fetch https://httpbin.org/html -o page.html --verbose   # sayfayı kaydet, her isteği bildir
```

Tarayıcıdan kaydettiğiniz bir HTML ile çalışmak için `parse` komutunu kullanın. Standart girdiden en çok
100 MiB okur, verdiğiniz adresi bağlantıları tamamlamak için kullanır ve ağa hiç istek göndermez.

```sh
vein parse https://httpbin.org/html --require h1 --select h1 --dump text < page.html
```

`--dump`, `--json`, `--markdown`, `--accessibility`, `--main-content`, `--select`, `--require` ve `--output`, `fetch` ve `parse` ile
çalışır. Diğer seçenekler yalnızca `fetch` içindir. Sayfaya gömülü JSON-LD verisini okumak için
`--select 'script[type="application/ld+json"]' --dump content` kullanın.

| Seçenek | Ne yapar |
|---|---|
| `--dump html\|text\|content\|links` | Ayrıştırılmış HTML (varsayılan), görünen metin, DOM `textContent` veya bağlantılar |
| `--json` | Sayfayı tek bir JSON değeri olarak yazdırır. `--dump json` ile aynıdır |
| `--markdown` | Markdown yazdırır. `--dump markdown` ile aynıdır |
| `--accessibility` | [Erişilebilirlik ağacını](#erişilebilirlik-ağacı) yazdırır. `--dump accessibility` ile aynıdır |
| `--browser` | JSON, Markdown veya erişilebilirlik ağacı için sayfayı Chrome'da, pencere göstermeden açar |
| `--show-browser` | Aynısını pencereyle yapar; tanınan bir doğrulamayı elle tamamlayabilirsiniz |
| `--no-browser` | Yalnızca Vein'in kendi HTTP istemcisini kullanır; Chrome ve Python gerekmez. Varsayılan budur |
| `--main-content` | Menüleri, kenar çubuklarını, üst ve alt bilgileri atlar. [Ayrıntılar](#yalnızca-ana-içerik) |
| `--select CSS` | Yalnızca eşleşen öğeleri yazdırır |
| `--require CSS` | Eşleşen öğe yoksa hiçbir şey yazmadan hata verir |
| `--output DOSYA`, `-o` | Sonucu dosyaya yazar |
| `--timeout SANİYE` | Her şey için tek süre sınırı. Varsayılan 30 |
| `--browser-headers` | Chrome'un kullanıcı aracısını, istemci ipuçlarını ve gezinme başlıklarını gönderir |
| `--profile KLASÖR` | Sayfayı kendi Chrome profilinizle açar. [Aşağıya](#kendi-chrome-profilinizi-kullanın) bakın |
| `--header "Ad: değer"` | Başlık ekler veya değiştirir. Birden çok kez verilebilir |
| `--cookie "ad=değer"` | Adresin sitesi için çerez, alt alan adları dahil. Birden çok kez verilebilir, `a=1; b=2` de olur |
| `--accept-markdown` | Siteden kendi Markdown'ını ister. `--markdown` ile kullanılır. [Ayrıntılar](#yalnızca-ana-içerik) |
| `--cookies DOSYA` | Tarayıcı çerezleriyle başlar: dışa aktarılmış JSON veya `cookies.txt`. Her çerez yalnızca kendi sitesine gider |
| `--user-agent METİN` | Kullanıcı aracısını değiştirir; `--browser-headers` ile birlikte de geçerlidir |
| `--proxy ADRES` | `http`, `https`, `socks4`, `socks4a`, `socks5` veya `socks5h` |
| `--obey-robots` | Sitenin `robots.txt` dosyasının yasakladığı sayfayı indirmez |
| `--same-origin-redirects` | Şema, sunucu adı veya etkin port değişiyorsa yönlendirmeyi izlemez. `robots.txt` için de geçerlidir |
| `--no-cookies` | `Set-Cookie` başlıklarını yok sayar ve çerez göndermez. `--cookie`, `--cookies` veya `Cookie` başlığıyla birlikte kullanılamaz |
| `--allow-private-network` | `127.0.0.1` ve `192.168.0.1` gibi adreslere izin verir |
| `--verbose`, `-v` | Her isteği ve durum kodunu standart hataya yazar |

`--cookie` ve `--cookies` ile verilen çerezler, sitenin yolda verdikleriyle birlikte tutulur. Bir sunucu `--cookie` ile
verdiğiniz çerezi yeniler veya silerse orada onunki geçerli olur. `--cookie` dosyadakinin yerine geçer; Vein dosyayı
değiştirmez. Çerezlerde oturumunuz olabilir ve onları alan herkes sizin adınıza giriş yapmış olur. Böyle çerezler
için dosyayı kullanın, çünkü komut satırını bilgisayarın diğer kullanıcıları da görebilir. `vein mcp` içinde bunun
yerine `browser_set_cookie` aracı vardır.

Vein başarılı olduğunda 0, hata olduğunda veya sayfa eksik geldiğinde 1, komut satırı yanlışsa 2 ile çıkar.
HTTP durum kodu tek başına başarıyı göstermez; örneğin bir giriş sayfası da 200 döndürebilir. Beklediğiniz
içeriğin geldiğinden emin olmak için `--require` kullanın.

## JSON ve Markdown

İki biçimden birini seçin. Sonuç standart çıktıya, hata iletileri standart hataya yazılır. Aşağıdaki
örnekler doğrudan terminale yazar.

```sh
vein fetch 'https://httpbin.org/html' --json
vein fetch 'https://httpbin.org/html' --markdown
vein fetch 'https://httpbin.org/html' --json --select h1 | jq '.headings'
printf '%s\n' '<h1>İlk ışık</h1><p><a href="/more">Devamını</a> okuyun.</p>' |
  vein parse https://example.com/ --markdown
```

HTML için `--json`; sayfanın adresini, başlığını ve okunabilir bütün metnini içeren tek bir nesne yazar.
Metni ve listeleri eşleşen öğelerle sınırlamak için `--select` kullanın; adres ve belge başlığı yine
gelir. Bir API'den gelen JSON yanıtı olduğu gibi aktarılır.

| Alan | İçeriği |
|---|---|
| `url`, `title`, `text` | Sayfanın adresi, başlığı ve belge sırasıyla okunabilir metni |
| `headings` | Her başlık için `level` ve `text` |
| `links`, `images` | Bağlantılar `href` ve `text`, görseller `src` ve `alt` ile. Göreli adresler sayfanın temel adresine göre tamamlanır |
| `tables` | Belge sırasıyla tablolar; her biri hücre metinlerinden oluşan satırlar içerir |
| `meta` | Her etiketin `name` ve `content` değeri; yinelenen adlar da korunur |
| `jsonld` | 2 MiB'a kadar her geçerli JSON-LD bloğu için bir nesne veya dizi; `@graph` girdileri korunur |

Metin; betikleri, stilleri ve `hidden` özniteliği olan öğeleri atlar. Hemen önündeki kısa metni tekrarlayan
`aria-hidden` öğeleri de atlar. Vein'in kendi istemcisi sunucunun gönderdiği HTML'i okur, stil dosyalarını ve
JavaScript'i işlemez. Satır içi stilleri ise okur: `style` özniteliğinde `display: none` veya `visibility: hidden` olan bir
kutu atlanır. Okur onu açabiliyorsa kalır: hemen önünde bir başlık, düğme ya da kapalı bir ARIA denetimi varsa veya sayfada
ona giden bir bağlantı varsa. Sayfadaki metnin çoğu böyle kutulardaysa hepsi kalır, çünkü bir betiği bekliyorlardır. Chrome
kullanılmadığında `--select`, adını verdiğiniz öğeyi stili ne olursa olsun yazdırır. Markdown başlıkları, listeleri, bağlantıları, diliyle birlikte kodu, açıklaması olan
görselleri ve tabloları korur. Yalnızca sayfa düzeni için kullanılan tabloları düz metin olarak okur. Sayfanın
yalnızca bir bölümünü almak için `--select` kullanın.

JSON, Markdown ve erişilebilirlik istekleri tarayıcı başlıklarıyla gönderilir. Vein HTML'i doğrudan indirir, Chrome'u
kendiliğinden başlatmaz. İçeriğini JavaScript ile oluşturan sayfalarda `--browser` ekleyin. HTTP hatalarında
ve tanınan doğrulama sayfalarında Vein sonuç yazmaz ve sıfırdan farklı bir kodla çıkar. `--browser` ya da
`--show-browser` işe yarayabilecekse ileti bunu söyler. Kısa bir sayfanın yalnızca sözleri doğrulamaya benziyorsa Vein sayfayı
yazdırır ve bunu standart hatada belirtir.

Chrome ile açmak için programın yanında `vein-browser.py`, ayrıca Google Chrome, Python 3.11+ ve Python için
Playwright (`python3 -m pip install playwright`) gerekir. Doğrulamayı masaüstünde kendiniz tamamlamak için
`--show-browser` kullanın. Pencere, Vein'in doğrulama olarak tanıdığı sayfalarda ve HTTP hatalarında açık
kalır. 200 ile yanıt veren bir oturum açma sayfası gibi diğer sayfalar olduğu gibi yazdırılır. Chrome'un
bağlantıları yardımcının içindeki bir vekil sunucudan geçer; o da yalnızca herkese açık adreslere ve 443
numaralı porta izin verir. Chrome, `--cookies` ve `--obey-robots` dahil özel ağ seçeneklerini uygulayamaz; bu yüzden Vein
ikisinin birlikte kullanılmasını reddeder. Çevrimdışı `parse` hiçbir zaman Chrome başlatmaz.

Chrome ile açılan sayfayı Vein okumadan önce sonuna kadar kaydırır; böylece kaydırdıkça yüklenen bölümler
de gelir. Bu, en çok yaklaşık on saniye ya da kalan sürenin yarısı kadar sürer; hangisi kısaysa o geçerlidir.
Ardından sayfanın `display: none` ile ekranda göstermediği metni atlar: iletiler, şablonlar, menüler gibi.
Dolu bir tablosu, iki başlığı ya da onu açan bir düğmesi olan kapalı bölümler ise kalır.

### Yalnızca ana içerik

`--main-content`, sayfanın metnini çevreleyen bölümleri atlar. Metin, JSON, Markdown ve erişilebilirlik ağacıyla çalışır.

```sh
echo '<nav><a href="/">Ana sayfa</a></nav><main><h1>Çay</h1><p>Demleyin.</p></main><footer>Hakkımızda</footer>' |
  vein parse https://example.com/ --markdown --main-content
```

```text
# Çay

Demleyin.
```

Vein, HTML ve ARIA'nın söylediğine bakar: `<main>`, `<article>`, `<nav>`, `<footer>`, `role="navigation"` gibi. Uzunca bir
metnin öncesinde ve sonrasında yalnızca bağlantıdan oluşan listeler de atlanır; bir başlık ya da birkaç sözcük onları
tanıtıyorsa kalırlar. Dil seçenekleri de atlanır. Çoğunlukla bağlantıdan oluşan sayfalar kalır. Hiçbir kural tek bir site için
yazılmadı; bu yüzden bölümlerinin ne olduğunu söylemeyen bir sayfadan daha çok şey kalır. Metnin yerini biliyorsanız
`--select` kullanın.

`--accept-markdown` önce siteye sorar. Bazı sitelerde sayfanın Markdown sürümü vardır; Vein onu yazdırır. HTML her
zamanki gibi dönüştürülür; böyle bir istek için sayfası olmayan siteden Vein bir kez daha, HTML olarak ister. Hiçbir
tarayıcı böyle sormaz, yani site okuyanın bir program olduğunu anlayabilir. Sitenin Markdown'ı, sayfanın göstermediği şeyler de
söyleyebilir; örneğin yapay zekâ ajanlarına yönergeler. Ona web'den gelen herhangi bir metin gibi davranın.

### Erişilebilirlik ağacı

`--accessibility`, bir ekran okuyucunun gördüğünü yazar: her öğenin rolü ve adı, ARIA durumları, `tabindex` değeri,
bağlantıların nereye gittiği ve alanların içeriği. Bir sayfayı sınamak veya bir programın sayfada yolunu bulması
için kullanışlıdır.

```sh
echo '<nav aria-label="Ana menü"><a href="/cay" aria-current="page">Çay</a></nav>
<label>E-posta <input type="email" required></label><button aria-expanded="false">Daha</button>' |
  vein parse https://example.com/ --accessibility
```

```text
- document "" url="https://example.com/"
  - navigation "Ana menü"
    - link "Çay" url="https://example.com/cay" current=page
  - text "E-posta"
  - textbox "E-posta" type="email" required=true
  - button "Daha" expanded=false
```

Kendi rolü olmayan bir kutu, `tabindex` veya ARIA özniteliği varsa `generic` olarak görünür. `hidden`,
`aria-hidden="true"` veya onları gizleyen bir satır içi stili olan öğeler ve kapalı bir `<details>` veya `<dialog>` içindekiler atlanır. Parola alanının değeri
hiçbir zaman yazılmaz. Ağaç Chrome'un kendi ağacından değil HTML'den çıkarılır; bu yüzden stil dosyasının gizlediğini
ancak `--browser` eklerseniz bilir.

### Kendi Chrome profilinizi kullanın

`--profile` ile Chrome, sayfayı sizin bir profilinizin çerezleri, oturumları ve site verileriyle açar. Chrome'u
kapatın, klasörünü bir kez kopyalayın ve Vein'e kopyayı verin:

```sh
cp -r ~/.config/google-chrome/. chrome-kopyam
vein fetch https://example.com/hesap --markdown --profile chrome-kopyam
```

- Vein `Default` adlı profili alır. Başka biri için klasörünü yazın: `--profile "chrome-kopyam/Profile 1"`.
- Sitelerin değiştirdikleri kopyada kalır. Böylece yenilenen bir oturum veya `--show-browser` ile geçtiğiniz bir
  doğrulama sonraki sefer de geçerli olur. Bir profili aynı anda tek bir Vein kullanabilir.
- Chrome kendi klasöründe programların çalışmasına izin vermez. Vein bu yüzden `~/.config/google-chrome`
  klasörünün kendisini ve aynı aileden diğer tarayıcılarınkini kabul etmez.
- Chrome çerezleri bilgisayarınızın anahtarlığıyla şifreler. Kopya yalnızca o bilgisayarda ve sizin kullanıcınızla
  çalışır. Başka yerde Vein onu kabul etmez, çünkü Chrome çerezleri silerdi. Orada çerezleri dışa aktarıp
  `--cookies` kullanın.
- Eklentiler kapalı kalır, son seferki sekmeler yüklenmeden kapatılır.
- Klasörü alan herkes sizin adınıza giriş yapmış olabilir. Onu gizli tutun ve depolara eklemeyin.

## Bütün bir site

`vein map` bir sitenin sayfalarını listeler. `vein crawl` onları açar ve her biri için bir Markdown dosyası yazar.

```sh
vein map https://example.com/ > sayfalar.txt
vein crawl https://example.com/docs/ --output belgeler --depth 2 --main-content
```

`map` önce verdiğiniz sayfayı ve bağlantılarını, sonra site haritalarındakileri listeler: `robots.txt` dosyasında adı geçenleri ve
`/sitemap.xml` dosyasını. Başka sayfa açmaz; bu yüzden hızlıdır ama bir adresin hâlâ çalışıp çalışmadığını bilemez.

`crawl` verdiğiniz sayfadan başlar ve en yakın sayfalardan başlayarak bağlantıları izler. Her dosyanın başında
sayfanın adresi ve başlığı vardır:

```text
---
url: "https://example.com/docs/cay"
title: "Çay"
---

# Çay

Demleyin.
```

Standart çıktıya her sayfa için dosyanın adını ve adresi içeren bir satır yazılır. Hangi sayfaların neden kaydedilmediği standart hataya yazılır.

| Seçenek | Ne yapar |
|---|---|
| `--limit SAYI` | `crawl` en çok bu kadar sayfa açar, varsayılan 100. `map` en çok bu kadar adres listeler, varsayılan 5.000 |
| `--depth SAYI` | `crawl` ilk sayfadan kaç bağlantı uzağa gider. Varsayılan 3; 0 yalnızca o sayfayı kaydeder |
| `--delay SANİYE` | İki istek arasındaki bekleme. Varsayılan 1; `0.5` de olur |
| `--output`, `-o` | `crawl` için klasör (zorunlu), `map` için dosya. Aynı adlı dosyaların üzerine yazılır |
| `--main-content` | `crawl` için: [yalnızca ana içerik](#yalnızca-ana-içerik). Menülerdeki bağlantılar yine izlenir |

`fetch` komutunun istek seçenekleri burada da geçerlidir: `--header`, `--cookies`, `--proxy`, `--timeout`, `--verbose` gibi. Chrome
seçenekleri ve `--accept-markdown` kullanılamaz.

- **Site nedir?** Kayıtlı bir alan adı ve altındaki her ad: `example.com`, `www.example.com` ve `blog.example.com`, sayfanızın
  portunda. `siz.github.io` gibi adlar farklı kişilere aittir, bu yüzden her biri ayrı bir sitedir. Başka siteye giden yönlendirme
  izlenmez. `--allow-private-network` verildiğinde özel adreslere yalnızca ilk sayfası da özel bir adreste olan site gidebilir. İlk sayfaya
  giden yönlendirmeler `fetch` ile aynıdır, ama ondan sonra internetteki bir site, kendi alan adındaki bir adla Vein'i modeminize yönlendiremez.
  Hem genel hem özel adresi olan bir ad genel sayılır ve yalnızca genel adresleri kullanılır. Sunucu yalnızca özel adreste
  dinliyorsa ad yerine o adresi verin.
- **Her sayfa bir kez.** Yalnızca `www`, `http` veya `#bölüm` kısmı farklı olan adresler tek sayfadır; aynı yere yönlendirenler
  de öyle. `<link rel="canonical">` ile başka bir sayfayı gösteren sayfa, o sayfa için aynı başlık ve metin zaten kaydedildiyse
  atlanır. Farklıysa ikisi de kaydedilir, çünkü birçok site yanlış sayfayı gösterir.
- **`robots.txt` burada da size kalmış.** `--obey-robots` yasaklanan sayfaları atlar ve `Crawl-delay` ile istenen kadar, en çok
  30 saniye bekler. Size ait olmayan sitelerde kullanın. Vein kaç adresin yasaklandığını yazar, `--verbose` ile hangileri olduğunu da.
- **Vein kendini tanıtır.** `fetch --markdown` komutunun tersine ikisi de Vein'in kendi kullanıcı aracısını gönderir. Site bunu
  reddederse `--browser-headers` kullanabilirsiniz.
- **Yoğun sunucuya zaman tanır.** 429, 502, 503 veya 504 yanıtından sonra Vein `Retry-After` ne diyorsa o kadar, en çok 30 saniye
  bekleyip yeniden dener, en fazla iki kez. Kopan bir bağlantıdan sonra bir kez daha dener. Bir sunucu daha uzununu isterse veya art arda beş adresi tam yanıt vermezse o sunucunun kalanı atlanır.
  Bu, ilk sayfanın sunucusuysa çıkış kodu 1 olur. Hangi sunucuda olursa olsun art arda 25 adres böyle kalırsa tarama yine 1 koduyla
  biter. Kaydedilenler kalır.
- **Size ait olan sitede kalır.** `--header` ile verilen `Authorization`, `Cookie` ve `Proxy-Authorization` yalnızca verdiğiniz adresin
  sunucusuna, diğer başlıklar sitenin bütün sunucularına gider. Başka yerdeki bir site haritasına veya `robots.txt` dosyasına yalnızca
  kullanıcı aracınız gider, çerezler ve diğer başlıklar gitmez. İlk sayfanın yönlendirmeleri `fetch` ile aynıdır: bu üçü dışındaki başlıklar iletilir.
- **Betik gerektiren sayfalar.** Kendini JavaScript ile kuran bir sayfanın burada metni olmaz ve Vein bunu bildirir. Böyle bir sayfa
  için `vein fetch --browser` kullanın.

## Yapay zekâ asistanıyla kullanım

`vein mcp`, Claude gibi asistanların sayfa açıp okumasını sağlar. Bunun için
[Model Context Protocol](https://modelcontextprotocol.io) kullanır ve programı asistan kendisi başlatır.
Claude Code için:

```sh
claude mcp add vein -- /path/to/vein mcp
```

Claude Desktop ve diğer çoğu istemcide yapılandırma dosyasına şunu ekleyin:

```json
{ "mcpServers": { "vein": { "command": "/path/to/vein", "args": ["mcp"] } } }
```

Sayfa bir kez indirilir, sonra ona istendiği kadar soru sorulabilir. `browser_markdown`, `main_content` ile menüleri, kenar
çubuklarını, üst ve alt bilgileri atlar. Varsayılan olarak 23 araç vardır:

| Ne için | Araçlar (hepsi `browser_` ile başlar) |
|---|---|
| Sayfa açmak | `navigate`, `back`, `forward`, `reload` |
| Sayfayı okumak | `snapshot`, `markdown`, `accessibility_tree`, `links`, `search`, `extract`, `count`, `get_attribute` |
| Düğme ve alanları bulmak | `interactive_elements`, `detect_forms` |
| Sekmeler | `tab_new`, `tab_list`, `tab_switch`, `tab_close`, `close` |
| Sayfanın arkasına bakmak | `network_requests`, `get_cookies`, `set_cookie`, `clear_cookies` |

Tıklama, yazma ve ekran görüntüsü henüz yok; bunlar JavaScript ve sayfa düzeni gerektirir.

Oturum gerektirmeyen sayfalar için `vein mcp --no-cookies --same-origin-redirects` kullanabilirsiniz.
İlk seçenek üç çerez aracını da kaldırır. İkincisi her gezintinin yönlendirmelerini ayrı ayrı sınırlar;
asistan yine başka bir siteyi doğrudan açabilir. HTTP'den HTTPS'ye geçiş de origin'i değiştirdiğinden
doğrudan son HTTPS adresiyle başlayın. Bu seçenekler Chrome ile kullanılamaz.

Asistanın neye izinli olduğuna sunucuyu eklerken siz karar verirsiniz: `--allow-private-network`, `--proxy`,
`--browser-headers`, `--user-agent`, `--obey-robots`, `--timeout` ve `--verbose`, `fetch` komutundaki gibi
çalışır. Hiçbir araç bunları değiştiremez ve dosya yazamaz. Varsayılan olarak bütün sekmeler aynı çerezleri
kullanır; program kapanınca çerezler silinir. Sekmeleri ve çerezleri ayrı tutmak için her asistanı
ayrı bir sunucu sürecine bağlayın.

## Bilmekte fayda var

- **Varsayılan kullanıcı aracısı `Vein/0.7.0 (+https://github.com/ferdiunal/vein)`.** Bazı siteler, istek
  başlıklarına göre farklı sayfa verir. `--browser-headers` yalnızca HTTP başlıklarını değiştirir. Vein
  kendi TLS katmanını kullanmayı sürdürür ve 403 aldığında yeniden denemeden bildirir.
- **`robots.txt` size kalmış.** Bağlantıları kendi başına izleyen programlarda ve `vein crawl` ile `--obey-robots` kullanın.
  `--browser-headers` ile birlikte sayfaya hem Vein için hem de gönderilen kullanıcı aracısı için izin
  verilmiş olmalıdır.
- **Vein'in kendi HTTP istemcisi, siz izin vermedikçe özel ağ adreslerini reddeder.** Bu, yönlendirmeden sonra ve herkese açık bir ad
  özel bir adresi gösterdiğinde de geçerlidir. Yani bir sayfa Vein'i modeminize veya bulut sunucunuzun
  kimlik servisine yönlendiremez. Proxy kullanırken adları proxy çözer ve bu denetim onun işidir.
  Özel ağ erişimi istemiyorsanız `VEIN_ALLOW_PRIVATE_NETWORK` ortam değişkenini tanımlamayın.
- **Yönlendirmede hangi başlıkların iletildiğine dikkat edin.** Yönlendirme başka bir origin'e (şema, ad ve port
  üçlüsü) giderse Vein, `--header` ile verilen `Authorization`, `Cookie` ve `Proxy-Authorization`
  başlıklarını göndermez. Diğer başlıklar varsayılan olarak iletilir. Özel başlıkların ilk siteyle
  sınırlı kalması için `--same-origin-redirects` kullanın.
- **Bir sayfa terminalinize yazamaz.** Metin, Markdown, bağlantılar ve iletilerde, sayfadaki denetim karakterlerinin yerinde boşluk
  olur; bunlar yoksa renkleri değiştirebilir ya da sahte bir komut satırı çizebilirdi. JSON ve erişilebilirlik ağacı onları
  kaçırarak yazar. HTML, betik metni ve diğer dosyalar dosyada ve boru hattında olduğu gibi kalır, yalnızca terminalde temizlenir.
- **Sertifikalar her zaman denetlenir.** Bunu kapatan bir seçenek yoktur.

## Neler çalışıyor

| Bölüm | Durum |
|---|---|
| HTML ayrıştırma | Tamam. [html5lib](https://github.com/html5lib/html5lib-tests) ağaç testlerinin 3.522'sinden 3.512'si geçiyor |
| CSS seçicileri | Tamam; `:has()`, `:is()` ve `:nth-child()` dahil |
| Karakter kodlamaları | Tamam. Web'in 39 kodlamasının hepsi; hangisi olduğunu tarayıcılar gibi bulur |
| Çerezler, `robots.txt`, yönlendirmeler | Tamam |
| Bir sitenin sayfalarını listeleme ve kaydetme | JavaScript gerektirmeyen sayfalar için tamam |
| Yapay zekâ asistanları için MCP sunucusu | Sayfa okumak için tamam. Tıklama ve yazma JavaScript bekliyor |
| TLS 1.2 ve 1.3 üzerinden HTTP/2 ve HTTP/1.1, proxy'ler, gzip, deflate, Brotli, Zstandard | Tamam |
| JavaScript (V8) | Betikler, değerler ve geri çağrılar `pkg/v8` içinde çalışıyor. Web API'leri henüz yok |
| Chrome DevTools Protokolü, ekran görüntüsü, sayfa düzeni | Planlandı |

Bölümlerin Firefox ve diğer araçlarla nasıl karşılaştırıldığını [tasarım notlarında](docs/DESIGN.md)
(İngilizce) bulabilirsiniz.

## Geliştirme

Linux x86-64 üzerinde Docker ile tüm Blood testlerini çalıştırmak için proje dizininde
`./tools/test.sh` komutunu verin. İlk çalıştırmada Blood ve test bağımlılıkları bir Fedora imajına
kurulur. Testler dış ağa bağlanmadan çalışır. Yalnızca JavaScript motorunu sınamak için
`./tools/test.sh pkg/v8` kullanın.
`./tools/test.sh --ci` ayrıca türleri ve izinleri denetler, dağıtım için programı derler
ve komut satırı ile MCP sunucusunu yerel sitelerle sınar.

Docker olmadan `pkg/v8` testleri için aynı sürüme ait [V8 13.6 başlık dosyaları ve kütüphaneleri](docs/DESIGN.md#v8)
gerekir (Fedora 43'te `v8-13.6-devel` ve `nodejs24-libs`). Ağ testleri Node.js ve Python 3 kullanır.

```sh
blood check                                   # türler ve izinler
blood test pkg/html apps/vein                 # bazı paketlerin testleri
blood test                                    # V8 dahil tüm paketler
node apps/vein/check.mjs ./vein               # programı küçük bir yerel siteye karşı dener
node apps/vein/check_mcp.mjs ./vein           # aynısı, vein mcp için
node apps/vein/check_crawl.mjs ./vein         # vein map ve vein crawl komutlarını saldırgan sitelere karşı dener
python3 apps/vein/browser_test.py ./vein      # aynısını vein-browser.py için Chrome ile yapar
```

[docs/DESIGN.md](docs/DESIGN.md) paketleri, uydukları kuralları ve bilinen sınırları anlatır. Kapağı
[docs/cover/make.mjs](docs/cover/make.mjs), Vikipedi'nin "Toplardamar" maddesinden çizer: her damar, sayfanın
DOM ağacındaki bir yaprakta biter ve kalınlığı gerçek damarlardaki gibi Murray yasasına uyar.

Bir güvenlik açığı mı buldunuz? Lütfen
[gizli olarak bildirin](https://github.com/ferdiunal/vein/security/advisories/new).

## Lisans

[Apache License 2.0](LICENSE). Bazı bölümler başka projelerden türetilmiştir veya kendi lisansına sahiptir.
Hepsi [NOTICE](NOTICE) dosyasında yazar.
