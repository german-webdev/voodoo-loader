# aria2c 1.37.0 — карта возможностей для Voodoo Loader

[План выпусков](VOODOO_ROADMAP_RU.md) · [Аудит master](TAURI_AUDIT_RU.md)

Основа — [официальный релиз](https://github.com/aria2/aria2/releases/tag/release-1.37.0), [руководство](https://aria2.github.io/manual/en/html/aria2c.html) и [исходник руководства для этой версии](https://github.com/aria2/aria2/blob/release-1.37.0/doc/manual-src/en/aria2c.rst). Список учитывает 197 уникальных длинных имён из директив `option`, 36 методов и 6 событий из `function`. Короткие формы не считаются отдельно. Это индекс документации. Состав конкретного исполняемого файла проверять через `aria2.getVersion`, `enabledFeatures`, методы и уведомления. Проверять отдельно Windows и Linux.

## Что определяет скорость

| Что хочет пользователь                                    | Настройка               | Ограничение для штатной сборки 1.37.0                                                       |
| --------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------- |
| Скачивать несколько заданий сразу                         | `-j`                    | От 1. Значение по умолчанию в aria2 — 5, для продукта предлагаем 1                          |
| Увеличить число соединений на один сервер в рамках задачи | `-x`                    | 1–16, по умолчанию 1. Это тот же параметр, что и `--max-connection-per-server`              |
| Скачать один файл по частям                               | `-s`                    | От 1, по умолчанию 5. Учитывать лимит на сервер, число зеркал и поддержку Range             |
| Не дробить мелкие участки                                 | `-k`                    | 1M–1G, по умолчанию 20M. Участок меньше 2 × k не делится. Это не фиксированный размер части |
| Не занять весь канал                                      | Лимит загрузки и отдачи | Отдельно на задачу и суммарно, в байтах/с. Здесь 0 снимает ограничение                      |

Диапазоны проверены по [OptionHandlerFactory.cc](https://github.com/aria2/aria2/blob/release-1.37.0/src/OptionHandlerFactory.cc#L430-L447). Параллельность не гарантирует ускорения. На источнике без Range или с ограничением запросов показать причину и предложить одно соединение. Для BitTorrent управлять пирами и отдачей отдельно.

Предлагаемые стартовые профили для прямых ссылок, до замеров: «Бережный» x=1, s=1, k=20M, «Обычный» x=4, s=4, k=20M, «Большие файлы» x=8, s=8, k=16M, «Вручную». Число задач и общий лимит скорости независимы от профиля. Сравнить на одном файле при 1/4/8/16 соединениях, с Range и без, с одинаковыми условиями сети. Фиксировать время, объём, повторы и совпадение контрольной суммы.

## Группы параметров

### Базовые операции (7)

Каталог, список источников, журнал, число одновременных заданий, целостность и продолжение. В первую очередь — в диалог добавления и настройки очереди.

`--dir`, `--input-file`, `--log`, `--max-concurrent-downloads`, `--check-integrity`, `--continue`, `--help`.

### Общие настройки HTTP, FTP, SFTP (26)

Имя на диске, контрольная сумма, соединения и разбиение, повтор, выбор зеркал и статистика серверов. Сначала дать лимиты и повтор. Прокси, netrc, пробный запрос и алгоритмы зеркал — отдельно.

`--all-proxy`, `--all-proxy-passwd`, `--all-proxy-user`, `--checksum`, `--connect-timeout`, `--dry-run`, `--lowest-speed-limit`, `--max-connection-per-server`, `--max-file-not-found`, `--max-tries`, `--min-split-size`, `--netrc-path`, `--no-netrc`, `--no-proxy`, `--out`, `--proxy-method`, `--remote-time`, `--reuse-uri`, `--retry-wait`, `--server-stat-of`, `--server-stat-if`, `--server-stat-timeout`, `--split`, `--stream-piece-selector`, `--timeout`, `--uri-selector`.

### HTTP(S) (24)

Заголовки, авторизация, cookies, Referer, User-Agent, кеш, gzip, TLS и отдельные прокси. Сначала профили доступа для конкретного источника. Проверка TLS включена. Клиентские сертификаты и cookies — позже.

`--ca-certificate`, `--certificate`, `--check-certificate`, `--http-accept-gzip`, `--http-auth-challenge`, `--http-no-cache`, `--http-user`, `--http-passwd`, `--http-proxy`, `--http-proxy-passwd`, `--http-proxy-user`, `--https-proxy`, `--https-proxy-passwd`, `--https-proxy-user`, `--private-key`, `--referer`, `--enable-http-keep-alive`, `--enable-http-pipelining`, `--header`, `--load-cookies`, `--save-cookies`, `--use-head`, `--no-want-digest-header`, `--user-agent`.

### FTP и SFTP (9)

Учётные данные, прокси, режим передачи FTP, пассивный режим, повторное использование соединения и отпечаток ключа SSH. SFTP зависит от сборки. Не переносить настройки FTP на SFTP механически.

`--ftp-user`, `--ftp-passwd`, `--ftp-pasv`, `--ftp-proxy`, `--ftp-proxy-passwd`, `--ftp-proxy-user`, `--ftp-type`, `--ftp-reuse-connection`, `--ssh-host-key-md`.

### Состав торрента и Metalink (2)

Список файлов и выбор индексов. Показывать относительный путь и размер, суммировать выбранное. В интерфейсе использовать getFiles и выбор файлов по индексам с единицы.

`--select-file`, `--show-files`.

### BitTorrent (44)

Файлы .torrent, magnet, метаданные, DHT IPv4/IPv6, PEX, обнаружение в LAN, трекеры, порты, пиры, шифрование, проверка частей, WebSeed, приоритет начала/конца файла, отдача и сидирование. В первый выпуск — метаданные, выбор, прогресс, скорость и остановка раздачи. Настройку сети вынести в расширенный раздел. Не включать удаление невыбранных файлов и раздачу непроверенных данных автоматически.

`--bt-detach-seed-only`, `--bt-enable-hook-after-hash-check`, `--bt-enable-lpd`, `--bt-exclude-tracker`, `--bt-external-ip`, `--bt-force-encryption`, `--bt-hash-check-seed`, `--bt-load-saved-metadata`, `--bt-lpd-interface`, `--bt-max-open-files`, `--bt-max-peers`, `--bt-metadata-only`, `--bt-min-crypto-level`, `--bt-prioritize-piece`, `--bt-remove-unselected-file`, `--bt-require-crypto`, `--bt-request-peer-speed-limit`, `--bt-save-metadata`, `--bt-seed-unverified`, `--bt-stop-timeout`, `--bt-tracker`, `--bt-tracker-connect-timeout`, `--bt-tracker-interval`, `--bt-tracker-timeout`, `--dht-entry-point`, `--dht-entry-point6`, `--dht-file-path`, `--dht-file-path6`, `--dht-listen-addr6`, `--dht-listen-port`, `--dht-message-timeout`, `--enable-dht`, `--enable-dht6`, `--enable-peer-exchange`, `--follow-torrent`, `--index-out`, `--listen-port`, `--max-overall-upload-limit`, `--max-upload-limit`, `--peer-id-prefix`, `--peer-agent`, `--seed-ratio`, `--seed-time`, `--torrent-file`.

### Metalink (9)

Манифесты .meta4 и .metalink, выбор платформы, языка, версии и региона, предпочтения протокола и зеркал. После первого выпуска. Обрабатывать как группу дочерних задач.

`--follow-metalink`, `--metalink-base-uri`, `--metalink-file`, `--metalink-language`, `--metalink-location`, `--metalink-os`, `--metalink-version`, `--metalink-preferred-protocol`, `--metalink-enable-unique-protocol`.

### Удалённое управление (14)

Локальный RPC, порт, токен, размер запросов, пауза новых задач и задач из метаданных. Внутренние параметры приложения. Не включать общий доступ ко всем интерфейсам и origin. Устаревшие rpc-user и rpc-passwd не предлагать.

`--enable-rpc`, `--pause`, `--pause-metadata`, `--rpc-allow-origin-all`, `--rpc-certificate`, `--rpc-listen-all`, `--rpc-listen-port`, `--rpc-max-request-size`, `--rpc-passwd`, `--rpc-private-key`, `--rpc-save-upload-metadata`, `--rpc-secret`, `--rpc-secure`, `--rpc-user`.

### Служебные и расширенные возможности (62)

Возобновление и конфликты файлов, предвыделение места, кеш диска, mmap, лимиты скорости, DNS, IPv6, интерфейсы, DSCP, обработка событий, результаты, сессии, системные ограничения и диагностика. Сначала — лимиты, конфликты, восстановление и понятные ошибки. Консольные параметры оставить движку. Не принимать произвольные команды on-\* из ссылок, импорта или настроек.

`--allow-overwrite`, `--allow-piece-length-change`, `--always-resume`, `--async-dns`, `--async-dns-server`, `--auto-file-renaming`, `--auto-save-interval`, `--conditional-get`, `--conf-path`, `--console-log-level`, `--content-disposition-default-utf8`, `--daemon`, `--deferred-input`, `--disable-ipv6`, `--disk-cache`, `--download-result`, `--dscp`, `--rlimit-nofile`, `--enable-color`, `--enable-mmap`, `--event-poll`, `--file-allocation`, `--force-save`, `--save-not-found`, `--gid`, `--hash-check-only`, `--human-readable`, `--interface`, `--keep-unfinished-download-result`, `--max-download-result`, `--max-mmap-limit`, `--max-resume-failure-tries`, `--min-tls-version`, `--multiple-interface`, `--log-level`, `--on-bt-download-complete`, `--on-download-complete`, `--on-download-error`, `--on-download-pause`, `--on-download-start`, `--on-download-stop`, `--optimize-concurrent-downloads`, `--piece-length`, `--show-console-readout`, `--stderr`, `--summary-interval`, `--force-sequential`, `--max-overall-download-limit`, `--max-download-limit`, `--no-conf`, `--no-file-allocation-limit`, `--parameterized-uri`, `--quiet`, `--realtime-chunk-checksum`, `--remove-control-file`, `--save-session`, `--save-session-interval`, `--socket-recv-buffer-size`, `--stop`, `--stop-with-process`, `--truncate-console-readout`, `--version`.

## Контракт управления

aria2 поддерживает JSON-RPC через HTTP и WebSocket, а также XML-RPC. Для Voodoo Loader предлагается один локальный JSON-RPC клиент на стороне Rust. События WebSocket дополнять запросами состояния. Уведомления не содержат непрерывного потока байтов прогресса. Встроенная библиотека libaria2 — отдельный способ интеграции, в этот объём не входит.

| Действие                                                   | Методы                                                                                                                                                    |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Добавить источник                                          | `aria2.addUri`, `aria2.addTorrent`, `aria2.addMetalink`                                                                                                   |
| Удалить, приостановить или продолжить                      | `aria2.remove`, `aria2.forceRemove`, `aria2.pause`, `aria2.pauseAll`, `aria2.forcePause`, `aria2.forcePauseAll`, `aria2.unpause`, `aria2.unpauseAll`      |
| Получить состояние, файлы, адреса, пиры, серверы и очереди | `aria2.tellStatus`, `aria2.getUris`, `aria2.getFiles`, `aria2.getPeers`, `aria2.getServers`, `aria2.tellActive`, `aria2.tellWaiting`, `aria2.tellStopped` |
| Изменить позицию ожидающей задачи или её источники         | `aria2.changePosition`, `aria2.changeUri`                                                                                                                 |
| Настроить задачу или весь движок, получить сводку          | `aria2.getOption`, `aria2.changeOption`, `aria2.getGlobalOption`, `aria2.changeGlobalOption`, `aria2.getGlobalStat`                                       |
| Очистить результаты в движке без удаления файлов           | `aria2.purgeDownloadResult`, `aria2.removeDownloadResult`                                                                                                 |
| Версия, сессия, завершение и сохранение                    | `aria2.getVersion`, `aria2.getSessionInfo`, `aria2.shutdown`, `aria2.forceShutdown`, `aria2.saveSession`                                                  |
| Группировка вызовов и обнаружение возможностей             | `system.multicall`, `system.listMethods`, `system.listNotifications`                                                                                      |

Уведомления: `aria2.onDownloadStart`, `aria2.onDownloadPause`, `aria2.onDownloadStop`, `aria2.onDownloadComplete`, `aria2.onDownloadError`, `aria2.onBtDownloadComplete`.

- Список независимых URL — несколько заданий. Зеркала одного объекта — один список URI у одной задачи. Совпадение имени не доказывает идентичность содержимого.
- Для получения данных использовать выборочные поля tellStatus, для выборок — постраничные waiting/stopped, для сводки — getGlobalStat. Числа из строк RPC разбирать в Rust, неизвестный объём отличать от нуля.
- Проверять применимость опции к активной, ожидающей и новой задаче. Не обещать горячую смену любой настройки. После изменения перечитать состояние и показать, когда значение вступит в силу.
- Принудительные методы — аварийное завершение с таймаутом. Повтор завершившейся с ошибкой задачи требует повторного добавления с сохранением идентичности в приложении. Выбор High/Medium/Low — политика очереди Voodoo, отдельного метода приоритета у aria2 нет.
- Кроме RPC существуют конфигурационный файл, пакетный формат со своими опциями, файл сессии, управляющие файлы .aria2, статистика серверов и коды завершения процесса. Принимать простой TXT как данные. Импорт доверенного формата aria2 проектировать отдельно с разрешённым набором полей. Не передавать импортированные строки в оболочку.
